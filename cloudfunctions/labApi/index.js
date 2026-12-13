const cloud = require("wx-server-sdk");
const { requestFingerprint } = require("./request-fingerprint");
const { createAndroidAuth, createCloudIdentityStore, isPasswordMember } = require("./android-auth");
const { createAndroidGateway, isHttpEvent, disabled } = require("./android-gateway");
const { createAndroidUploads, createCloudUploadProvider } = require("./android-uploads");
const {
  ACTIVE_ATTENDANCE_PURGE_VERSION,
  DomainError,
  SCHEMA_VERSION,
  PET_SCHEMA_VERSION,
  cleanupActiveAttendanceRecords,
  createInitialState,
  createPublicSnapshot,
  createSnapshot,
  competitionDeletionImpact,
  dispatchMutation,
  ensureState,
  findUserByOpenid,
  getMaterial,
  getOrphanUploadFileIds,
  getAttendanceReport,
  getAttendanceHistory,
  getAttendanceAnomalies,
  getTeamDissolutionImpact,
  getAvatarFileIds,
  getAttendanceExportData,
  getAuditLogs,
  getPointLedger,
  getSystemHealth,
  getPetState,
  getPetTransactions,
  getSession,
  getTaskMaterial,
  getTaskSubmissions,
  settleAutomaticTasks,
} = require("./domain");

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const COLLECTION = "lab_workspaces";
const WORKSPACE_ID = "primary";
const MAX_WRITE_RETRIES = 5;
const ATTENDANCE_CLEANUP_TRIGGER = "attendanceCleanupTimer";
const DATABASE_DOCUMENT_LIMIT_BYTES = 16 * 1024 * 1024;
const DATABASE_SAFE_GROWTH_LIMIT_BYTES = 15 * 1024 * 1024;

function stateByteLength(state) {
  return Buffer.byteLength(JSON.stringify(state || {}), "utf8");
}

function assertStateWriteCapacity(previousBytes, state) {
  const nextBytes = stateByteLength(state);
  if (nextBytes >= DATABASE_DOCUMENT_LIMIT_BYTES) {
    throw new DomainError(
      "WORKSPACE_CAPACITY_EXCEEDED",
      "工作区数据已达到云数据库单文档上限，请先备份并归档历史数据",
    );
  }
  if (
    nextBytes >= DATABASE_SAFE_GROWTH_LIMIT_BYTES &&
    nextBytes >= Number(previousBytes || 0)
  ) {
    throw new DomainError(
      "WORKSPACE_CAPACITY_WARNING",
      "工作区数据接近容量上限，已暂停新增数据；删除或归档历史后再试",
    );
  }
  return nextBytes;
}

function applyConfiguredSuperAdmin(state) {
  const configuredOpenid = String(process.env.SUPER_ADMIN_OPENID || "").trim();
  if (!configuredOpenid) return state;
  state.settings = state.settings || {};
  if (!state.settings.superAdminOpenid) {
    state.settings.superAdminOpenid = configuredOpenid;
  } else if (state.settings.superAdminOpenid !== configuredOpenid) {
    // 已有绑定优先，避免误配环境变量直接锁死现任最高管理员。
    console.warn("SUPER_ADMIN_OPENID does not match persisted binding");
  }
  return state;
}

function truncateTemplateValue(value, maxLength) {
  return String(value || "").slice(0, maxLength);
}

