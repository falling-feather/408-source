const cloud = require("wx-server-sdk");
const {
  ACTIVE_ATTENDANCE_PURGE_VERSION,
  DomainError,
  SCHEMA_VERSION,
  cleanupActiveAttendanceRecords,
  createInitialState,
  createSnapshot,
  competitionDeletionImpact,
  dispatchMutation,
  ensureState,
  getMaterial,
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
  return ensureState(state);
}

async function ensureStateDocument() {
  let state = await queryState();
  if (state) return state;
  state = createInitialState();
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

async function mutateState(openid, unionid, action, payload) {
  for (let attempt = 0; attempt < MAX_WRITE_RETRIES; attempt += 1) {
    const state = await ensureStateDocument();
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
    const mutation = dispatchMutation(
      state,
      openid,
      unionid,
      action,
      payload,
    );
    mutation.state.version = baseVersion + 1;
    const updateData = Object.assign({}, mutation.state);
    const updateResult = await db
      .collection(COLLECTION)
      .where({ _id: WORKSPACE_ID, version: baseVersion })
      .update({ data: updateData });
    if (updatedCount(updateResult) === 1) {
      return {
        result: mutation.result,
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
    const baseVersion = Number(state.version || 0);
    const migrationRequired = Number(
      state.settings.activeAttendancePurgeVersion || 0,
    ) < ACTIVE_ATTENDANCE_PURGE_VERSION;
    const cleanup = cleanupActiveAttendanceRecords(state, {
      referenceTime,
      purgeAllActive: migrationRequired,
    });
    const taskSettlement = settleAutomaticTasks(state, referenceTime);
    const timerMarkRequired = config.markTimerInvocation === true &&
      !state.settings.attendanceCleanupTimerVerifiedAt;

    if (migrationRequired) {
      state.settings.activeAttendancePurgeVersion =
        ACTIVE_ATTENDANCE_PURGE_VERSION;
    }
    if (timerMarkRequired) {
      const parsedTime = new Date(referenceTime || Date.now());
      state.settings.attendanceCleanupTimerVerifiedAt = Number.isNaN(parsedTime.getTime())
        ? new Date().toISOString()
        : parsedTime.toISOString();
    }
    if (
      !migrationRequired &&
      !cleanup.changed &&
      !taskSettlement.changed &&
      !timerMarkRequired
    ) {
      const response = Object.assign({
        migrated: false,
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
    const updateResult = await db
      .collection(COLLECTION)
      .where({ _id: WORKSPACE_ID, version: baseVersion })
      .update({ data: updateData });
    if (updatedCount(updateResult) === 1) {
      const response = Object.assign({
        migrated: migrationRequired,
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

exports.main = async (event) => {
  const context = cloud.getWXContext();
  const openid = context.OPENID;
  const unionid = context.UNIONID || "";
  const action = String((event && event.action) || "");
  const payload = (event && event.payload) || {};

  if (isAttendanceCleanupTimer(event, context)) {
    try {
      return success(await cleanupAttendanceState(event && event.Time, {
        markTimerInvocation: true,
      }));
    } catch (error) {
      return failure(error);
    }
  }

  if (!openid) {
    return failure(new DomainError("UNAUTHENTICATED", "无法识别微信身份"));
  }

  try {
    if (action === "health") {
      const state = await queryState();
      return success({
        schemaVersion: SCHEMA_VERSION,
        initialized: Boolean(state),
        environment: context.ENV || "",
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
    return success(await mutateState(openid, unionid, action, payload));
  } catch (error) {
    return failure(error);
  }
};