function formatChinaMessageTime(value) {
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) return "";
  const shifted = new Date(parsed.getTime() + 8 * 60 * 60 * 1000);
  const pad = (number) => String(number).padStart(2, "0");
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())} ${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}`;
}

async function sendTeamInviteNotification(notification) {
  const templateId = String(process.env.TEAM_INVITE_TEMPLATE_ID || "");
  if (!notification || !notification.openid || !templateId || isPasswordMember(notification.openid)) {
    return { sent: false, reason: "not_configured" };
  }
  const inviterField = String(process.env.TEAM_INVITE_INVITER_FIELD || "thing1");
  const competitionField = String(
    process.env.TEAM_INVITE_COMPETITION_FIELD || "thing2",
  );
  const expiresField = String(process.env.TEAM_INVITE_EXPIRES_FIELD || "time3");
  const data = {};
  data[inviterField] = { value: truncateTemplateValue(notification.inviterName, 20) };
  data[competitionField] = {
    value: truncateTemplateValue(notification.competitionTitle, 20),
  };
  data[expiresField] = { value: formatChinaMessageTime(notification.expiresAt) };
  try {
    await cloud.openapi.subscribeMessage.send({
      touser: notification.openid,
      templateId,
      page: `/pages/competition-detail/index?id=${notification.competitionId}`,
      data,
      miniprogramState: String(
        process.env.TEAM_INVITE_MINIPROGRAM_STATE || "formal",
      ),
      lang: "zh_CN",
    });
    return { sent: true };
  } catch (error) {
    console.warn("team invite subscription message failed", {
      code: error && error.errCode,
      message: error && error.errMsg,
    });
    return { sent: false, reason: "send_failed" };
  }
}

async function sendNoticeNotification(notification) {
  const templateId = String(process.env.NOTICE_TEMPLATE_ID || "");
  if (!notification || !notification.openid || !templateId || isPasswordMember(notification.openid)) {
    return { sent: false, reason: "not_configured" };
  }
  const titleField = String(process.env.NOTICE_TITLE_FIELD || "thing1");
  const sourceField = String(process.env.NOTICE_SOURCE_FIELD || "thing2");
  const timeField = String(process.env.NOTICE_TIME_FIELD || "time3");
  const data = {};
  data[titleField] = {
    value: truncateTemplateValue(notification.noticeTitle, 20),
  };
  data[sourceField] = {
    value: truncateTemplateValue(
      `${notification.publisherName} · ${notification.scopeName}`,
      20,
    ),
  };
  data[timeField] = { value: formatChinaMessageTime(notification.publishedAt) };
  try {
    await cloud.openapi.subscribeMessage.send({
      touser: notification.openid,
      templateId,
      page: `/pages/notices/index?noticeId=${encodeURIComponent(notification.noticeId)}`,
      data,
      miniprogramState: String(process.env.NOTICE_MINIPROGRAM_STATE || "formal"),
      lang: "zh_CN",
    });
    return { sent: true };
  } catch (error) {
    console.warn("notice subscription message failed", {
      code: error && error.errCode,
      message: error && error.errMsg,
    });
    return { sent: false, reason: "send_failed" };
  }
}

async function sendNoticeNotifications(notifications) {
  const queue = Array.isArray(notifications) ? notifications.slice(0, 500) : [];
  if (!queue.length) return { requested: 0, sent: 0, failed: 0 };
  const results = [];
  const concurrency = 8;
  for (let index = 0; index < queue.length; index += concurrency) {
    const batch = queue.slice(index, index + concurrency);
    const batchResults = await Promise.all(
      batch.map((notification) => sendNoticeNotification(notification)),
    );
    results.push(...batchResults);
  }
  return {
    requested: queue.length,
    sent: results.filter((item) => item.sent).length,
    failed: results.filter((item) => !item.sent).length,
    configured: Boolean(process.env.NOTICE_TEMPLATE_ID),
  };
}

function success(data) {
  return { ok: true, data };
}

function failure(error) {
  const known = error instanceof DomainError;
  const rawMessage = String((error && error.message) || "");
  const databaseNotReady =
    rawMessage.includes("DATABASE_COLLECTION_NOT_EXIST") ||
    rawMessage.includes("database collection not exists");
  console.error("labApi error", {
    name: error && error.name,
    code: error && error.code,
    message: error && error.message,
  });
  return {
    ok: false,
    error: {
      code: known
        ? error.code
        : databaseNotReady
          ? "DATABASE_NOT_READY"
          : "INTERNAL_ERROR",
      message: known
        ? error.message
        : databaseNotReady
          ? "云数据库尚未初始化，请联系管理员完成配置"
          : "云端服务暂时不可用，请稍后重试",
    },
  };
}

async function queryState() {
  const result = await db
    .collection(COLLECTION)
    .where({ _id: WORKSPACE_ID })
    .limit(1)
    .get();
  if (!result.data || result.data.length === 0) return null;
  const state = Object.assign({}, result.data[0]);
  delete state._id;
  return applyConfiguredSuperAdmin(ensureState(state));
}

async function ensureStateDocument() {
  let state = await queryState();
  if (state) return state;
  state = createInitialState();
  applyConfiguredSuperAdmin(state);
  try {
    await db.collection(COLLECTION).doc(WORKSPACE_ID).set({ data: state });
  } catch (error) {
    const concurrentState = await queryState();
    if (concurrentState) return concurrentState;
    throw error;
  }
  return state;
}

function updatedCount(result) {
  if (!result) return 0;
  if (result.stats && Number.isFinite(result.stats.updated)) {
    return Number(result.stats.updated);
  }
  if (Number.isFinite(result.updated)) return Number(result.updated);
  return 0;
}

function normalizedRequestId(value) {
  const requestId = String(value || "").trim();
  if (!requestId) return "";
  if (requestId.length > 128 || !/^[A-Za-z0-9_.:-]+$/.test(requestId)) {
    throw new DomainError("VALIDATION_ERROR", "请求标识格式无效");
  }
  return requestId;
}

function cleanupFileIds(result) {
  return Array.from(new Set(
    Array.isArray(result && result.fileIdsToDelete)
      ? result.fileIdsToDelete
        .map(String)
        .filter((fileId) => fileId.startsWith("cloud://"))
      : [],
  ));
}

async function deleteMutationFiles(fileIds) {
  if (!fileIds.length) return { requested: 0, completed: true };
  try {
    await cloud.deleteFile({ fileList: fileIds });
    return { requested: fileIds.length, completed: true };
  } catch (error) {
    console.warn("cloud file cleanup failed", {
      count: fileIds.length,
      message: error && error.errMsg || error && error.message,
    });
    return { requested: fileIds.length, completed: false };
  }
}

async function mutateState(openid, unionid, action, payload, rawRequestId) {
  const requestId = normalizedRequestId(rawRequestId);
  const fingerprint = requestId ? requestFingerprint(action, payload) : "";
  for (let attempt = 0; attempt < MAX_WRITE_RETRIES; attempt += 1) {
    const state = await ensureStateDocument();
    const previousDocumentBytes = stateByteLength(state);
    const duplicate = requestId && state.mutationReceipts.find(
      (receipt) => receipt.requestId === requestId && receipt.openid === openid,
    );
    if (duplicate) {
      if (
        (duplicate.action && duplicate.action !== action) ||
        (duplicate.fingerprint && duplicate.fingerprint !== fingerprint)
      ) {
        throw new DomainError(
          "IDEMPOTENCY_CONFLICT",
          "同一请求标识不能用于不同操作，请刷新后重试",
        );
      }
      const duplicateResult = Object.assign(
        {},
        duplicate.result || {},
        { duplicate: true },
      );
      const duplicateCleanupIds = Array.isArray(duplicate.fileIdsToDelete)
        ? duplicate.fileIdsToDelete.filter(
          (fileId) => String(fileId || "").startsWith("cloud://"),
        )
        : [];
      if (duplicateCleanupIds.length) {
        duplicateResult.fileCleanup = await deleteMutationFiles(duplicateCleanupIds);
      }
      return {
        result: duplicateResult,
        snapshot: createSnapshot(state, openid),
      };
    }
    const baseVersion = Number(state.version || 0);
    const migrationRequired = Number(
      state.settings.activeAttendancePurgeVersion || 0,
    ) < ACTIVE_ATTENDANCE_PURGE_VERSION;
    cleanupActiveAttendanceRecords(state, {
      purgeAllActive: migrationRequired,
    });
    if (migrationRequired) {
      state.settings.activeAttendancePurgeVersion = ACTIVE_ATTENDANCE_PURGE_VERSION;
    }
    state.settings.petSchemaVersion = PET_SCHEMA_VERSION;
    const mutation = dispatchMutation(
      state,
      openid,
      unionid,
      action,
      payload,
    );
    const mutationCleanupIds = cleanupFileIds(mutation.result);
    const resultForReceipt = Object.assign({}, mutation.result || {});
    delete resultForReceipt.notification;
    delete resultForReceipt.notifications;
    delete resultForReceipt.fileIdsToDelete;
    if (requestId) {
      mutation.state.mutationReceipts.push({
        requestId,
        openid,
        action,
        fingerprint,
        result: resultForReceipt,
        fileIdsToDelete: mutationCleanupIds,
        createdAt: new Date().toISOString(),
      });
      mutation.state.mutationReceipts = mutation.state.mutationReceipts.slice(-500);
    }
    mutation.state.version = baseVersion + 1;
    const updateData = Object.assign({}, mutation.state);
    assertStateWriteCapacity(previousDocumentBytes, updateData);
    const updateResult = await db
      .collection(COLLECTION)
      .where({ _id: WORKSPACE_ID, version: baseVersion })
      .update({ data: updateData });
    if (updatedCount(updateResult) === 1) {
      const result = Object.assign({}, mutation.result || {});
      const notification = result.notification || null;
      const notifications = Array.isArray(result.notifications)
        ? result.notifications
        : [];
      const fileIdsToDelete = mutationCleanupIds;
      delete result.notification;
      delete result.notifications;
      delete result.fileIdsToDelete;
      if (notification) {
        result.messageDelivery = await sendTeamInviteNotification(notification);
      }
      if (notifications.length) {
        result.noticeMessageDelivery = await sendNoticeNotifications(notifications);
      }
      if (fileIdsToDelete.length) {
        result.fileCleanup = await deleteMutationFiles(fileIdsToDelete);
      }
      return {
        result,
        snapshot: createSnapshot(mutation.state, openid),
      };
    }
  }
  throw new DomainError(
    "WRITE_CONFLICT",
    "数据刚被其他成员更新，请刷新后重试",
  );
}

async function cleanupAttendanceState(referenceTime, options) {
  const config = options || {};
  for (let attempt = 0; attempt < MAX_WRITE_RETRIES; attempt += 1) {
    const state = await ensureStateDocument();
    const previousDocumentBytes = stateByteLength(state);
    const baseVersion = Number(state.version || 0);
    const migrationRequired = Number(
      state.settings.activeAttendancePurgeVersion || 0,
    ) < ACTIVE_ATTENDANCE_PURGE_VERSION;
    const petMigrationRequired = Number(state.settings.petSchemaVersion || 0) < PET_SCHEMA_VERSION;
    const cleanup = cleanupActiveAttendanceRecords(state, {
      referenceTime,
      purgeAllActive: migrationRequired,
    });
    const taskSettlement = settleAutomaticTasks(state, referenceTime);
    const parsedInvocationTime = new Date(referenceTime || Date.now());
    const invocationTime = Number.isNaN(parsedInvocationTime.getTime())
      ? new Date()
      : parsedInvocationTime;
    const previousTimerMark = new Date(
      state.settings.attendanceCleanupTimerVerifiedAt || "",
    ).getTime();
    // 触发器每分钟执行，但每五分钟落一次心跳即可兼顾健康检查与写入成本。
    const timerMarkRequired = config.markTimerInvocation === true && (
      !Number.isFinite(previousTimerMark) ||
      invocationTime.getTime() - previousTimerMark >= 5 * 60 * 1000
    );

    if (migrationRequired) {
      state.settings.activeAttendancePurgeVersion =
        ACTIVE_ATTENDANCE_PURGE_VERSION;
    }
    if (petMigrationRequired) state.settings.petSchemaVersion = PET_SCHEMA_VERSION;
    if (timerMarkRequired) {
      state.settings.attendanceCleanupTimerVerifiedAt = invocationTime.toISOString();
    }
    if (
      !migrationRequired &&
      !petMigrationRequired &&
      !cleanup.changed &&
      !taskSettlement.changed &&
      !timerMarkRequired
    ) {
      const response = Object.assign({
        migrated: false,
        petMigrated: false,
        taskSettlement,
        timerVerifiedAt: String(
          state.settings.attendanceCleanupTimerVerifiedAt || "",
        ),
      }, cleanup);
      if (config.returnState) response.state = state;
      return response;
    }

    state.version = baseVersion + 1;
    state.updatedAt = new Date().toISOString();
    const updateData = Object.assign({}, state);
    assertStateWriteCapacity(previousDocumentBytes, updateData);
    const updateResult = await db
      .collection(COLLECTION)
      .where({ _id: WORKSPACE_ID, version: baseVersion })
      .update({ data: updateData });
    if (updatedCount(updateResult) === 1) {
      const response = Object.assign({
        migrated: migrationRequired,
        petMigrated: petMigrationRequired,
        taskSettlement,
        timerVerifiedAt: String(
          state.settings.attendanceCleanupTimerVerifiedAt || "",
        ),
      }, cleanup);
      if (config.returnState) response.state = state;
      return response;
    }
  }
  throw new DomainError(
    "WRITE_CONFLICT",
    "打卡清理时数据刚被其他成员更新，请稍后重试",
  );
}

function isAttendanceCleanupTimer(event, context) {
  if (context && context.OPENID) return false;
  const triggerName = String(
    (event && (event.TriggerName || event.triggerName)) || "",
  );
  const triggerType = String(
    (event && (event.Type || event.type)) || "",
  ).toLowerCase();
  return triggerName === ATTENDANCE_CLEANUP_TRIGGER ||
    triggerType === "timer" ||
    String(process.env.TRIGGER_SRC || "").toLowerCase() === "timer";
}

async function createMaterialUrl(state, openid, payload) {
  const material = getMaterial(
    state,
    openid,
    String(payload.projectId || ""),
    String(payload.stageId || ""),
  );
  const response = await cloud.getTempFileURL({
    fileList: [material.fileId],
  });
  const file = response.fileList && response.fileList[0];
  if (!file || file.status !== 0 || !file.tempFileURL) {
    throw new DomainError("FILE_UNAVAILABLE", "材料文件暂时无法下载");
  }
  return {
    fileName: material.fileName,
    url: file.tempFileURL,
  };
}

async function createTaskMaterialUrl(state, openid, payload) {
  const material = getTaskMaterial(
    state,
    openid,
    String(payload.taskId || ""),
    String(payload.userId || ""),
    String(payload.fileId || ""),
  );
  const response = await cloud.getTempFileURL({
    fileList: [material.fileId],
  });
  const file = response.fileList && response.fileList[0];
  if (!file || file.status !== 0 || !file.tempFileURL) {
    throw new DomainError("FILE_UNAVAILABLE", "任务材料暂时无法下载");
  }
  return {
    fileName: material.fileName,
    url: file.tempFileURL,
  };
}

async function cleanupOrphanUploads(state, openid, payload) {
  const fileIds = getOrphanUploadFileIds(state, openid, payload);
  if (!fileIds.length) return { deletedCount: 0, skippedReferenced: true };
  await cloud.deleteFile({ fileList: fileIds });
  return { deletedCount: fileIds.length, skippedReferenced: false };
}

async function exportAttendanceExcel(state, openid, unionid, payload) {
  const data = getAttendanceExportData(state, openid, payload);
  // ExcelJS 体积较大，仅在管理员真正导出时加载，避免登录、切页和打卡等
  // 高频调用为不使用的表格能力承担冷启动成本。
  const { createAttendanceWorkbook } = require("./attendance-workbook");
  const buffer = await createAttendanceWorkbook(data);
  const report = data.report;
  const fileName = `408实验室打卡_${report.startDate}_${report.endDate}.xlsx`;
  const cloudPath = `lab-exports/${data.generatedBy.id}/${Date.now()}-${report.startDate}-${report.endDate}.xlsx`;
  const upload = await cloud.uploadFile({ cloudPath, fileContent: Buffer.from(buffer) });
  const fileId = upload.fileID;
  let logged;
  try {
    logged = await mutateState(openid, unionid, "recordAttendanceExport", {
      fileId,
      fileName,
      startDate: report.startDate,
      endDate: report.endDate,
      groupId: report.groupId,
      memberCount: report.rows.length,
    }, `export:${Date.now()}:${Math.random().toString(36).slice(2, 10)}`);
  } catch (error) {
    // 上传完成但审计写入失败时立即回收孤立文件，避免长期占用云存储。
    try {
      await cloud.deleteFile({ fileList: [fileId] });
    } catch (cleanupError) {
      console.warn("orphan attendance export cleanup failed", {
        fileId,
        message: cleanupError && cleanupError.errMsg || cleanupError && cleanupError.message,
      });
    }
    throw error;
  }
  const response = await cloud.getTempFileURL({ fileList: [fileId] });
  const file = response.fileList && response.fileList[0];
  if (!file || file.status !== 0 || !file.tempFileURL) {
    throw new DomainError("FILE_UNAVAILABLE", "导出文件已生成，但暂时无法获取下载地址");
  }
  return {
    fileName,
    fileId,
    url: file.tempFileURL,
    exportJobId: logged.result.exportJobId,
    startDate: report.startDate,
    endDate: report.endDate,
    memberCount: report.rows.length,
  };
}

async function dispatchBusiness(event, openid, unionid = "", context = {}) {
  const action = String((event && event.action) || "");
  const payload = (event && event.payload) || {};
  const requestId = String((event && event.requestId) || "");

  try {
    if (action === "health") {
      const state = await queryState();
      return success({
        schemaVersion: SCHEMA_VERSION,
        initialized: Boolean(state),
        environment: context.ENV || "",
        superAdminBound: Boolean(state && state.settings.superAdminOpenid),
        superAdminBootstrapConfigured: Boolean(process.env.SUPER_ADMIN_OPENID),
        attendanceCleanupTimerReady: Boolean(
          state && state.settings.attendanceCleanupTimerVerifiedAt,
        ),
        attendanceCleanupTimerVerifiedAt: state
          ? String(state.settings.attendanceCleanupTimerVerifiedAt || "")
          : "",
      });
    }
    if (action === "session") {
      const cleanup = await cleanupAttendanceState(null, { returnState: true });
      return success(getSession(cleanup.state, openid));
    }
    if (action === "getMaterialUrl") {
      const state = await ensureStateDocument();
      return success(await createMaterialUrl(state, openid, payload));
    }
    if (action === "getPetState") {
      const cleanup = await cleanupAttendanceState(null, { returnState: true });
      return success(getPetState(cleanup.state, openid, payload.supportsPools === true));
    }
    if (action === "getPetTransactions") {
      const state = await ensureStateDocument();
      return success(getPetTransactions(state, openid, payload));
    }
    if (action === "getAvatarUrls") {
      const state = await ensureStateDocument();
      const fileIds = getAvatarFileIds(state, openid, payload);
      const response = await cloud.getTempFileURL({ fileList: fileIds });
      const urls = {};
      (response.fileList || []).forEach((file) => {
        if (file.status === 0 && file.tempFileURL && fileIds.includes(file.fileID)) {
          urls[file.fileID] = file.tempFileURL;
        }
      });
      return success({ urls });
    }
    if (action === "getTeamDissolutionImpact") {
      const state = await ensureStateDocument();
      return success(getTeamDissolutionImpact(state, openid, payload));
    }
    if (action === "getAttendanceAnomalies") {
      const cleanup = await cleanupAttendanceState(null, { returnState: true });
      return success(getAttendanceAnomalies(cleanup.state, openid, payload));
    }
    if (action === "getCompetitionDeletionImpact") {
      const state = await ensureStateDocument();
      return success(competitionDeletionImpact(state, openid, payload));
    }
    if (action === "getTaskSubmissions") {
      const state = await ensureStateDocument();
      return success({
        submissions: getTaskSubmissions(
          state,
          openid,
          String(payload.taskId || ""),
        ),
      });
    }
    if (action === "getTaskMaterialUrl") {
      const state = await ensureStateDocument();
      return success(await createTaskMaterialUrl(state, openid, payload));
    }
    if (action === "cleanupOrphanUploads") {
      const state = await ensureStateDocument();
      return success(await cleanupOrphanUploads(state, openid, payload));
    }
    if (action === "getAttendanceReport") {
      const state = await ensureStateDocument();
      return success(getAttendanceReport(state, openid, payload));
    }
    if (action === "getAttendanceHistory") {
      const state = await ensureStateDocument();
      return success(getAttendanceHistory(state, openid, payload));
    }
    if (action === "exportAttendanceExcel") {
      const state = await ensureStateDocument();
      return success(await exportAttendanceExcel(state, openid, unionid, payload));
    }
    if (action === "getAuditLogs") {
      const state = await ensureStateDocument();
      return success(getAuditLogs(state, openid, payload));
    }
    if (action === "getPointLedger") {
      const state = await ensureStateDocument();
      return success(getPointLedger(state, openid, payload));
    }
    if (action === "getSystemHealth") {
      const state = await ensureStateDocument();
      const health = getSystemHealth(state, openid);
      const superAdminBootstrapConfigured = Boolean(process.env.SUPER_ADMIN_OPENID);
      const noticeTemplateConfigured = Boolean(process.env.NOTICE_TEMPLATE_ID);
      const teamInviteTemplateConfigured = Boolean(process.env.TEAM_INVITE_TEMPLATE_ID);
      if (!superAdminBootstrapConfigured || !noticeTemplateConfigured ||
          !teamInviteTemplateConfigured) {
        health.recommendations = health.recommendations.filter(
          (item) => !String(item).startsWith("核心定时任务、"),
        );
      }
      if (!superAdminBootstrapConfigured) {
        health.recommendations.push("云函数尚未配置 SUPER_ADMIN_OPENID，迁移环境时无法自动恢复最高管理员绑定。");
      }
      if (!noticeTemplateConfigured) {
        health.recommendations.push("尚未配置通知订阅模板，站内通知可用，但微信服务通知不会发送。");
      }
      if (!teamInviteTemplateConfigured) {
        health.recommendations.push("尚未配置组队邀请订阅模板，站内邀请可用，但微信服务通知不会发送。");
      }
      if (
        health.status === "healthy" &&
        (!superAdminBootstrapConfigured || !noticeTemplateConfigured ||
          !teamInviteTemplateConfigured)
      ) {
        health.status = "warning";
      }
      return success(Object.assign(health, {
        superAdminBootstrapConfigured,
        noticeTemplateConfigured,
        teamInviteTemplateConfigured,
      }));
    }
    return success(await mutateState(openid, unionid, action, payload, requestId));
  } catch (error) {
    return failure(error);
  }
}

async function getAndroidMember(openid) {
  const result = await db.collection(COLLECTION).where({ _id: WORKSPACE_ID })
    .field({ users: true }).limit(1).get();
  const row = result.data && result.data[0];
  return row ? findUserByOpenid(ensureState({ users: row.users }), openid) : null;
}

function createAndroidRuntime({
  store = createCloudIdentityStore(db),
  provider = createCloudUploadProvider(cloud),
  getMember = getAndroidMember,
  dispatch = (openid, event) => dispatchBusiness(event, openid),
  now = Date.now,
} = {}) {
  const auth = createAndroidAuth({
    store, getMember, now,
    registerMember: (openid, nickname) =>
      mutateState(openid, "", "registerAndroidPasswordMember", { nickname }, "android-register-" + openid),
  });
  const uploads = createAndroidUploads({ store, provider, getMember, now });
  const gateway = createAndroidGateway({
    auth, uploads, dispatch,
    publicSession: async () => ({
      needsProfile: true,
      snapshot: createPublicSnapshot(await queryState() || createInitialState()),
    }),
  });
  return { auth, handle: gateway.handle };
}

let androidRuntime;
function getAndroidRuntime() {
  if (!androidRuntime) androidRuntime = createAndroidRuntime();
  return androidRuntime;
}

exports.createAndroidRuntime = createAndroidRuntime;
exports.main = async (event) => {
  const context = cloud.getWXContext() || {};
  const openid = context.OPENID;
  const androidEnabled = process.env.ANDROID_HTTP_ENABLED === "1";
  if (isHttpEvent(event)) {
    return androidEnabled && !openid ? getAndroidRuntime().handle(event) : disabled();
  }
  if (isAttendanceCleanupTimer(event, context)) {
    try {
      return success(await cleanupAttendanceState(event && event.Time, { markTimerInvocation: true }));
    } catch (error) {
      return failure(error);
    }
  }
  if (!openid) return failure(new DomainError("UNAUTHENTICATED", "无法识别微信身份"));
  const action = event && event.action;
  if (action === "registerAndroidPasswordMember") {
    return failure(new DomainError("FORBIDDEN", "该操作只能由账号注册入口处理"));
  }
  if (action === "createAndroidWechatCode") {
    try {
      if (!androidEnabled) throw new DomainError("APP_SERVER_DISABLED", "此云环境尚未开启安卓接入");
      return success(await getAndroidRuntime().auth.createWechatCode(openid));
    } catch (error) {
      return failure(error);
    }
  }
  return dispatchBusiness(event, openid, context.UNIONID || "", context);
};
