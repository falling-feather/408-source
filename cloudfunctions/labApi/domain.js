const SUPER_ADMIN_NICKNAME = "落入白川的羽";
const PASSWORD_MEMBER_PREFIX = "app-pwd-";
function isPasswordMember(openid) {
  return typeof openid === "string" && openid.startsWith(PASSWORD_MEMBER_PREFIX) &&
    /^[0-9a-f]{32}$/.test(openid.slice(PASSWORD_MEMBER_PREFIX.length));
}
const { requestFingerprint } = require("./request-fingerprint");
const { DomainError } = require("./domain-error");
const pets = require("./pets");

const ROLES = {
  SUPER_ADMIN: "super_admin",
  ADMIN: "admin",
  MEMBER: "member",
};

const SCHEMA_VERSION = 14;
const ACTIVE_ATTENDANCE_PURGE_VERSION = 1;
const MAX_TEAM_SIZE = 20;
const MAX_FILE_SIZE = 20 * 1024 * 1024;
const MAX_AUDIT_LOGS = 1000;
const MAX_MUTATION_RECEIPTS = 500;
const MUTATION_RECEIPT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_TEAM_INVITATIONS = 1000;
const TEAM_INVITATION_HISTORY_TTL_MS = 90 * 24 * 60 * 60 * 1000;
const MAX_TASK_FILES = 6;
const MAX_REVIEW_HISTORY = 50;
const MAX_ATTENDANCE_DAILY_CELLS = 50000;
const MAX_ATTENDANCE_EXPORT_DETAIL_ROWS = 50000;
const TEAM_SHARE_INVITE_TTL_MS = 30 * 60 * 1000;
const TEAM_DIRECT_INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const TASK_COMPLETION_RULES = ["read", "submission", "auto", "review"];
const TASK_STATUSES = ["published", "closed", "withdrawn"];
const TASK_RECURRENCES = ["none", "weekly", "monthly"];
const USER_STATUSES = ["pending", "active", "suspended", "archived"];
const NOTICE_SCOPES = ["global", "group", "users"];
const NOTICE_PRIORITIES = ["normal", "important", "urgent"];
const NOTICE_STATUSES = ["draft", "published", "revoked"];
const STAGE_SUBMISSION_POLICIES = [
  "material_required",
  "material_or_offline",
  "offline_approval",
  "admin_direct",
];

function clone(value) {
  if (value === undefined || value === null) return value;
  return JSON.parse(JSON.stringify(value));
}

function now() {
  return new Date().toISOString();
}

function today() {
  return chinaDateKey(now());
}

function createId(prefix) {
  return [
    prefix,
    Date.now().toString(36),
    Math.random().toString(36).slice(2, 10),
  ].join("-");
}

function uniqueCloudFileIds(values) {
  return Array.from(new Set(
    (values || []).map(String).filter((value) => value.startsWith("cloud://")),
  ));
}

function taskCompletionFileIds(completions) {
  return uniqueCloudFileIds((completions || []).flatMap((completion) =>
    (Array.isArray(completion.materials) ? completion.materials : [])
      .map((material) => material && material.fileId),
  ));
}

function projectMaterialFileIds(projects) {
  return uniqueCloudFileIds((projects || []).flatMap((project) =>
    (Array.isArray(project.stageStates) ? project.stageStates : [])
      .map((stageState) => stageState && stageState.material && stageState.material.fileId),
  ));
}

function referencedCloudFileIds(state) {
  return new Set(uniqueCloudFileIds([
    ...state.users.map((user) => user.avatarUrl),
    ...projectMaterialFileIds(state.projects),
    ...taskCompletionFileIds(state.taskCompletions),
    ...state.notices.flatMap((notice) =>
      (Array.isArray(notice.attachments) ? notice.attachments : [])
        .map((attachment) => attachment && attachment.fileId)),
    ...state.exportJobs.map((job) => job.fileId),
  ]));
}

function getOrphanUploadFileIds(state, openid, payload) {
  const next = ensureState(state);
  const user = requireUser(next, openid);
  const files = Array.isArray(payload && payload.files) ? payload.files : [];
  if (!files.length || files.length > 12) {
    throw new DomainError("VALIDATION_ERROR", "请选择 1 到 12 个待清理文件");
  }
  const allowedPrefixes = [
    `lab-submissions/${user.id}/`,
    `lab-task-submissions/${user.id}/`,
  ];
  const referenced = referencedCloudFileIds(next);
  return uniqueCloudFileIds(files.map((item, index) => {
    const fileId = String(item && item.fileId || "");
    const cloudPath = String(item && item.cloudPath || "");
    if (!allowedPrefixes.some((prefix) => cloudPath.startsWith(prefix)) ||
        !fileId.startsWith("cloud://") || !fileId.endsWith(`/${cloudPath}`)) {
      throw new DomainError(
        "VALIDATION_ERROR",
        `第 ${index + 1} 个待清理文件不属于当前微信身份`,
      );
    }
    return referenced.has(fileId) ? "" : fileId;
  }));
}

function createInitialState() {
  return {
    schemaVersion: SCHEMA_VERSION,
    version: 0,
    settings: {
      superAdminOpenid: "",
      activeAttendancePurgeVersion: ACTIVE_ATTENDANCE_PURGE_VERSION,
      petSchemaVersion: pets.PET_SCHEMA_VERSION,
    },
    users: [],
    groups: [],
    groupApplications: [],
    competitions: [],
    projects: [],
    teamInvitations: [],
    notices: [],
    noticeReceipts: [],
    tasks: [],
    taskCompletions: [],
    pointLedger: [],
    attendanceRules: [],
    attendanceRecords: [],
    attendanceAdjustments: [],
    attendanceAnomalies: [],
    exportJobs: [],
    mutationReceipts: [],
    auditLogs: [],
    createdAt: now(),
    updatedAt: now(),
  };
}

function ensureState(state) {
  const next = state || createInitialState();
  next.schemaVersion = SCHEMA_VERSION;
  next.version = Number(next.version || 0);
  next.settings = next.settings || { superAdminOpenid: "" };
  next.settings.superAdminOpenid = String(next.settings.superAdminOpenid || "");
  next.users = Array.isArray(next.users) ? next.users : [];
  next.groups = Array.isArray(next.groups) ? next.groups : [];
  next.groupApplications = Array.isArray(next.groupApplications)
    ? next.groupApplications
    : [];
  next.competitions = Array.isArray(next.competitions)
    ? next.competitions
    : [];
  next.projects = Array.isArray(next.projects) ? next.projects : [];
  next.teamInvitations = Array.isArray(next.teamInvitations)
    ? next.teamInvitations
    : [];
  next.notices = Array.isArray(next.notices) ? next.notices : [];
  next.noticeReceipts = Array.isArray(next.noticeReceipts)
    ? next.noticeReceipts
    : [];
  next.tasks = Array.isArray(next.tasks) ? next.tasks : [];
  next.taskCompletions = Array.isArray(next.taskCompletions)
    ? next.taskCompletions
    : [];
  next.pointLedger = Array.isArray(next.pointLedger)
    ? next.pointLedger
    : [];
  next.attendanceRules = Array.isArray(next.attendanceRules)
    ? next.attendanceRules
    : [];
  next.attendanceRecords = Array.isArray(next.attendanceRecords)
    ? next.attendanceRecords
    : [];
  next.attendanceAdjustments = Array.isArray(next.attendanceAdjustments)
    ? next.attendanceAdjustments
    : [];
  next.attendanceAnomalies = Array.isArray(next.attendanceAnomalies)
    ? next.attendanceAnomalies
    : [];
  next.exportJobs = Array.isArray(next.exportJobs) ? next.exportJobs : [];
  next.mutationReceipts = Array.isArray(next.mutationReceipts)
    ? next.mutationReceipts
    : [];
  next.auditLogs = Array.isArray(next.auditLogs) ? next.auditLogs : [];
  pets.normalizeState(next);
  next.users.forEach((user) => {
    user.avatarUrl = String(user.avatarUrl || "");
    user.status = USER_STATUSES.includes(user.status) ? user.status : "active";
    user.statusReason = String(user.statusReason || "");
    user.statusUpdatedAt = String(user.statusUpdatedAt || "");
    user.statusUpdatedBy = String(user.statusUpdatedBy || "");
  });
  next.competitions.forEach((competition) => {
    competition.stages = Array.isArray(competition.stages)
      ? competition.stages.map((stage) => Object.assign({}, stage, {
        submissionPolicy: STAGE_SUBMISSION_POLICIES.includes(stage.submissionPolicy)
          ? stage.submissionPolicy
          : "material_required",
        instructions: String(stage.instructions || ""),
      }))
      : [];
  });
  next.projects.forEach((project) => {
    project.memberIds = Array.from(new Set(
      Array.isArray(project.memberIds) ? project.memberIds.filter(Boolean) : [],
    ));
    project.leaderId = project.mode === "team"
      ? String(
          project.leaderId && project.memberIds.includes(project.leaderId)
            ? project.leaderId
            : project.createdBy && project.memberIds.includes(project.createdBy)
              ? project.createdBy
              : project.memberIds[0] || "",
        )
      : "";
    (Array.isArray(project.stageStates) ? project.stageStates : []).forEach(
      (stageState) => {
        stageState.reviewHistory = Array.isArray(stageState.reviewHistory)
          ? stageState.reviewHistory.slice(-MAX_REVIEW_HISTORY)
          : [];
      },
    );
  });
  const invitationNow = Date.now();
  const normalizedInvitations = next.teamInvitations.map((invitation) => ({
    id: String(invitation.id || createId("team-invite")),
    token: String(invitation.token || ""),
    kind: invitation.kind === "share" ? "share" : "direct",
    competitionId: String(invitation.competitionId || ""),
    projectId: String(invitation.projectId || ""),
    inviterId: String(invitation.inviterId || ""),
    invitedUserId: String(invitation.invitedUserId || ""),
    status: ["pending", "accepted", "declined", "expired"].includes(invitation.status)
      ? invitation.status
      : "pending",
    acceptedUserIds: Array.from(new Set(
      Array.isArray(invitation.acceptedUserIds)
        ? invitation.acceptedUserIds.filter(Boolean)
        : [],
    )),
    createdAt: String(invitation.createdAt || now()),
    expiresAt: String(invitation.expiresAt || now()),
    respondedAt: String(invitation.respondedAt || ""),
  })).filter((invitation) => invitation.projectId && invitation.competitionId);
  normalizedInvitations.forEach((invitation) => {
    if (invitation.status === "pending" &&
        new Date(invitation.expiresAt).getTime() <= invitationNow) {
      invitation.status = "expired";
      invitation.respondedAt = invitation.respondedAt || invitation.expiresAt;
    }
  });
  const pendingInvitations = normalizedInvitations.filter(
    (invitation) => invitation.status === "pending",
  );
  const invitationHistoryCutoff = invitationNow - TEAM_INVITATION_HISTORY_TTL_MS;
  const recentInvitationHistory = normalizedInvitations
    .filter((invitation) => {
      if (invitation.status === "pending") return false;
      const activityAt = new Date(
        invitation.respondedAt || invitation.expiresAt || invitation.createdAt,
      ).getTime();
      return Number.isFinite(activityAt) && activityAt >= invitationHistoryCutoff;
    })
    .sort((left, right) => new Date(
      right.respondedAt || right.expiresAt || right.createdAt,
    ).getTime() - new Date(
      left.respondedAt || left.expiresAt || left.createdAt,
    ).getTime());
  next.teamInvitations = pendingInvitations.concat(
    recentInvitationHistory.slice(
      0,
      Math.max(0, MAX_TEAM_INVITATIONS - pendingInvitations.length),
    ),
  );
  next.tasks.forEach((task) => {
    task.status = TASK_STATUSES.includes(task.status)
      ? task.status
      : "published";
    task.completionRule = TASK_COMPLETION_RULES.includes(task.completionRule)
      ? task.completionRule
      : "read";
    task.submissionRequirements = String(task.submissionRequirements || "");
    task.autoCompleteAt = task.completionRule === "auto"
      ? String(task.autoCompleteAt || "")
      : "";
    task.points = Number.isInteger(Number(task.points))
      ? Math.max(0, Math.min(1000, Number(task.points)))
      : 0;
    task.recurrence = TASK_RECURRENCES.includes(task.recurrence)
      ? task.recurrence
      : "none";
    task.seriesId = String(task.seriesId || "");
    task.seriesIndex = Math.max(0, Number(task.seriesIndex || 0));
  });
  next.taskCompletions.forEach((completion) => {
    completion.id = String(
      completion.id || `task-completion-${completion.taskId || "task"}-${completion.userId || "user"}`,
    );
    completion.status = ["completed", "pending_review", "rejected"].includes(
      completion.status,
    ) ? completion.status : "completed";
    completion.materials = Array.isArray(completion.materials)
      ? completion.materials.slice(0, MAX_TASK_FILES)
      : [];
    completion.note = String(completion.note || "");
    completion.reviewComment = String(completion.reviewComment || "");
    completion.reviewHistory = Array.isArray(completion.reviewHistory)
      ? completion.reviewHistory.slice(-MAX_REVIEW_HISTORY)
      : [];
    completion.awardedPoints = Number(completion.awardedPoints || 0);
  });
  next.attendanceRules.forEach((rule) => {
    const legacySlot = {
      id: `${rule.id || "rule"}-slot-1`,
      name: "默认时段",
      startTime: validTime(rule.startTime) ? rule.startTime : "08:00",
      endTime: validTime(rule.endTime) ? rule.endTime : "18:00",
      flexMinutes: Number(rule.flexMinutes || 0),
    };
    rule.timeSlots = Array.isArray(rule.timeSlots) && rule.timeSlots.length
      ? rule.timeSlots.map((slot, index) => ({
        id: String(slot.id || `${rule.id || "rule"}-slot-${index + 1}`),
        name: String(slot.name || `时段${index + 1}`),
        startTime: String(slot.startTime || legacySlot.startTime),
        endTime: String(slot.endTime || legacySlot.endTime),
        flexMinutes: Number(slot.flexMinutes || 0),
      }))
      : [legacySlot];
    rule.weekdays = Array.isArray(rule.weekdays) && rule.weekdays.length
      ? Array.from(new Set(rule.weekdays.map(Number))).filter(
        (day) => Number.isInteger(day) && day >= 0 && day <= 6,
      )
      : [0, 1, 2, 3, 4, 5, 6];
    const firstSlot = rule.timeSlots[0];
    rule.startTime = firstSlot.startTime;
    rule.endTime = firstSlot.endTime;
    rule.flexMinutes = firstSlot.flexMinutes;
  });
  next.attendanceRecords.forEach((record) => {
    record.slotId = String(record.slotId || `${record.ruleId || "rule"}-slot-1`);
    record.slotName = String(record.slotName || "默认时段");
    record.sessionId = String(record.sessionId || record.id || createId("attendance-session"));
  });
  next.notices = next.notices.map((notice) => ({
    id: String(notice.id || createId("notice")),
    title: String(notice.title || ""),
    content: String(notice.content || ""),
    scope: NOTICE_SCOPES.includes(notice.scope) ? notice.scope : "global",
    groupId: String(notice.groupId || ""),
    targetUserIds: Array.from(new Set(
      Array.isArray(notice.targetUserIds) ? notice.targetUserIds.filter(Boolean) : [],
    )),
    recipientIds: Array.from(new Set(
      Array.isArray(notice.recipientIds) ? notice.recipientIds.filter(Boolean) : [],
    )),
    priority: NOTICE_PRIORITIES.includes(notice.priority)
      ? notice.priority
      : "normal",
    status: NOTICE_STATUSES.includes(notice.status) ? notice.status : "published",
    // V0.7 通知仅支持文本。历史附件元数据保留在原始文档中没有意义且可能
    // 暴露任意 cloud fileID，因此迁移时统一丢弃，后续如需附件必须重新实现
    // 具备上传者命名空间与下载鉴权的完整链路。
    attachments: [],
    publishAt: String(notice.publishAt || notice.createdAt || now()),
    expireAt: String(notice.expireAt || ""),
    createdBy: String(notice.createdBy || ""),
    createdAt: String(notice.createdAt || now()),
    updatedAt: String(notice.updatedAt || notice.createdAt || now()),
    revokedAt: String(notice.revokedAt || ""),
    revokedBy: String(notice.revokedBy || ""),
  }));
  next.noticeReceipts = next.noticeReceipts.map((receipt) => ({
    id: String(receipt.id || createId("notice-receipt")),
    noticeId: String(receipt.noticeId || ""),
    userId: String(receipt.userId || ""),
    deliveredAt: String(receipt.deliveredAt || receipt.createdAt || now()),
    readAt: String(receipt.readAt || ""),
    createdAt: String(receipt.createdAt || receipt.deliveredAt || now()),
  })).filter((receipt) => receipt.noticeId && receipt.userId);
  const receiptCutoff = Date.now() - MUTATION_RECEIPT_TTL_MS;
  next.mutationReceipts = next.mutationReceipts
    .filter((receipt) => {
      const createdAt = new Date(receipt && receipt.createdAt || 0).getTime();
      return receipt && receipt.requestId && Number.isFinite(createdAt) &&
        createdAt >= receiptCutoff;
    })
    .slice(-MAX_MUTATION_RECEIPTS);
  next.groups.forEach((group) => {
    group.memberIds = Array.from(new Set(
      Array.isArray(group.memberIds) ? group.memberIds.filter(Boolean) : [],
    ));
    group.leaderId = String(group.leaderId || "");
    if (group.leaderId && !group.memberIds.includes(group.leaderId)) {
      group.leaderId = "";
    }
  });
  next.tasks.forEach((task) => {
    if (Array.isArray(task.recipientIds)) {
      task.recipientIds = Array.from(new Set(task.recipientIds.filter(Boolean)));
      return;
    }
    const activeIds = new Set(next.users.filter((user) => user.status === "active")
      .map((user) => user.id));
    if ((task.scope || "global") === "group") {
      const group = next.groups.find((item) => item.id === task.groupId);
      task.recipientIds = group
        ? group.memberIds.filter((userId) => activeIds.has(userId))
        : [];
    } else {
      task.recipientIds = Array.from(activeIds);
    }
  });
  next.createdAt = next.createdAt || now();
  next.updatedAt = next.updatedAt || now();
  return next;
}

function normalizeNickname(value) {
  return String(value || "").trim();
}

function requireText(value, label, maxLength) {
  const text = String(value || "").trim();
  if (!text) throw new DomainError("VALIDATION_ERROR", `请输入${label}`);
  if (text.length > maxLength) {
    throw new DomainError(
      "VALIDATION_ERROR",
      `${label}不能超过${maxLength}个字符`,
    );
  }
  return text;
}

function optionalText(value, label, maxLength) {
  const text = String(value || "").trim();
  if (text.length > maxLength) {
    throw new DomainError(
      "VALIDATION_ERROR",
      `${label}不能超过${maxLength}个字符`,
    );
  }
  return text;
}

function findUserByOpenid(state, openid) {
  return state.users.find((user) => user.openid === openid);
}

function findUser(state, userId) {
  return state.users.find((user) => user.id === userId);
}

function requireBoundUser(state, openid) {
  const user = findUserByOpenid(state, openid);
  if (!user) {
    throw new DomainError("PROFILE_REQUIRED", "请先完成实验室身份绑定");
  }
  return user;
}

function requireUser(state, openid) {
  const user = requireBoundUser(state, openid);
  if (user.status === "pending") {
    throw new DomainError("MEMBERSHIP_PENDING", "成员申请正在等待管理员审核");
  }
  if (user.status === "suspended") {
    throw new DomainError("MEMBERSHIP_SUSPENDED", "当前成员身份已暂停，请联系管理员");
  }
  if (user.status === "archived") {
    throw new DomainError("MEMBERSHIP_ARCHIVED", "当前成员身份已归档，请联系管理员");
  }
  return user;
}

function isAdminRole(role) {
  return role === ROLES.SUPER_ADMIN || role === ROLES.ADMIN;
}

function requireAdmin(state, openid) {
  const user = requireUser(state, openid);
  if (!isAdminRole(user.role)) {
    throw new DomainError("FORBIDDEN", "仅管理员可执行此操作");
  }
  return user;
}

function requireSuperAdmin(state, openid) {
  const user = requireUser(state, openid);
  if (user.role !== ROLES.SUPER_ADMIN) {
    throw new DomainError("FORBIDDEN", "仅最高管理员可执行此操作");
  }
  return user;
}

function pointsForUser(state, userId) {
  return state.pointLedger
    .filter((entry) => entry.userId === userId)
    .reduce((sum, entry) => sum + Number(entry.amount || 0), 0);
}

function pointTotalsByUserId(state) {
  const totals = new Map();
  state.pointLedger.forEach((entry) => {
    totals.set(
      entry.userId,
      Number(totals.get(entry.userId) || 0) + Number(entry.amount || 0),
    );
  });
  return totals;
}

function findGroup(state, groupId) {
  return state.groups.find((group) => group.id === groupId);
}

function findGroupForUser(state, userId) {
  return state.groups.find((group) => group.memberIds.includes(userId)) || null;
}

function publicGroup(state, group) {
  const leader = group.leaderId ? findUser(state, group.leaderId) : null;
  return {
    id: group.id,
    name: group.name,
    description: group.description || "",
    leaderId: group.leaderId || "",
    leaderName: leader ? leader.nickname : "未设置",
    memberIds: group.memberIds.slice(),
    memberCount: group.memberIds.length,
    createdAt: group.createdAt || "",
    updatedAt: group.updatedAt || group.createdAt || "",
  };
}

function isGroupLeader(state, userId, groupId) {
  const group = findGroup(state, groupId);
  return Boolean(group && group.leaderId === userId);
}

function canManageGroupTasks(state, user, groupId) {
  return isAdminRole(user.role) || isGroupLeader(state, user.id, groupId);
}

function canAccessTask(state, user, task) {
  if (!task || !["published", "closed"].includes(task.status)) return false;
  if (isAdminRole(user.role)) return true;
  if (Array.isArray(task.recipientIds)) return task.recipientIds.includes(user.id);
  if ((task.scope || "global") === "global") return true;
  return Boolean(task.groupId && findGroup(state, task.groupId) &&
    findGroup(state, task.groupId).memberIds.includes(user.id));
}

function canManageTask(state, user, task) {
  if (!task || !user) return false;
  if ((task.scope || "global") === "global") return isAdminRole(user.role);
  return canManageGroupTasks(state, user, task.groupId);
}

function isTaskAutoCompleted(task, referenceTime) {
  if (
    !task ||
    task.status !== "published" ||
    task.completionRule !== "auto" ||
    !task.autoCompleteAt
  ) {
    return false;
  }
  const completedAt = new Date(task.autoCompleteAt).getTime();
  const currentTime = new Date(referenceTime || now()).getTime();
  return Number.isFinite(completedAt) && Number.isFinite(currentTime) &&
    currentTime >= completedAt;
}

function taskCompletionForUser(state, task, userId, referenceTime) {
  const stored = state.taskCompletions.find(
    (item) => item.taskId === task.id && item.userId === userId,
  );
  if (stored) return stored;
  if (!isTaskAutoCompleted(task, referenceTime)) return null;
  return {
    id: `task-auto-${task.id}-${userId}`,
    taskId: task.id,
    userId,
    status: "completed",
    materials: [],
    note: "",
    completedAt: task.autoCompleteAt,
    automatic: true,
  };
}

function appendPointLedger(state, values) {
  const amount = Number(values.amount || 0);
  if (!amount) return null;
  const entry = Object.assign({
    id: createId("points"),
    amount,
    createdAt: now(),
  }, values);
  state.pointLedger.push(entry);
  return entry;
}

function revalueTaskCompletionPoints(state, task, completion, actorId, detail) {
  if (!completion || completion.status !== "completed") return 0;
  const targetPoints = Math.max(0, Number(task.points || 0));
  const awardedPoints = Number(completion.awardedPoints || 0);
  const difference = targetPoints - awardedPoints;
  if (difference) {
    appendPointLedger(state, {
      userId: completion.userId,
      amount: difference,
      taskId: task.id,
      sourceType: awardedPoints === 0 ? "task" : "task_revalue",
      source: `工作任务：${task.title}`,
      detail: detail || (awardedPoints === 0
        ? "完成工作任务"
        : `任务分值由 ${awardedPoints} 分调整为 ${targetPoints} 分`),
      approvedBy: actorId || task.createdBy || "",
    });
  }
  completion.awardedPoints = targetPoints;
  completion.pointAwardedAt = difference ? now() : completion.pointAwardedAt || "";
  return difference;
}

function eligibleTaskUserIds(state, task) {
  if (Array.isArray(task.recipientIds)) return task.recipientIds.slice();
  if ((task.scope || "global") === "group") {
    const group = findGroup(state, task.groupId);
    return group ? group.memberIds.slice() : [];
  }
  const completedAt = new Date(task.autoCompleteAt || now()).getTime();
  return state.users
    .filter((user) => {
      const joinedAt = new Date(user.joinedAt || 0).getTime();
      return !Number.isFinite(joinedAt) || !Number.isFinite(completedAt) ||
        joinedAt <= completedAt;
    })
    .map((user) => user.id);
}

function settleAutomaticTasks(state, referenceTime) {
  let completedCount = 0;
  let ledgerCount = 0;
  state.tasks
    .filter((task) => task.status === "published" && isTaskAutoCompleted(task, referenceTime))
    .forEach((task) => {
      eligibleTaskUserIds(state, task).forEach((userId) => {
        const user = findUser(state, userId);
        if (!user) return;
        let completion = state.taskCompletions.find(
          (item) => item.taskId === task.id && item.userId === userId,
        );
        if (!completion) {
          completion = upsertTaskCompletion(state, task, user, {
            status: "completed",
            materials: [],
            note: "",
            automatic: true,
            completedAt: task.autoCompleteAt,
          });
          completedCount += 1;
        }
        if (completion.status === "completed") {
          const difference = revalueTaskCompletionPoints(
            state,
            task,
            completion,
            task.createdBy,
            "任务到达设定时间后自动完成",
          );
          if (difference) ledgerCount += 1;
        }
      });
    });
  return {
    changed: completedCount > 0 || ledgerCount > 0,
    completedCount,
    ledgerCount,
  };
}

function publicUser(state, user, options) {
  const settings = options || {};
  const group = findGroupForUser(state, user.id);
  const result = {
    id: user.id,
    nickname: user.nickname,
    role: user.role,
    status: USER_STATUSES.includes(user.status) ? user.status : "active",
    avatarUrl: user.avatarUrl || "",
    authSource: isPasswordMember(user.openid) ? "android_password" : "wechat_cloud",
    joinedAt: user.joinedAt,
    updatedAt: user.updatedAt || user.joinedAt || "",
    points: Object.prototype.hasOwnProperty.call(settings, "points")
      ? Number(settings.points || 0)
      : pointsForUser(state, user.id),
    groupId: group ? group.id : "",
    groupName: group ? group.name : "未分组",
    isGroupLeader: Boolean(group && group.leaderId === user.id),
    displayPet: user.status === "active" ? pets.getDisplayPet(state, user.id) : null,
  };
  if (settings.includeStatusDetails) {
    result.statusReason = String(user.statusReason || "");
    result.statusUpdatedAt = String(user.statusUpdatedAt || "");
    result.statusUpdatedBy = String(user.statusUpdatedBy || "");
  }
  return result;
}

function getAvatarFileIds(state, openid, payload) {
  const next = ensureState(state);
  const actor = requireBoundUser(next, openid);
  const fileIds = payload && payload.fileIds;
  if (!Array.isArray(fileIds) || fileIds.length < 1 || fileIds.length > 50 ||
      fileIds.some((fileId) => typeof fileId !== "string")) {
    throw new DomainError("VALIDATION_ERROR", "每次请选择 1 到 50 个头像文件");
  }
  const visible = next.users.filter((user) => user.id === actor.id ||
    (actor.status === "active" && (isAdminRole(actor.role) || user.status === "active")));
  const allowed = new Set(visible.map((user) => user.avatarUrl).filter((url) =>
    String(url || "").startsWith("cloud://")));
  if (fileIds.some((fileId) => !allowed.has(fileId))) {
    throw new DomainError("FORBIDDEN", "无权读取该头像或文件不是当前成员头像");
  }
  return Array.from(new Set(fileIds));
}

function publicTask(task, options) {
  const settings = options || {};
  const result = clone(task);
  // recipientIds 是服务端用于冻结任务受众的权限字段，客户端无须获取。
  // 尤其不能让访客或普通成员据此枚举实验室内部用户 ID。
  delete result.recipientIds;
  if (settings.guest) {
    delete result.createdBy;
    delete result.updatedBy;
    delete result.closedBy;
    delete result.withdrawnBy;
  }
  return result;
}

function publicCompetition(competition) {
  const result = clone(competition);
  delete result.createdBy;
  delete result.updatedBy;
  return result;
}

function publicProject(project) {
  const result = clone(project);
  delete result.createdBy;
  return result;
}

function pushAudit(state, actor, action, targetType, targetId, summary) {
  state.auditLogs.push({
    id: createId("audit"),
    actorUserId: actor ? actor.id : "",
    action,
    targetType,
    targetId: targetId || "",
    summary: String(summary || "").slice(0, 500),
    createdAt: now(),
  });
  if (state.auditLogs.length > MAX_AUDIT_LOGS) {
    state.auditLogs = state.auditLogs.slice(-MAX_AUDIT_LOGS);
  }
}

function createParticipationSummaries(state) {
  const result = [];
  state.projects.forEach((project) => {
    project.memberIds.forEach((userId) => {
      const user = findUser(state, userId);
      if (!user || user.status !== "active") return;
      result.push({
        id: user.id,
        nickname: user.nickname,
        avatarUrl: user.avatarUrl || "",
        displayPet: pets.getDisplayPet(state, user.id),
        updatedAt: user.updatedAt || user.joinedAt || "",
        competitionId: project.competitionId,
        mode: project.mode,
        teamSize: project.memberIds.length,
        joinedAt: project.createdAt,
      });
    });
  });
  return result;
}

function chinaDateKey(value) {
  const date = new Date(value || now());
  const shifted = new Date(date.getTime() + 8 * 60 * 60 * 1000);
  return shifted.toISOString().slice(0, 10);
}

function validTime(value) {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(String(value || ""));
}

function timeAt(dateKey, value) {
  return new Date(`${dateKey}T${value}:00+08:00`).getTime();
}

function attendanceWindow(rule, slot, dateKey) {
  const target = slot || rule;
  const startAt = timeAt(dateKey, target.startTime);
  const endAt = timeAt(dateKey, target.endTime);
  const flexMs = Number(target.flexMinutes || 0) * 60 * 1000;
  return {
    startAt,
    endAt,
    checkinOpenAt: startAt - flexMs,
    cleanupAt: endAt + flexMs,
  };
}

function weekdayForDateKey(dateKey) {
  return new Date(`${dateKey}T12:00:00+08:00`).getUTCDay();
}

function distanceMeters(latitudeA, longitudeA, latitudeB, longitudeB) {
  const radians = Math.PI / 180;
  const latA = Number(latitudeA) * radians;
  const latB = Number(latitudeB) * radians;
  const deltaLat = (Number(latitudeB) - Number(latitudeA)) * radians;
  const deltaLng = (Number(longitudeB) - Number(longitudeA)) * radians;
  const part = Math.sin(deltaLat / 2) ** 2 +
    Math.cos(latA) * Math.cos(latB) * Math.sin(deltaLng / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(part)));
}

function activeAttendanceRules(state, user, dateKey) {
  const group = findGroupForUser(state, user.id);
  const weekday = weekdayForDateKey(dateKey || chinaDateKey());
  return state.attendanceRules.filter((rule) =>
    rule.enabled !== false &&
    (!Array.isArray(rule.weekdays) || rule.weekdays.includes(weekday)) && (
      rule.scope === "global" ||
      (rule.scope === "group" && group && rule.groupId === group.id)
    ),
  );
}

function hasConfiguredAttendanceRules(state, user) {
  const group = findGroupForUser(state, user.id);
  return state.attendanceRules.some((rule) =>
    rule.enabled !== false && (
      rule.scope === "global" ||
      (rule.scope === "group" && group && rule.groupId === group.id)
    ),
  );
}

function defaultAttendanceRule() {
  return {
    id: "default-unrestricted",
    name: "默认打卡规则",
    scope: "global",
    groupId: "",
    latitude: null,
    longitude: null,
    radiusMeters: 0,
    startTime: "00:00",
    endTime: "23:59",
    flexMinutes: 0,
    weekdays: [0, 1, 2, 3, 4, 5, 6],
    timeSlots: [{
      id: "default-unrestricted-slot",
      name: "全天",
      startTime: "00:00",
      endTime: "23:59",
      flexMinutes: 0,
    }],
    enabled: true,
    isDefault: true,
  };
}

function availableAttendanceSlots(state, user, referenceTime) {
  const currentTime = new Date(referenceTime || now()).getTime();
  const dateKey = chinaDateKey(referenceTime || currentTime);
  const configuredRules = activeAttendanceRules(state, user, dateKey);
  // 仅在该成员完全没有任何已启用规则时使用“不限位置、全天”的默认规则。
  // 已配置规则但当天星期或时段不匹配时，应明确表现为当前不可打卡。
  const candidates = configuredRules.length
    ? configuredRules
    : hasConfiguredAttendanceRules(state, user)
      ? []
      : [defaultAttendanceRule()];
  const result = [];
  candidates.forEach((rule) => {
    const slots = Array.isArray(rule.timeSlots) && rule.timeSlots.length
      ? rule.timeSlots
      : [{
        id: `${rule.id}-slot-1`,
        name: "默认时段",
        startTime: rule.startTime,
        endTime: rule.endTime,
        flexMinutes: rule.flexMinutes,
      }];
    slots.forEach((slot) => {
      const window = attendanceWindow(rule, slot, dateKey);
      if (currentTime >= window.checkinOpenAt && currentTime < window.endAt) {
        result.push({ rule, slot, window, dateKey });
      }
    });
  });
  return result;
}

function attendanceRecordFlexMinutes(state, record) {
  const storedFlexMinutes = Number(record.flexMinutes);
  if (Number.isFinite(storedFlexMinutes) && storedFlexMinutes >= 0) {
    return storedFlexMinutes;
  }
  const rule = state.attendanceRules.find((item) => item.id === record.ruleId);
  if (!rule) return 0;
  const slots = Array.isArray(rule.timeSlots) ? rule.timeSlots : [];
  const slot = slots.find((item) => item.id === record.slotId);
  const configuredFlexMinutes = Number(
    slot ? slot.flexMinutes : rule.flexMinutes,
  );
  return Number.isFinite(configuredFlexMinutes) && configuredFlexMinutes >= 0
    ? configuredFlexMinutes
    : 0;
}

function attendanceRecordCleanupAt(state, record) {
  const storedCleanupAt = Number(record.cleanupAt || 0);
  if (storedCleanupAt > 0) return storedCleanupAt;
  const scheduledEndAt = Number(record.scheduledEndAt || 0);
  if (scheduledEndAt <= 0) return 0;
  return scheduledEndAt + attendanceRecordFlexMinutes(state, record) * 60 * 1000;
}

function cleanupActiveAttendanceRecords(state, options) {
  const config = options || {};
  const parsedReferenceTime = new Date(config.referenceTime || now()).getTime();
  const currentTime = Number.isFinite(parsedReferenceTime)
    ? parsedReferenceTime
    : Date.now();
  const purgeAllActive = config.purgeAllActive === true;
  const removedRecords = [];
  let metadataChanged = false;

  state.attendanceRecords = state.attendanceRecords.filter((record) => {
    if (record.status !== "active") return true;
    const cleanupAt = attendanceRecordCleanupAt(state, record);
    if (cleanupAt > 0 && Number(record.cleanupAt || 0) !== cleanupAt) {
      record.cleanupAt = cleanupAt;
      metadataChanged = true;
    }
    const expired = cleanupAt <= 0 || currentTime >= cleanupAt;
    if (!purgeAllActive && !expired) return true;
    removedRecords.push(record);
    return false;
  });

  if (removedRecords.length) {
    const detectedAt = new Date(currentTime).toISOString();
    removedRecords.forEach((record) => {
      state.attendanceAnomalies.push({
        id: createId("attendance-anomaly"),
        type: purgeAllActive ? "migration_purge" : "missing_clock_out",
        userId: record.userId,
        attendanceRecordId: record.id,
        sessionId: String(record.sessionId || ""),
        date: String(record.date || chinaDateKey(record.checkInAt)),
        checkInAt: String(record.checkInAt || ""),
        scheduledStartAt: Number(record.scheduledStartAt || 0),
        scheduledEndAt: Number(record.scheduledEndAt || 0),
        ruleId: String(record.ruleId || ""),
        slotId: String(record.slotId || ""),
        cleanupAt: Number(record.cleanupAt || 0),
        ruleName: String(record.ruleName || ""),
        slotName: String(record.slotName || ""),
        detectedAt,
        resolvedAt: "",
        resolvedBy: "",
        resolution: "",
      });
    });
    const affectedUserIds = Array.from(new Set(
      removedRecords.map((record) => record.userId).filter(Boolean),
    ));
    pushAudit(
      state,
      null,
      purgeAllActive
        ? "purge_all_active_attendance"
        : "remove_expired_active_attendance",
      "attendance",
      "",
      `${purgeAllActive ? "一次性清除" : "超时清除"} ${removedRecords.length} 条进行中打卡，影响 ${affectedUserIds.length} 人`,
    );
  }

  return {
    changed: metadataChanged || removedRecords.length > 0,
    removedCount: removedRecords.length,
    removedRecordIds: removedRecords.map((record) => record.id),
    affectedUserIds: Array.from(new Set(
      removedRecords.map((record) => record.userId).filter(Boolean),
    )),
  };
}

function recordInterval(record, referenceTime) {
  const start = Math.max(
    new Date(record.checkInAt).getTime(),
    Number(record.scheduledStartAt || 0),
  );
  const actualEnd = record.checkOutAt
    ? new Date(record.checkOutAt).getTime()
    : new Date(referenceTime || now()).getTime();
  const end = Math.min(actualEnd, Number(record.scheduledEndAt || actualEnd));
  return end > start ? { start, end } : null;
}

function mergeMinutes(intervals) {
  const sorted = intervals.filter(Boolean).sort((a, b) => a.start - b.start);
  let minutes = 0;
  let current = null;
  sorted.forEach((interval) => {
    if (!current || interval.start > current.end) {
      if (current) minutes += Math.floor((current.end - current.start) / 60000);
      current = { start: interval.start, end: interval.end };
      return;
    }
    current.end = Math.max(current.end, interval.end);
  });
  if (current) minutes += Math.floor((current.end - current.start) / 60000);
  return minutes;
}

function attendanceMinutesIndex(state, options) {
  const config = options || {};
  const requestedUsers = Array.isArray(config.userIds) && config.userIds.length
    ? new Set(config.userIds)
    : null;
  const requestedDates = Array.isArray(config.dateKeys) && config.dateKeys.length
    ? new Set(config.dateKeys)
    : null;
  const intervalsByUser = new Map();
  const adjustmentsByUser = new Map();
  const referenceTime = config.referenceTime || now();

  state.attendanceRecords.forEach((record) => {
    if ((requestedUsers && !requestedUsers.has(record.userId)) ||
        (requestedDates && !requestedDates.has(record.date))) return;
    if (!intervalsByUser.has(record.userId)) intervalsByUser.set(record.userId, new Map());
    const byDate = intervalsByUser.get(record.userId);
    if (!byDate.has(record.date)) byDate.set(record.date, []);
    const interval = recordInterval(record, referenceTime);
    if (interval) byDate.get(record.date).push(interval);
  });
  state.attendanceAdjustments.forEach((item) => {
    if ((requestedUsers && !requestedUsers.has(item.userId)) ||
        (requestedDates && !requestedDates.has(item.date))) return;
    if (!adjustmentsByUser.has(item.userId)) adjustmentsByUser.set(item.userId, new Map());
    const byDate = adjustmentsByUser.get(item.userId);
    byDate.set(item.date, Number(byDate.get(item.date) || 0) + Number(item.minutes || 0));
  });

  const userIds = new Set([
    ...intervalsByUser.keys(),
    ...adjustmentsByUser.keys(),
    ...(requestedUsers ? requestedUsers : []),
  ]);
  const result = new Map();
  userIds.forEach((userId) => {
    const intervalsByDate = intervalsByUser.get(userId) || new Map();
    const adjustmentsByDate = adjustmentsByUser.get(userId) || new Map();
    const dates = new Set([
      ...intervalsByDate.keys(),
      ...adjustmentsByDate.keys(),
      ...(requestedDates ? requestedDates : []),
    ]);
    const minutesByDate = new Map();
    dates.forEach((date) => {
      const recorded = mergeMinutes(intervalsByDate.get(date) || []);
      const adjusted = Number(adjustmentsByDate.get(date) || 0);
      minutesByDate.set(date, Math.max(0, recorded + adjusted));
    });
    result.set(userId, minutesByDate);
  });
  return result;
}

function attendanceDailyMinutesMap(state, userId, requestedDates) {
  return attendanceMinutesIndex(state, {
    userIds: [userId],
    dateKeys: requestedDates,
  }).get(userId) || new Map();
}

function attendanceMinutes(state, userId, filterDate) {
  const minutesByDate = attendanceDailyMinutesMap(
    state,
    userId,
    filterDate ? [filterDate] : null,
  );
  if (filterDate) return Number(minutesByDate.get(filterDate) || 0);
  return Array.from(minutesByDate.values()).reduce((sum, minutes) => sum + minutes, 0);
}

function createAttendanceSummary(state, user) {
  const currentTime = new Date(now()).getTime();
  const todayKey = chinaDateKey();
  const availableSlots = availableAttendanceSlots(state, user, currentTime);
  const activeRecords = state.attendanceRecords.filter((record) =>
    record.userId === user.id &&
    record.status === "active" &&
    currentTime < attendanceRecordCleanupAt(state, record),
  );
  const inGracePeriod = activeRecords.some((record) =>
    currentTime >= Number(record.scheduledEndAt || 0),
  );
  const todayRecords = state.attendanceRecords.filter((record) =>
    record.userId === user.id && record.date === todayKey,
  );
  const minutesByDate = attendanceMinutesIndex(state, {
    userIds: [user.id],
  }).get(user.id) || new Map();
  return {
    active: activeRecords.length > 0,
    autoEnded: false,
    inGracePeriod,
    activeRuleNames: Array.from(new Set(activeRecords.map((record) =>
      record.slotName ? `${record.ruleName}·${record.slotName}` : record.ruleName,
    ))),
    checkInAt: activeRecords.length
      ? activeRecords.map((record) => record.checkInAt).sort()[0]
      : "",
    todayMinutes: Number(minutesByDate.get(todayKey) || 0),
    totalMinutes: Array.from(minutesByDate.values())
      .reduce((sum, minutes) => sum + minutes, 0),
    todaySessionCount: new Set(todayRecords.map((record) =>
      record.sessionId || record.checkInAt,
    )).size,
    canClockIn: availableSlots.length > 0,
    checkInLocationRequired: availableSlots.some(({ rule }) =>
      Number.isFinite(rule.latitude) && Number.isFinite(rule.longitude),
    ),
    availableRuleNames: Array.from(new Set(availableSlots.map(({ rule, slot }) =>
      `${rule.name}·${slot.name}`,
    ))),
  };
}

function createLegacyAttendanceLeaderboard(state) {
  const users = state.users.filter((user) => user.status === "active");
  const todayKey = chinaDateKey();
  const minutesIndex = attendanceMinutesIndex(state, {
    userIds: users.map((user) => user.id),
  });
  return users.map((user) => {
    const minutesByDate = minutesIndex.get(user.id) || new Map();
    return {
      userId: user.id,
      todayMinutes: Number(minutesByDate.get(todayKey) || 0),
      totalMinutes: Array.from(minutesByDate.values())
        .reduce((sum, minutes) => sum + minutes, 0),
    };
  });
}

function requireDateKey(value, label) {
  const dateKey = String(value || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
    throw new DomainError("VALIDATION_ERROR", `${label}格式无效`);
  }
  const parsed = new Date(`${dateKey}T00:00:00+08:00`);
  if (!Number.isFinite(parsed.getTime()) || chinaDateKey(parsed) !== dateKey) {
    throw new DomainError("VALIDATION_ERROR", `${label}不存在`);
  }
  return dateKey;
}

function dateKeysBetween(startDate, endDate, maximumDays) {
  const startAt = new Date(`${startDate}T00:00:00+08:00`).getTime();
  const endAt = new Date(`${endDate}T00:00:00+08:00`).getTime();
  if (startAt > endAt) {
    throw new DomainError("VALIDATION_ERROR", "开始日期不能晚于结束日期");
  }
  const count = Math.floor((endAt - startAt) / 86400000) + 1;
  if (count > maximumDays) {
    throw new DomainError("VALIDATION_ERROR", `单次最多查询${maximumDays}天`);
  }
  return Array.from({ length: count }, (_, index) =>
    chinaDateKey(startAt + index * 86400000));
}

function defaultAttendanceRange(state, period, anchorDate) {
  const anchor = requireDateKey(anchorDate || chinaDateKey(), "统计日期");
  const anchorAt = new Date(`${anchor}T12:00:00+08:00`);
  if (period === "week") {
    const weekday = (anchorAt.getUTCDay() + 6) % 7;
    const startAt = anchorAt.getTime() - weekday * 86400000;
    return {
      startDate: chinaDateKey(startAt),
      endDate: chinaDateKey(startAt + 6 * 86400000),
    };
  }
  if (period === "month") {
    const parts = anchor.split("-").map(Number);
    const startDate = `${parts[0]}-${String(parts[1]).padStart(2, "0")}-01`;
    const endAt = new Date(Date.UTC(parts[0], parts[1], 0, 4, 0, 0));
    return { startDate, endDate: chinaDateKey(endAt) };
  }
  const storedDates = state.attendanceRecords.map((record) => record.date)
    .concat(state.attendanceAdjustments.map((item) => item.date))
    .filter((item) => /^\d{4}-\d{2}-\d{2}$/.test(String(item || "")))
    .sort();
  return {
    startDate: storedDates[0] || anchor,
    endDate: anchor,
  };
}

function getAttendanceReport(state, openid, payload) {
  const next = ensureState(state);
  const actor = requireUser(next, openid);
  const data = payload || {};
  const period = ["week", "month", "total", "custom"].includes(data.period)
    ? data.period
    : "week";
  const defaults = defaultAttendanceRange(next, period, data.anchorDate);
  const startDate = requireDateKey(data.startDate || defaults.startDate, "开始日期");
  const endDate = requireDateKey(data.endDate || defaults.endDate, "结束日期");
  const dateKeys = dateKeysBetween(startDate, endDate, period === "total" ? 3660 : 400);
  const requestedGroupId = String(data.groupId || "");
  let users = next.users.filter((user) => user.status === "active");
  if (requestedGroupId) {
    const group = findGroup(next, requestedGroupId);
    if (!group) throw new DomainError("NOT_FOUND", "小组不存在");
    const actorGroup = findGroupForUser(next, actor.id);
    if (!isAdminRole(actor.role) && (!actorGroup || actorGroup.id !== group.id)) {
      throw new DomainError("FORBIDDEN", "只能查看自己所在小组的打卡排行");
    }
    const memberIds = new Set(group.memberIds);
    users = users.filter((user) => memberIds.has(user.id));
  }
  const requestedUserId = String(data.userId || "");
  if (requestedUserId) {
    if (!isAdminRole(actor.role) && requestedUserId !== actor.id) {
      throw new DomainError("FORBIDDEN", "只能查看自己的打卡日历");
    }
    users = users.filter((user) => user.id === requestedUserId);
  }
  const includeDaily = data.includeDaily === true || Boolean(requestedUserId);
  const dailyCellCount = includeDaily ? users.length * dateKeys.length : 0;
  if (dailyCellCount > MAX_ATTENDANCE_DAILY_CELLS) {
    throw new DomainError(
      "EXPORT_TOO_LARGE",
      "本次每日明细超过 5 万格，请缩短日期范围或选择单个小组后重试",
    );
  }
  const minutesIndex = attendanceMinutesIndex(next, {
    userIds: users.map((user) => user.id),
    dateKeys,
  });
  const unresolvedAnomalies = new Map();
  const pointTotals = pointTotalsByUserId(next);
  next.attendanceAnomalies.forEach((item) => {
    if (item.date < startDate || item.date > endDate || item.resolvedAt) return;
    unresolvedAnomalies.set(
      item.userId,
      Number(unresolvedAnomalies.get(item.userId) || 0) + 1,
    );
  });
  const rows = users.map((user) => {
    const minutesByDate = minutesIndex.get(user.id) || new Map();
    const totalMinutes = Array.from(minutesByDate.values())
      .reduce((sum, minutes) => sum + minutes, 0);
    const daily = includeDaily
      ? dateKeys.map((date) => ({
        date,
        minutes: Number(minutesByDate.get(date) || 0),
      }))
      : undefined;
    return {
      user: publicUser(next, user, { points: pointTotals.get(user.id) || 0 }),
      totalMinutes,
      activeDays: Array.from(minutesByDate.values())
        .filter((minutes) => minutes > 0).length,
      anomalyCount: Number(unresolvedAnomalies.get(user.id) || 0),
      daily,
    };
  }).sort((a, b) => b.totalMinutes - a.totalMinutes ||
    a.user.nickname.localeCompare(b.user.nickname, "zh-CN"));
  return {
    period,
    startDate,
    endDate,
    groupId: requestedGroupId,
    generatedAt: now(),
    rows,
  };
}

function getAttendanceHistory(state, openid, payload) {
  const next = ensureState(state);
  const actor = requireUser(next, openid);
  const targetUserId = String(payload && payload.userId || actor.id);
  if (!isAdminRole(actor.role) && targetUserId !== actor.id) {
    throw new DomainError("FORBIDDEN", "只能查看自己的打卡记录");
  }
  const target = findUser(next, targetUserId);
  if (!target) throw new DomainError("NOT_FOUND", "成员不存在");
  const startDate = requireDateKey(payload.startDate || chinaDateKey(), "开始日期");
  const endDate = requireDateKey(payload.endDate || startDate, "结束日期");
  dateKeysBetween(startDate, endDate, 400);
  const records = next.attendanceRecords.filter((record) =>
    record.userId === targetUserId && record.date >= startDate && record.date <= endDate,
  ).sort((a, b) => String(b.checkInAt).localeCompare(String(a.checkInAt)));
  const adjustments = next.attendanceAdjustments.filter((item) =>
    item.userId === targetUserId && item.date >= startDate && item.date <= endDate,
  ).map((item) => {
    const creator = findUser(next, item.createdBy);
    return {
      id: item.id,
      date: item.date,
      minutes: Number(item.minutes || 0),
      reason: String(item.reason || ""),
      createdAt: String(item.createdAt || ""),
      creatorName: creator ? creator.nickname : "管理员",
    };
  });
  const anomalies = next.attendanceAnomalies.filter((item) =>
    item.userId === targetUserId && item.date >= startDate && item.date <= endDate,
  ).map((item) => {
    const resolver = findUser(next, item.resolvedBy);
    return {
      id: item.id,
      type: String(item.type || "missing_clock_out"),
      date: item.date,
      checkInAt: String(item.checkInAt || ""),
      ruleName: String(item.ruleName || ""),
      slotName: String(item.slotName || ""),
      detectedAt: String(item.detectedAt || ""),
      resolvedAt: String(item.resolvedAt || ""),
      resolutionAction: String(item.resolutionAction || (item.resolvedAt ? "note" : "")),
      checkOutAt: String(item.recoveredCheckOutAt || ""),
      resolution: String(item.resolution || ""),
      resolverName: resolver ? resolver.nickname : "",
    };
  });
  return {
    user: publicUser(next, target),
    startDate,
    endDate,
    totalMinutes: Array.from(attendanceDailyMinutesMap(next, targetUserId,
      dateKeysBetween(startDate, endDate, 400)).values()).reduce((sum, minutes) => sum + minutes, 0),
    records: records.map((record) => ({
      id: record.id,
      date: record.date,
      ruleName: String(record.ruleName || ""),
      slotName: String(record.slotName || ""),
      status: String(record.status || ""),
      checkInAt: String(record.checkInAt || ""),
      checkOutAt: String(record.checkOutAt || ""),
    })),
    adjustments,
    anomalies,
  };
}

function adjustAttendance(state, openid, payload) {
  const actor = requireAdmin(state, openid);
  const target = findUser(state, String(payload.userId || ""));
  if (!target) throw new DomainError("NOT_FOUND", "成员不存在");
  const date = requireDateKey(payload.date, "调整日期");
  const minutes = Number(payload.minutes || 0);
  if (!Number.isInteger(minutes) || minutes === 0 || Math.abs(minutes) > 1440) {
    throw new DomainError("VALIDATION_ERROR", "调整分钟数需为 -1440 到 1440 之间的非零整数");
  }
  const reason = requireText(payload.reason, "调整原因", 500);
  const entry = {
    id: createId("attendance-adjustment"),
    userId: target.id,
    date,
    minutes,
    reason,
    createdBy: actor.id,
    createdAt: now(),
  };
  state.attendanceAdjustments.push(entry);
  pushAudit(
    state,
    actor,
    "adjust_attendance",
    "user",
    target.id,
    `${date} ${minutes > 0 ? "+" : ""}${minutes}分钟：${reason}`,
  );
  return { adjustmentId: entry.id, userId: target.id, date };
}

function attendanceAnomalySessionKey(anomaly) {
  return [anomaly.userId, anomaly.date, anomaly.sessionId || anomaly.id].join(":");
}

function getAttendanceAnomalies(state, openid, payload) {
  const next = ensureState(state);
  requireAdmin(next, openid);
  const data = payload || {};
  const status = data.status || "pending";
  if (!["pending", "resolved"].includes(status)) {
    throw new DomainError("VALIDATION_ERROR", "异常状态无效");
  }
  const requestedDate = data.date ? requireDateKey(data.date, "筛选日期") : "";
  const limit = Number.isInteger(data.limit) ? Math.min(100, Math.max(1, data.limit)) : 50;
  const offset = Number.isInteger(data.offset) ? Math.max(0, data.offset) : 0;
  const groups = new Map();
  next.attendanceAnomalies.forEach((anomaly) => {
    if (Boolean(anomaly.resolvedAt) !== (status === "resolved") ||
        (data.userId && anomaly.userId !== data.userId) ||
        (requestedDate && anomaly.date !== requestedDate)) return;
    const sessionKey = attendanceAnomalySessionKey(anomaly);
    const key = status === "resolved"
      ? `${sessionKey}:${anomaly.resolutionAction || "note"}:${anomaly.resolvedAt}`
      : sessionKey;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(anomaly);
  });
  const entries = Array.from(groups.values()).map((anomalies) => {
    const first = anomalies[0];
    const user = findUser(next, first.userId);
    const resolver = findUser(next, first.resolvedBy);
    return {
      id: first.id, anomalyIds: anomalies.map((item) => item.id), userId: first.userId,
      nickname: user ? user.nickname : "已离开成员", date: first.date,
      checkInAt: first.checkInAt || "",
      scheduledEndAt: Math.max(...anomalies.map((item) => Number(item.scheduledEndAt || 0))),
      hasOriginalWindow: anomalies.every((item) => Number(item.scheduledStartAt) > 0),
      ruleNames: Array.from(new Set(anomalies.map((item) =>
        `${item.ruleName || "打卡规则"}${item.slotName ? ` · ${item.slotName}` : ""}`))),
      detectedAt: first.detectedAt || "", resolvedAt: first.resolvedAt || "",
      resolutionAction: first.resolutionAction || (first.resolvedAt ? "note" : ""),
      resolution: first.resolution || "", resolverName: resolver ? resolver.nickname : "",
      recoveredCheckOutAt: first.recoveredCheckOutAt || "", creditedMinutes: Number(first.creditedMinutes || 0),
    };
  }).sort((a, b) => String(b.date).localeCompare(String(a.date)) ||
    String(b.checkInAt).localeCompare(String(a.checkInAt)) || a.id.localeCompare(b.id));
  return { total: entries.length, offset, limit, entries: entries.slice(offset, offset + limit) };
}

function resolveAttendanceAnomaly(state, openid, payload) {
  const actor = requireAdmin(state, openid);
  const anomaly = state.attendanceAnomalies.find(
    (item) => item.id === String(payload.anomalyId || ""),
  );
  if (!anomaly) throw new DomainError("NOT_FOUND", "打卡异常不存在");
  if (anomaly.resolvedAt) {
    throw new DomainError("ALREADY_RESOLVED", "这条打卡异常已经处理");
  }
  const resolution = requireText(payload.resolution, "处理说明", 500);
  // 未传 decision 的旧客户端仍可仅记核对说明；新界面提供补记与作废。
  const decision = String(payload.decision || "note");
  if (!["count", "cancel", "note"].includes(decision)) {
    throw new DomainError("VALIDATION_ERROR", "请选择补记时长或作废");
  }
  const sessionKey = attendanceAnomalySessionKey(anomaly);
  const related = state.attendanceAnomalies.filter((item) =>
    !item.resolvedAt && attendanceAnomalySessionKey(item) === sessionKey);
  const beforeMinutes = attendanceMinutes(state, anomaly.userId, anomaly.date);
  const resolvedAt = now();
  let records = [];
  if (decision === "count") {
    const checkInAt = new Date(payload.checkInAt || anomaly.checkInAt).getTime();
    const checkOutAt = new Date(payload.checkOutAt || "").getTime();
    const date = requireDateKey(anomaly.date, "异常日期");
    const dayStart = timeAt(date, "00:00");
    if (!Number.isFinite(checkInAt) || !Number.isFinite(checkOutAt) ||
        checkInAt < dayStart || checkOutAt > dayStart + 86400000 ||
        checkOutAt <= checkInAt || checkOutAt > Date.now()) {
      throw new DomainError("VALIDATION_ERROR", "请填写异常当天有效的开始和签退时间，不能晚于当前时间");
    }
    records = related.map((item) => {
      if (state.attendanceRecords.some((record) => record.sourceAnomalyId === item.id)) {
        throw new DomainError("INVALID_STATE", "该异常已有补记记录，请刷新后核对");
      }
      const recordedStart = new Date(item.checkInAt || checkInAt).getTime();
      const start = Math.max(checkInAt, recordedStart, Number(item.scheduledStartAt || 0));
      const end = Math.min(checkOutAt, Number(item.scheduledEndAt || checkOutAt));
      if (!Number.isFinite(start) || !Number.isFinite(end)) {
        throw new DomainError("VALIDATION_ERROR", "原记录时间无效，请先核对历史数据");
      }
      if (end <= start) return null;
      return {
        id: createId("attendance-recovered"), userId: item.userId, date,
        sessionId: item.sessionId || `recovered-${item.id}`,
        ruleId: item.ruleId || "", ruleName: item.ruleName || "历史核验",
        slotId: item.slotId || "", slotName: item.slotName || "",
        status: "completed", checkInAt: new Date(start).toISOString(),
        checkOutAt: new Date(end).toISOString(), scheduledStartAt: start, scheduledEndAt: end,
        sourceAnomalyId: item.id, recoveredBy: actor.id, createdAt: resolvedAt, updatedAt: resolvedAt,
      };
    }).filter(Boolean);
    if (!records.length) {
      throw new DomainError("VALIDATION_ERROR", "核验时间与原打卡时段没有有效重叠，请调整时间或作废");
    }
  }
  state.attendanceRecords.push(...records);
  const creditedMinutes = attendanceMinutes(state, anomaly.userId, anomaly.date) - beforeMinutes;
  related.forEach((item) => {
    item.resolvedAt = resolvedAt; item.resolvedBy = actor.id;
    item.resolution = resolution; item.resolutionAction = decision; item.creditedMinutes = creditedMinutes;
    if (decision === "count") item.recoveredCheckOutAt = new Date(payload.checkOutAt).toISOString();
  });
  const target = findUser(state, anomaly.userId);
  pushAudit(
    state,
    actor,
    "resolve_attendance_anomaly",
    "attendance_anomaly",
    anomaly.id,
    `${target ? target.nickname : "已离开成员"} ${anomaly.date}：${decision === "count" ? `补记${creditedMinutes}分钟` : decision === "cancel" ? "作废" : "核对"}；${resolution}`,
  );
  return {
    anomalyId: anomaly.id,
    resolvedAt: anomaly.resolvedAt,
    resolution,
    resolvedCount: related.length,
    creditedMinutes,
  };
}

function getAttendanceExportData(state, openid, payload) {
  const next = ensureState(state);
  const actor = requireAdmin(next, openid);
  const report = getAttendanceReport(next, openid, Object.assign({}, payload, {
    includeDaily: true,
  }));
  const includedUserIds = new Set(report.rows.map((row) => row.user.id));
  const sessionRecords = next.attendanceRecords.filter((record) =>
    includedUserIds.has(record.userId) &&
    record.date >= report.startDate && record.date <= report.endDate,
  );
  const adjustmentRecords = next.attendanceAdjustments.filter((item) =>
    includedUserIds.has(item.userId) &&
    item.date >= report.startDate && item.date <= report.endDate,
  );
  const anomalyRecords = next.attendanceAnomalies.filter((item) =>
    includedUserIds.has(item.userId) &&
    item.date >= report.startDate && item.date <= report.endDate,
  );
  if (
    sessionRecords.length + adjustmentRecords.length + anomalyRecords.length >
    MAX_ATTENDANCE_EXPORT_DETAIL_ROWS
  ) {
    throw new DomainError(
      "EXPORT_TOO_LARGE",
      "本次导出会话超过 5 万行，请缩短日期范围或选择单个小组后重试",
    );
  }
  const sessions = sessionRecords.map((record) => {
    const user = findUser(next, record.userId);
    const interval = recordInterval(record, now());
    return {
      id: record.id,
      userId: record.userId,
      nickname: user ? user.nickname : "已离开成员",
      date: record.date,
      ruleName: String(record.ruleName || ""),
      slotName: String(record.slotName || ""),
      checkInAt: String(record.checkInAt || ""),
      checkOutAt: String(record.checkOutAt || ""),
      minutes: interval ? Math.floor((interval.end - interval.start) / 60000) : 0,
      status: record.status,
    };
  });
  const adjustments = adjustmentRecords.map((item) => {
    const user = findUser(next, item.userId);
    const creator = findUser(next, item.createdBy);
    return Object.assign({}, clone(item), {
      nickname: user ? user.nickname : "已离开成员",
      creatorName: creator ? creator.nickname : "管理员",
    });
  });
  const anomalies = anomalyRecords.map((item) => {
    const user = findUser(next, item.userId);
    return Object.assign({}, clone(item), {
      nickname: user ? user.nickname : "已离开成员",
    });
  });
  return {
    generatedBy: publicUser(next, actor),
    report,
    sessions,
    adjustments,
    anomalies,
  };
}

function getAuditLogs(state, openid, payload) {
  const next = ensureState(state);
  requireAdmin(next, openid);
  const data = payload || {};
  const requestedLimit = Number(data.limit);
  const requestedOffset = Number(data.offset);
  const limit = Number.isInteger(requestedLimit)
    ? Math.min(100, Math.max(1, requestedLimit))
    : 50;
  const offset = Number.isInteger(requestedOffset)
    ? Math.min(5000, Math.max(0, requestedOffset))
    : 0;
  const actorUserId = String(data.actorUserId || "");
  const action = String(data.action || "");
  const targetType = String(data.targetType || "");
  const filtered = next.auditLogs.filter((entry) =>
    (!actorUserId || entry.actorUserId === actorUserId) &&
    (!action || entry.action === action) &&
    (!targetType || entry.targetType === targetType),
  ).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return {
    total: filtered.length,
    offset,
    limit,
    logs: clone(filtered.slice(offset, offset + limit).map((entry) => {
      const actor = findUser(next, entry.actorUserId);
      return Object.assign({}, entry, {
        actorName: actor ? actor.nickname : entry.actorUserId ? "已离开成员" : "系统",
      });
    })),
  };
}

function getPointLedger(state, openid, payload) {
  const next = ensureState(state);
  const actor = requireUser(next, openid);
  const targetUserId = String(payload && payload.userId || actor.id);
  if (!isAdminRole(actor.role) && targetUserId !== actor.id) {
    throw new DomainError("FORBIDDEN", "只能查看自己的积分明细");
  }
  const target = findUser(next, targetUserId);
  if (!target) throw new DomainError("NOT_FOUND", "成员不存在");
  const requestedLimit = Number(payload && payload.limit);
  const requestedOffset = Number(payload && payload.offset);
  const limit = Number.isInteger(requestedLimit)
    ? Math.min(500, Math.max(1, requestedLimit))
    : 200;
  const offset = Number.isInteger(requestedOffset)
    ? Math.min(10000, Math.max(0, requestedOffset))
    : 0;
  const entries = next.pointLedger
    .filter((entry) => entry.userId === targetUserId)
    .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
  return {
    user: publicUser(next, target),
    total: entries.length,
    offset,
    limit,
    entries: clone(entries.slice(offset, offset + limit)),
  };
}

function getSystemHealth(state, openid) {
  const next = ensureState(state);
  requireAdmin(next, openid);
  const serialized = JSON.stringify(next);
  const documentBytes = typeof Buffer !== "undefined"
    ? Buffer.byteLength(serialized, "utf8")
    : serialized.length * 2;
  const documentLimitBytes = 16 * 1024 * 1024;
  const usagePercent = Math.round(documentBytes / documentLimitBytes * 10000) / 100;
  const timerVerifiedAt = String(
    next.settings.attendanceCleanupTimerVerifiedAt || "",
  );
  const timerVerifiedTime = new Date(timerVerifiedAt).getTime();
  const timerAgeMinutes = Number.isFinite(timerVerifiedTime)
    ? Math.max(0, Math.floor((Date.now() - timerVerifiedTime) / 60000))
    : null;
  const timerReady = timerAgeMinutes !== null && timerAgeMinutes <= 10;
  const activeAttendanceCount = next.attendanceRecords.filter(
    (record) => record.status === "active",
  ).length;
  const unresolvedAnomalyCount = next.attendanceAnomalies.filter(
    (item) => !item.resolvedAt,
  ).length;
  const status = usagePercent >= 75 || !timerReady
    ? "critical"
    : usagePercent >= 50 || unresolvedAnomalyCount > 0
      ? "warning"
      : "healthy";
  const recommendations = [];
  if (!timerReady) {
    recommendations.push("定时清理触发器超过 10 分钟未验证，请检查云函数触发器部署状态。");
  }
  if (usagePercent >= 50) {
    recommendations.push("主工作区文档已超过容量预警线，请优先拆分打卡明细与审计历史集合。");
  }
  if (unresolvedAnomalyCount) {
    recommendations.push(`仍有 ${unresolvedAnomalyCount} 条未签退异常待管理员核对。`);
  }
  if (!next.settings.superAdminOpenid) {
    recommendations.push("最高管理员尚未绑定，正式开放前必须完成固定 OpenID 绑定。");
  }
  if (!recommendations.length) {
    recommendations.push("核心定时任务、数据容量与管理员绑定当前均处于正常范围。");
  }
  return {
    status,
    schemaVersion: next.schemaVersion,
    stateVersion: next.version,
    updatedAt: next.updatedAt,
    documentBytes,
    documentLimitBytes,
    usagePercent,
    timerReady,
    timerVerifiedAt,
    timerAgeMinutes,
    superAdminBound: Boolean(next.settings.superAdminOpenid),
    counts: {
      users: next.users.length,
      activeUsers: next.users.filter((user) => user.status === "active").length,
      pendingUsers: next.users.filter((user) => user.status === "pending").length,
      groups: next.groups.length,
      competitions: next.competitions.length,
      projects: next.projects.length,
      tasks: next.tasks.length,
      notices: next.notices.length,
      attendanceRecords: next.attendanceRecords.length,
      activeAttendanceRecords: activeAttendanceCount,
      attendanceAdjustments: next.attendanceAdjustments.length,
      unresolvedAttendanceAnomalies: unresolvedAnomalyCount,
      auditLogs: next.auditLogs.length,
      mutationReceipts: next.mutationReceipts.length,
      exportJobs: next.exportJobs.length,
    },
    recommendations,
  };
}

function recordAttendanceExport(state, openid, payload) {
  const actor = requireAdmin(state, openid);
  const fileId = requireText(payload.fileId, "导出文件", 512);
  if (!fileId.startsWith("cloud://") || !fileId.includes("/lab-exports/")) {
    throw new DomainError("VALIDATION_ERROR", "导出文件来源无效");
  }
  const job = {
    id: createId("attendance-export"),
    fileId,
    fileName: requireText(payload.fileName, "导出文件名", 160),
    startDate: requireDateKey(payload.startDate, "开始日期"),
    endDate: requireDateKey(payload.endDate, "结束日期"),
    groupId: String(payload.groupId || ""),
    memberCount: Math.max(0, Number(payload.memberCount || 0)),
    createdBy: actor.id,
    createdAt: now(),
  };
  state.exportJobs.push(job);
  const expiredJobs = state.exportJobs.length > 100
    ? state.exportJobs.slice(0, state.exportJobs.length - 100)
    : [];
  state.exportJobs = state.exportJobs.slice(-100);
  pushAudit(
    state,
    actor,
    "export_attendance_excel",
    "attendance_export",
    job.id,
    `${job.startDate} 至 ${job.endDate}，${job.memberCount}名成员`,
  );
  return {
    exportJobId: job.id,
    fileIdsToDelete: uniqueCloudFileIds(expiredJobs.map((item) => item.fileId)),
  };
}

function canManageAttendanceRule(state, user, rule) {
  if (isAdminRole(user.role)) return true;
  return Boolean(
    rule && rule.scope === "group" &&
    isGroupLeader(state, user.id, rule.groupId),
  );
}

function publicAttendanceRule(state, rule) {
  const group = rule.groupId ? findGroup(state, rule.groupId) : null;
  const timeSlots = (Array.isArray(rule.timeSlots) ? rule.timeSlots : []).map(
    (slot) => ({
      id: slot.id,
      name: slot.name,
      startTime: slot.startTime,
      endTime: slot.endTime,
      flexMinutes: Number(slot.flexMinutes || 0),
    }),
  );
  return {
    id: rule.id,
    name: rule.name,
    scope: rule.scope,
    groupId: rule.groupId || "",
    groupName: group ? group.name : "全体成员",
    latitude: Number.isFinite(rule.latitude) ? rule.latitude : null,
    longitude: Number.isFinite(rule.longitude) ? rule.longitude : null,
    radiusMeters: Number(rule.radiusMeters || 0),
    startTime: rule.startTime,
    endTime: rule.endTime,
    flexMinutes: Number(rule.flexMinutes || 0),
    weekdays: clone(rule.weekdays || [0, 1, 2, 3, 4, 5, 6]),
    timeSlots,
    enabled: rule.enabled !== false,
    updatedAt: rule.updatedAt || rule.createdAt || "",
  };
}

function canManageNotice(state, user, notice) {
  if (isAdminRole(user.role)) return true;
  return Boolean(
    notice && notice.scope === "group" && notice.groupId &&
    isGroupLeader(state, user.id, notice.groupId),
  );
}

function noticeRecipientIds(state, actor, scope, groupId, targetUserIds) {
  const activeUsers = state.users.filter((user) => user.status === "active");
  if (scope === "global") {
    if (!isAdminRole(actor.role)) {
      throw new DomainError("FORBIDDEN", "仅管理员可发布全体通知");
    }
    return activeUsers.map((user) => user.id);
  }
  if (scope === "group") {
    const group = findGroup(state, groupId);
    if (!group) throw new DomainError("NOT_FOUND", "通知小组不存在");
    if (!isAdminRole(actor.role) && group.leaderId !== actor.id) {
      throw new DomainError("FORBIDDEN", "仅管理员或本组组长可发布小组通知");
    }
    const activeIds = new Set(activeUsers.map((user) => user.id));
    return group.memberIds.filter((userId) => activeIds.has(userId));
  }
  if (!isAdminRole(actor.role)) {
    throw new DomainError("FORBIDDEN", "仅管理员可定向发布通知");
  }
  const requested = Array.from(new Set(
    Array.isArray(targetUserIds) ? targetUserIds.map(String).filter(Boolean) : [],
  ));
  if (!requested.length) {
    throw new DomainError("VALIDATION_ERROR", "请选择至少一名接收成员");
  }
  const activeIds = new Set(activeUsers.map((user) => user.id));
  const recipients = requested.filter((userId) => activeIds.has(userId));
  if (recipients.length !== requested.length) {
    throw new DomainError("VALIDATION_ERROR", "接收成员不存在或当前不可用");
  }
  return recipients;
}

function normalizeNoticeAttachments(attachments) {
  const list = Array.isArray(attachments) ? attachments : [];
  if (list.length) {
    throw new DomainError("UNSUPPORTED_FEATURE", "当前版本暂不支持通知附件");
  }
  return [];
}

function syncNoticeReceipts(state, notice, resetUnread) {
  const recipients = new Set(notice.recipientIds || []);
  state.noticeReceipts = state.noticeReceipts.filter(
    (receipt) => receipt.noticeId !== notice.id || recipients.has(receipt.userId),
  );
  recipients.forEach((userId) => {
    const existing = state.noticeReceipts.find(
      (receipt) => receipt.noticeId === notice.id && receipt.userId === userId,
    );
    if (existing && resetUnread) {
      existing.deliveredAt = now();
      existing.readAt = "";
    } else if (!existing) {
      state.noticeReceipts.push({
        id: createId("notice-receipt"),
        noticeId: notice.id,
        userId,
        deliveredAt: now(),
        readAt: "",
        createdAt: now(),
      });
    }
  });
}

function saveNotice(state, openid, payload) {
  const actor = requireUser(state, openid);
  const noticeId = String(payload.id || "");
  let notice = noticeId
    ? state.notices.find((item) => item.id === noticeId)
    : null;
  if (noticeId && !notice) throw new DomainError("NOT_FOUND", "通知不存在");
  if (notice && !canManageNotice(state, actor, notice)) {
    throw new DomainError("FORBIDDEN", "无权编辑该通知");
  }
  if (notice && notice.status === "revoked") {
    throw new DomainError("INVALID_STATE", "已撤回通知不能再次编辑");
  }
  const scope = String(payload.scope || (notice && notice.scope) || "global");
  if (!NOTICE_SCOPES.includes(scope)) {
    throw new DomainError("VALIDATION_ERROR", "通知范围无效");
  }
  const groupId = scope === "group" ? String(payload.groupId || "") : "";
  const targetUserIds = scope === "users"
    ? Array.from(new Set((payload.targetUserIds || []).map(String).filter(Boolean)))
    : [];
  const status = payload.publish === false || payload.status === "draft"
    ? "draft"
    : "published";
  if (notice && notice.status === "published" && status === "draft") {
    throw new DomainError(
      "INVALID_STATE",
      "已发布通知不能改回草稿；如需下线请使用撤回",
    );
  }
  // 发布时间由服务端决定。当前版本未实现延时调度，不能信任客户端传入
  // 的未来时间，否则站内通知尚不可见时订阅消息却会被立即发送。
  const publishAt = String(
    notice && notice.status === "published" && status === "published"
      ? notice.publishAt
      : now()
  );
  if (!Number.isFinite(new Date(publishAt).getTime())) {
    throw new DomainError("VALIDATION_ERROR", "通知发布时间无效");
  }
  const expireAt = String(payload.expireAt || "");
  if (expireAt && (
    !Number.isFinite(new Date(expireAt).getTime()) ||
    new Date(expireAt).getTime() <= new Date(publishAt).getTime()
  )) {
    throw new DomainError("VALIDATION_ERROR", "通知失效时间必须晚于发布时间");
  }
  const recipientIds = noticeRecipientIds(
    state,
    actor,
    scope,
    groupId,
    targetUserIds,
  );
  const values = {
    title: requireText(payload.title, "通知标题", 80),
    content: requireText(payload.content, "通知内容", 5000),
    scope,
    groupId,
    targetUserIds,
    recipientIds,
    priority: NOTICE_PRIORITIES.includes(payload.priority)
      ? payload.priority
      : "normal",
    status,
    attachments: normalizeNoticeAttachments(payload.attachments),
    publishAt,
    expireAt,
    updatedAt: now(),
  };
  if (!notice) {
    notice = Object.assign({
      id: createId("notice"),
      createdBy: actor.id,
      createdAt: now(),
      revokedAt: "",
      revokedBy: "",
    }, values);
    state.notices.push(notice);
  } else {
    Object.assign(notice, values);
  }
  if (notice.status === "published") {
    // 已发布通知被编辑或草稿被重新发布时重新置为未读，确保成员看见更新。
    syncNoticeReceipts(state, notice, Boolean(noticeId));
  }
  pushAudit(
    state,
    actor,
    noticeId ? "update_notice" : "create_notice",
    "notice",
    notice.id,
    `${notice.status === "published" ? "发布" : "保存草稿"}：${notice.title}（${recipientIds.length}人）`,
  );
  const scopeName = scope === "group"
    ? (findGroup(state, groupId) || {}).name || "小组成员"
    : scope === "users" ? "指定成员" : "全体成员";
  const notifications = notice.status === "published"
    ? recipientIds.map((userId) => findUser(state, userId))
      .filter((user) => user && user.id !== actor.id && user.openid && user.status === "active")
      .map((user) => ({
        kind: "notice",
        openid: user.openid,
        noticeId: notice.id,
        noticeTitle: notice.title,
        publisherName: actor.nickname,
        scopeName,
        publishedAt: notice.updatedAt || notice.publishAt,
      }))
    : [];
  return {
    noticeId: notice.id,
    recipientCount: recipientIds.length,
    notifications,
  };
}

function revokeNotice(state, openid, payload) {
  const actor = requireUser(state, openid);
  const notice = state.notices.find((item) => item.id === String(payload.noticeId || ""));
  if (!notice) throw new DomainError("NOT_FOUND", "通知不存在");
  if (!canManageNotice(state, actor, notice)) {
    throw new DomainError("FORBIDDEN", "无权撤回该通知");
  }
  if (notice.status === "revoked") return { noticeId: notice.id };
  notice.status = "revoked";
  notice.revokedAt = now();
  notice.revokedBy = actor.id;
  notice.updatedAt = now();
  pushAudit(state, actor, "revoke_notice", "notice", notice.id, notice.title);
  return { noticeId: notice.id };
}

function markNoticeRead(state, openid, payload) {
  const actor = requireUser(state, openid);
  const notice = state.notices.find((item) => item.id === String(payload.noticeId || ""));
  if (!notice || notice.status !== "published" ||
    !notice.recipientIds.includes(actor.id)) {
    throw new DomainError("NOT_FOUND", "通知不存在或不可访问");
  }
  let receipt = state.noticeReceipts.find(
    (item) => item.noticeId === notice.id && item.userId === actor.id,
  );
  if (!receipt) {
    receipt = {
      id: createId("notice-receipt"),
      noticeId: notice.id,
      userId: actor.id,
      deliveredAt: notice.publishAt || notice.createdAt || now(),
      readAt: "",
    };
    state.noticeReceipts.push(receipt);
  }
  if (!receipt.readAt) receipt.readAt = now();
  return { noticeId: notice.id, readAt: receipt.readAt };
}

function publicNotice(state, notice, user) {
  const receipt = state.noticeReceipts.find(
    (item) => item.noticeId === notice.id && item.userId === user.id,
  );
  const creator = findUser(state, notice.createdBy);
  const manageable = canManageNotice(state, user, notice);
  const receipts = manageable
    ? state.noticeReceipts.filter((item) => item.noticeId === notice.id)
    : [];
  const result = Object.assign(clone(notice), {
    creatorName: creator ? creator.nickname : "已离开成员",
    readAt: receipt ? receipt.readAt : "",
    manageable,
    recipientCount: manageable ? notice.recipientIds.length : undefined,
    readCount: manageable ? receipts.filter((item) => item.readAt).length : undefined,
  });
  if (!manageable) {
    delete result.recipientIds;
    delete result.targetUserIds;
    delete result.createdBy;
    delete result.revokedBy;
  }
  return result;
}

function visibleNotices(state, user) {
  const currentTime = Date.now();
  return state.notices.filter((notice) => {
    if (canManageNotice(state, user, notice)) return true;
    if (notice.status !== "published" || !notice.recipientIds.includes(user.id)) return false;
    const publishAt = new Date(notice.publishAt).getTime();
    const expireAt = notice.expireAt ? new Date(notice.expireAt).getTime() : 0;
    return publishAt <= currentTime && (!expireAt || currentTime < expireAt);
  }).map((notice) => publicNotice(state, notice, user));
}

function createPublicSnapshot(state) {
  return {
    schemaVersion: state.schemaVersion,
    version: state.version,
    currentUserId: "",
    users: [],
    competitions: state.competitions
      .filter((item) => item.status === "published")
      .map(publicCompetition),
    projects: [],
    teamInvitations: [],
    participations: [],
    groups: [],
    groupApplications: [],
    tasks: state.tasks.filter((task) =>
      task.status === "published" && (task.scope || "global") === "global",
    ).map((task) => publicTask(task, { guest: true })),
    taskCompletions: [],
    pointLedger: [],
    attendance: {
      currentUser: null,
      leaderboard: [],
    },
    attendanceRules: [],
    notices: [],
    unreadNoticeCount: 0,
    syncedAt: now(),
  };
}

function createSnapshot(state, openid) {
  const user = requireBoundUser(state, openid);
  const pointTotals = pointTotalsByUserId(state);
  if (user.status !== "active") {
    const publicSnapshot = createPublicSnapshot(state);
    return Object.assign(publicSnapshot, {
      currentUserId: user.id,
      users: [publicUser(state, user, { points: pointTotals.get(user.id) || 0 })],
      membership: {
        status: user.status,
        reason: String(user.statusReason || ""),
        updatedAt: String(user.statusUpdatedAt || ""),
      },
    });
  }
  const admin = isAdminRole(user.role);
  const visibleProjects = admin
    ? state.projects
    : state.projects.filter((project) => project.memberIds.includes(user.id));

  const visibleTasks = state.tasks.filter((task) =>
    admin || canAccessTask(state, user, task) || canManageTask(state, user, task),
  );
  const visibleTeamInvitations = state.teamInvitations.filter((invitation) => {
    const project = state.projects.find((item) => item.id === invitation.projectId);
    return admin || invitation.invitedUserId === user.id || Boolean(
      project && project.leaderId === user.id,
    );
  });
  const notices = visibleNotices(state, user);

  return {
    schemaVersion: state.schemaVersion,
    version: state.version,
    currentUserId: user.id,
    users: state.users
      .filter((item) => admin || item.status === "active")
      .map((item) => publicUser(state, item, {
        includeStatusDetails: admin,
        points: pointTotals.get(item.id) || 0,
      })),
    competitions: state.competitions
      .filter((competition) => admin || competition.status === "published")
      .map(publicCompetition),
    projects: visibleProjects.map(publicProject),
    teamInvitations: clone(visibleTeamInvitations),
    participations: createParticipationSummaries(state),
    groups: state.groups.map((group) => publicGroup(state, group)),
    groupApplications: clone(
      admin
        ? state.groupApplications
        : state.groupApplications.filter(
          (application) => application.applicantId === user.id,
        ),
    ),
    tasks: visibleTasks.map((task) => publicTask(task)),
    taskCompletions: clone(
      state.taskCompletions.filter((item) => item.userId === user.id),
    ),
    // 积分明细通过 getPointLedger 按需分页读取，避免每次切换页面都重复传输
    // 不断增长的历史流水；用户总分已经固化在 publicUser.points 中。
    pointLedger: [],
    attendance: {
      currentUser: createAttendanceSummary(state, user),
      // V0.7 使用 getAttendanceReport 按需查询周榜、月榜和总榜；正式版仍为
      // V0.6 时保留旧版客户端读取的累计字段，避免升级期间被误显示为全员 0 分钟。
      // 公开和待审核快照仍不下发该数据。
      leaderboard: createLegacyAttendanceLeaderboard(state),
    },
    attendanceRules: state.attendanceRules
      .filter((rule) => canManageAttendanceRule(state, user, rule))
      .map((rule) => publicAttendanceRule(state, rule)),
    notices,
    unreadNoticeCount: notices.filter((notice) =>
      notice.status === "published" && !notice.readAt &&
      state.notices.some((source) =>
        source.id === notice.id && source.recipientIds.includes(user.id),
      ),
    ).length,
    membership: {
      status: user.status,
      reason: "",
      updatedAt: String(user.statusUpdatedAt || ""),
    },
    petWallet: petWalletForUser(state, user),
    syncedAt: now(),
  };
}

function registerAndroidPasswordMember(state, openid, payload) {
  if (!isPasswordMember(openid) ||
      String(payload.nickname || "").trim() === SUPER_ADMIN_NICKNAME) {
    throw new DomainError("FORBIDDEN", "此身份或昵称不能用于账号密码注册");
  }
  const user = findUserByOpenid(state, openid);
  return user ? { userId: user.id, firstLogin: false } : login(state, openid, "", payload);
}

function login(state, openid, unionid, payload) {
  const nickname = requireText(payload.nickname, "姓名或实验室昵称", 20);
  let user = findUserByOpenid(state, openid);
  const firstLogin = !user;
  const nicknameOwner = state.users.find(
    (item) => item.nickname === nickname && item.openid !== openid,
  );
  if (nicknameOwner) {
    throw new DomainError("NICKNAME_TAKEN", "该称呼已经与其他微信身份绑定");
  }
  if (
    nickname === SUPER_ADMIN_NICKNAME &&
    state.settings.superAdminOpenid &&
    state.settings.superAdminOpenid !== openid
  ) {
    throw new DomainError(
      "SUPER_ADMIN_BOUND",
      "最高管理员已经与其他微信身份绑定",
    );
  }

  if (!user) {
    user = {
      id: createId("user"),
      openid,
      unionid: unionid || "",
      nickname,
      role: ROLES.MEMBER,
      status: nickname === SUPER_ADMIN_NICKNAME ? "active" : "pending",
      statusReason: "",
      statusUpdatedAt: now(),
      statusUpdatedBy: "",
      avatarUrl: "",
      joinedAt: now(),
      lastLoginAt: now(),
    };
    state.users.push(user);
  } else {
    user.nickname = nickname;
    if (unionid) user.unionid = unionid;
    user.lastLoginAt = now();
  }

  if (
    !state.settings.superAdminOpenid &&
    nickname === SUPER_ADMIN_NICKNAME
  ) {
    state.settings.superAdminOpenid = openid;
  }

  if (state.settings.superAdminOpenid === openid) {
    user.role = ROLES.SUPER_ADMIN;
    user.status = "active";
  } else if (!isAdminRole(user.role)) {
    user.role = ROLES.MEMBER;
  }

  state.users.forEach((item) => {
    if (
      item.openid !== state.settings.superAdminOpenid &&
      item.role === ROLES.SUPER_ADMIN
    ) {
      item.role = ROLES.MEMBER;
    }
  });
  if (firstLogin) {
    pushAudit(state, user, "bind_wechat_identity", "user", user.id, "首次绑定微信身份");
  }
  return { userId: user.id, membershipStatus: user.status };
}

function updateProfile(state, openid, payload) {
  const user = requireBoundUser(state, openid);
  const nickname = requireText(payload.nickname, "昵称", 20);
  const nicknameOwner = state.users.find(
    (item) => item.nickname === nickname && item.id !== user.id,
  );
  if (nicknameOwner) {
    throw new DomainError("NICKNAME_TAKEN", "该昵称已被其他成员使用");
  }
  if (
    nickname === SUPER_ADMIN_NICKNAME &&
    state.settings.superAdminOpenid !== openid
  ) {
    throw new DomainError("SUPER_ADMIN_BOUND", "该昵称已被最高管理员保留");
  }

  let avatarUrl = user.avatarUrl || "";
  if (Object.prototype.hasOwnProperty.call(payload, "avatarUrl")) {
    avatarUrl = optionalText(payload.avatarUrl, "头像文件", 512);
    const expectedPath = `/lab-avatars/${user.id}/`;
    if (
      avatarUrl &&
      (!avatarUrl.startsWith("cloud://") || !avatarUrl.includes(expectedPath))
    ) {
      throw new DomainError("VALIDATION_ERROR", "头像文件来源无效");
    }
  }

  const previousAvatarUrl = user.avatarUrl || "";
  const changed = user.nickname !== nickname || previousAvatarUrl !== avatarUrl;
  user.nickname = nickname;
  user.avatarUrl = avatarUrl;
  user.updatedAt = now();
  if (changed) {
    pushAudit(state, user, "update_profile", "user", user.id, nickname);
  }
  return {
    userId: user.id,
    fileIdsToDelete: previousAvatarUrl && previousAvatarUrl !== avatarUrl
      ? uniqueCloudFileIds([previousAvatarUrl])
      : [],
  };
}

function setUserRole(state, openid, payload) {
  const actor = requireSuperAdmin(state, openid);
  const target = findUser(state, String(payload.targetUserId || ""));
  if (!target) throw new DomainError("NOT_FOUND", "成员不存在");
  if (target.status !== "active") {
    throw new DomainError("INVALID_STATE", "请先启用该成员，再调整管理员身份");
  }
  if (target.openid === state.settings.superAdminOpenid) {
    throw new DomainError("FORBIDDEN", "最高管理员身份不可移除");
  }
  const role = String(payload.role || "");
  if (![ROLES.ADMIN, ROLES.MEMBER].includes(role)) {
    throw new DomainError("VALIDATION_ERROR", "无效的成员身份");
  }
  target.role = role;
  target.updatedAt = now();
  pushAudit(
    state,
    actor,
    "set_user_role",
    "user",
    target.id,
    `${target.nickname} -> ${role}`,
  );
  return { userId: target.id };
}

function setUserStatus(state, openid, payload) {
  const actor = requireAdmin(state, openid);
  const target = findUser(state, String(payload.targetUserId || ""));
  if (!target) throw new DomainError("NOT_FOUND", "成员不存在");
  if (target.openid === state.settings.superAdminOpenid) {
    throw new DomainError("FORBIDDEN", "最高管理员身份不可暂停或归档");
  }
  if (target.role === ROLES.ADMIN && actor.role !== ROLES.SUPER_ADMIN) {
    throw new DomainError("FORBIDDEN", "仅最高管理员可调整管理员状态");
  }
  const status = String(payload.status || "");
  if (!USER_STATUSES.includes(status) || status === "pending") {
    throw new DomainError("VALIDATION_ERROR", "无效的成员状态");
  }
  const reason = optionalText(payload.reason, "状态调整说明", 300);
  const previous = target.status;
  target.status = status;
  target.statusReason = reason;
  target.statusUpdatedAt = now();
  target.statusUpdatedBy = actor.id;
  target.updatedAt = now();
  if (status !== "active") {
    state.attendanceRecords = state.attendanceRecords.filter(
      (record) => record.userId !== target.id || record.status !== "active",
    );
  }
  if (status === "archived") {
    removeUserFromAllGroups(state, target.id);
    state.groupApplications.forEach((application) => {
      if (application.applicantId === target.id && application.status === "pending") {
        application.status = "rejected";
        application.reviewedBy = actor.id;
        application.reviewedAt = now();
      }
    });
  }
  pushAudit(
    state,
    actor,
    "set_user_status",
    "user",
    target.id,
    `${target.nickname}：${previous} -> ${status}${reason ? `（${reason}）` : ""}`,
  );
  return { userId: target.id, status };
}

function pendingUserHasBusinessData(state, userId) {
  return state.groups.some((group) =>
    group.leaderId === userId || group.memberIds.includes(userId)) ||
    state.groupApplications.some((item) =>
      item.applicantId === userId || item.reviewedBy === userId) ||
    state.projects.some((project) =>
      project.leaderId === userId ||
      project.createdBy === userId ||
      project.memberIds.includes(userId) ||
      project.stageStates.some((stage) =>
        stage.reviewedBy === userId ||
        (stage.reviewHistory || []).some((entry) => entry.reviewedBy === userId))) ||
    state.teamInvitations.some((item) =>
      item.inviterId === userId ||
      item.invitedUserId === userId ||
      (item.acceptedUserIds || []).includes(userId)) ||
    state.tasks.some((task) =>
      task.createdBy === userId ||
      task.updatedBy === userId ||
      task.closedBy === userId ||
      task.withdrawnBy === userId ||
      (task.recipientIds || []).includes(userId)) ||
    state.taskCompletions.some((item) => item.userId === userId) ||
    state.pointLedger.some((item) =>
      item.userId === userId || item.approvedBy === userId) ||
    state.attendanceRecords.some((item) => item.userId === userId) ||
    state.attendanceAdjustments.some((item) =>
      item.userId === userId || item.createdBy === userId) ||
    state.attendanceAnomalies.some((item) =>
      item.userId === userId || item.resolvedBy === userId) ||
    state.attendanceRules.some((item) => item.createdBy === userId) ||
    state.notices.some((notice) =>
      notice.createdBy === userId ||
      notice.revokedBy === userId ||
      (notice.targetUserIds || []).includes(userId) ||
      (notice.recipientIds || []).includes(userId)) ||
    state.noticeReceipts.some((item) => item.userId === userId) ||
    state.exportJobs.some((item) => item.createdBy === userId);
}

function deletePendingUser(state, openid, payload) {
  const actor = requireSuperAdmin(state, openid);
  if (payload.confirmed !== true) {
    throw new DomainError("CONFIRMATION_REQUIRED", "请确认永久删除待审核账号");
  }
  const target = findUser(state, String(payload.targetUserId || ""));
  if (!target) throw new DomainError("NOT_FOUND", "待审核账号不存在");
  if (target.status !== "pending" || target.role !== ROLES.MEMBER) {
    throw new DomainError("INVALID_STATE", "只能永久删除尚未审核的一般成员账号");
  }
  if (pendingUserHasBusinessData(state, target.id)) {
    throw new DomainError(
      "INVALID_STATE",
      "该账号已经产生业务数据，不能直接删除，请先核对并归档",
    );
  }
  const avatarUrl = String(target.avatarUrl || "");
  state.users = state.users.filter((item) => item.id !== target.id);
  state.auditLogs = state.auditLogs.filter((item) =>
    item.actorUserId !== target.id && item.targetId !== target.id,
  );
  state.mutationReceipts = state.mutationReceipts.filter((item) =>
    item.openid !== target.openid,
  );
  pushAudit(
    state,
    actor,
    "delete_pending_user",
    "user",
    target.id,
    `永久删除待审核账号：${target.nickname}`,
  );
  return {
    userId: target.id,
    fileIdsToDelete: avatarUrl ? [avatarUrl] : [],
  };
}

function adjustUserPoints(state, openid, payload) {
  const actor = requireAdmin(state, openid);
  const targetUserId = String(payload.userId || "");
  const target = findUser(state, targetUserId);
  if (!target) throw new DomainError("NOT_FOUND", "成员不存在");
  const amount = Number(payload.amount || 0);
  if (!Number.isInteger(amount) || amount === 0 || Math.abs(amount) > 10000) {
    throw new DomainError(
      "VALIDATION_ERROR",
      "单次积分调整需为 -10000 到 10000 之间的非零整数",
    );
  }
  const reason = requireText(payload.reason, "积分调整原因", 500);
  const entry = appendPointLedger(state, {
    userId: target.id,
    amount,
    sourceType: "manual_adjustment",
    source: amount > 0 ? "管理员奖励" : "管理员扣分",
    detail: reason,
    approvedBy: actor.id,
  });
  pushAudit(
    state,
    actor,
    "adjust_user_points",
    "user",
    target.id,
    `${amount > 0 ? "+" : ""}${amount}：${reason}`,
  );
  return {
    userId: target.id,
    ledgerId: entry.id,
    amount,
    points: pointsForUser(state, target.id),
  };
}

function createGroup(state, openid, payload) {
  const actor = requireAdmin(state, openid);
  const name = requireText(payload.name, "小组名称", 40);
  const description = optionalText(payload.description, "小组说明", 500);
  if (state.groups.some((group) => group.name === name)) {
    throw new DomainError("GROUP_NAME_TAKEN", "已存在同名小组");
  }
  const createdAt = now();
  const group = {
    id: createId("group"),
    name,
    description,
    leaderId: "",
    memberIds: [],
    createdBy: actor.id,
    createdAt,
    updatedAt: createdAt,
  };
  state.groups.unshift(group);
  pushAudit(state, actor, "create_group", "group", group.id, name);
  return { groupId: group.id };
}

function updateGroup(state, openid, payload) {
  const actor = requireAdmin(state, openid);
  const group = findGroup(state, String(payload.groupId || ""));
  if (!group) throw new DomainError("NOT_FOUND", "小组不存在");
  const name = requireText(payload.name, "小组名称", 40);
  const description = optionalText(payload.description, "小组说明", 500);
  if (state.groups.some((item) => item.id !== group.id && item.name === name)) {
    throw new DomainError("GROUP_NAME_TAKEN", "已存在同名小组");
  }
  group.name = name;
  group.description = description;
  group.updatedAt = now();
  pushAudit(state, actor, "update_group", "group", group.id, name);
  return { groupId: group.id };
}

function removeUserFromAllGroups(state, userId) {
  state.groups.forEach((group) => {
    const index = group.memberIds.indexOf(userId);
    if (index < 0) return;
    group.memberIds.splice(index, 1);
    if (group.leaderId === userId) group.leaderId = "";
    group.updatedAt = now();
  });
}

function assignGroupMember(state, openid, payload) {
  const actor = requireAdmin(state, openid);
  const user = findUser(state, String(payload.userId || ""));
  if (!user) throw new DomainError("NOT_FOUND", "成员不存在");
  const groupId = String(payload.groupId || "");
  const group = groupId ? findGroup(state, groupId) : null;
  if (groupId && !group) throw new DomainError("NOT_FOUND", "小组不存在");
  if (group && user.status !== "active") {
    throw new DomainError("INVALID_STATE", "只有已启用成员可以加入小组");
  }

  removeUserFromAllGroups(state, user.id);
  if (group) {
    group.memberIds.push(user.id);
    group.updatedAt = now();
  }
  state.groupApplications = state.groupApplications.filter(
    (application) => application.applicantId !== user.id ||
      application.status !== "pending",
  );
  pushAudit(
    state,
    actor,
    "assign_group_member",
    "user",
    user.id,
    `${user.nickname} -> ${group ? group.name : "未分组"}`,
  );
  return { userId: user.id, groupId };
}

function setGroupLeader(state, openid, payload) {
  const actor = requireAdmin(state, openid);
  const group = findGroup(state, String(payload.groupId || ""));
  if (!group) throw new DomainError("NOT_FOUND", "小组不存在");
  const leaderId = String(payload.leaderId || "");
  if (leaderId && !group.memberIds.includes(leaderId)) {
    throw new DomainError("VALIDATION_ERROR", "小组长必须是本组成员");
  }
  const leader = leaderId ? findUser(state, leaderId) : null;
  if (leaderId && (!leader || leader.status !== "active")) {
    throw new DomainError("INVALID_STATE", "只有已启用成员可以担任小组长");
  }
  group.leaderId = leaderId;
  group.updatedAt = now();
  pushAudit(
    state,
    actor,
    "set_group_leader",
    "group",
    group.id,
    `${group.name} -> ${leader ? leader.nickname : "未设置"}`,
  );
  return { groupId: group.id };
}

function applyToGroup(state, openid, payload) {
  const user = requireUser(state, openid);
  const group = findGroup(state, String(payload.groupId || ""));
  if (!group) throw new DomainError("NOT_FOUND", "小组不存在");
  if (findGroupForUser(state, user.id)) {
    throw new DomainError("ALREADY_IN_GROUP", "你已经加入小组，如需调整请联系管理员");
  }
  const existing = state.groupApplications.find(
    (application) => application.groupId === group.id &&
      application.applicantId === user.id && application.status === "pending",
  );
  if (existing) {
    throw new DomainError("APPLICATION_PENDING", "你已提交该小组的申请");
  }
  const application = {
    id: createId("group-application"),
    groupId: group.id,
    applicantId: user.id,
    status: "pending",
    createdAt: now(),
    reviewedAt: "",
    reviewedBy: "",
  };
  state.groupApplications.unshift(application);
  pushAudit(state, user, "apply_to_group", "group", group.id, group.name);
  return { applicationId: application.id, groupId: group.id };
}

function reviewGroupApplication(state, openid, payload) {
  const actor = requireAdmin(state, openid);
  const application = state.groupApplications.find(
    (item) => item.id === String(payload.applicationId || ""),
  );
  if (!application) throw new DomainError("NOT_FOUND", "入组申请不存在");
  if (application.status !== "pending") {
    throw new DomainError("APPLICATION_REVIEWED", "该申请已经处理");
  }
  const action = String(payload.reviewAction || "");
  if (!["approve", "reject"].includes(action)) {
    throw new DomainError("VALIDATION_ERROR", "申请处理操作无效");
  }
  const applicant = findUser(state, application.applicantId);
  const group = findGroup(state, application.groupId);
  if (!applicant || !group) {
    throw new DomainError("NOT_FOUND", "申请关联的成员或小组不存在");
  }
  if (action === "approve" && applicant.status !== "active") {
    throw new DomainError("INVALID_STATE", "该成员当前未启用，不能批准入组");
  }
  application.status = action === "approve" ? "approved" : "rejected";
  application.reviewedAt = now();
  application.reviewedBy = actor.id;
  if (action === "approve") {
    removeUserFromAllGroups(state, applicant.id);
    group.memberIds.push(applicant.id);
    group.updatedAt = now();
    state.groupApplications = state.groupApplications.filter(
      (item) => item.id === application.id ||
        item.applicantId !== applicant.id || item.status !== "pending",
    );
  }
  pushAudit(
    state,
    actor,
    action === "approve" ? "approve_group_application" : "reject_group_application",
    "group_application",
    application.id,
    `${applicant.nickname} -> ${group.name}`,
  );
  return { applicationId: application.id, groupId: group.id };
}

function deleteGroup(state, openid, payload) {
  const actor = requireAdmin(state, openid);
  const groupId = String(payload.groupId || "");
  const index = state.groups.findIndex((group) => group.id === groupId);
  if (index < 0) throw new DomainError("NOT_FOUND", "小组不存在");
  const group = state.groups[index];
  const taskIds = state.tasks
    .filter((task) => task.groupId === groupId)
    .map((task) => task.id);
  const completions = state.taskCompletions.filter(
    (completion) => taskIds.includes(completion.taskId),
  );
  const fileIdsToDelete = taskCompletionFileIds(completions);
  const removedLedgerCount = state.pointLedger.filter(
    (entry) => taskIds.includes(entry.taskId),
  ).length;
  state.groups.splice(index, 1);
  state.groupApplications = state.groupApplications.filter(
    (application) => application.groupId !== groupId,
  );
  state.tasks = state.tasks.filter((task) => task.groupId !== groupId);
  state.taskCompletions = state.taskCompletions.filter(
    (completion) => !taskIds.includes(completion.taskId),
  );
  state.pointLedger = state.pointLedger.filter(
    (entry) => !taskIds.includes(entry.taskId),
  );
  state.attendanceRules = state.attendanceRules.filter(
    (rule) => !(rule.scope === "group" && rule.groupId === groupId),
  );
  state.notices.forEach((notice) => {
    if (notice.scope === "group" && notice.groupId === groupId && notice.status !== "revoked") {
      notice.status = "revoked";
      notice.revokedAt = now();
      notice.revokedBy = actor.id;
      notice.updatedAt = notice.revokedAt;
    }
  });
  pushAudit(state, actor, "delete_group", "group", groupId, group.name);
  return {
    groupId,
    removedTaskCount: taskIds.length,
    removedLedgerCount,
    fileIdsToDelete,
  };
}

function normalizeStages(stages) {
  if (!Array.isArray(stages) || stages.length === 0) {
    throw new DomainError("VALIDATION_ERROR", "至少需要设置一个项目节点");
  }
  if (stages.length > 20) {
    throw new DomainError("VALIDATION_ERROR", "项目节点不能超过20个");
  }
  const identifiers = new Set();
  return stages.map((stage) => {
    const name = requireText(stage.name, "节点名称", 50);
    const weight = Number(stage.weight);
    const id = String(stage.id || createId("stage"));
    if (!Number.isFinite(weight) || weight <= 0 || weight > 10000) {
      throw new DomainError("VALIDATION_ERROR", "节点权值必须大于0");
    }
    if (identifiers.has(id)) {
      throw new DomainError("VALIDATION_ERROR", "节点标识重复");
    }
    identifiers.add(id);
    const submissionPolicy = STAGE_SUBMISSION_POLICIES.includes(stage.submissionPolicy)
      ? stage.submissionPolicy
      : "material_required";
    return {
      id,
      name,
      weight,
      submissionPolicy,
      instructions: optionalText(stage.instructions, "节点说明", 1000),
    };
  });
}

function syncProjectStages(project, stages) {
  const previous = {};
  project.stageStates.forEach((stageState) => {
    previous[stageState.stageId] = stageState;
  });

  let activeStageId = "";
  project.stageStates = stages.map((stage) => {
    const stageState = previous[stage.id]
      ? Object.assign({}, previous[stage.id])
      : {
          stageId: stage.id,
          status: "locked",
          material: null,
          submissionType: "",
          offlineRequest: null,
          completionBasis: "",
          reviewComment: "",
          reviewHistory: [],
          pointsAwarded: 0,
        };
    if (stageState.status === "approved") return stageState;
    if (!activeStageId) {
      activeStageId = stage.id;
      if (stageState.status === "locked") stageState.status = "pending";
    } else {
      stageState.status = "locked";
    }
    return stageState;
  });
  project.activeStageId = activeStageId;
  project.status = activeStageId ? "active" : "completed";
  project.updatedAt = now();
}

function rebuildApprovedStageLedger(state, project, competition, actor, detailSuffix) {
  const previousEntries = state.pointLedger.filter(
    (entry) => entry.projectId === project.id && entry.stageId,
  );
  state.pointLedger = state.pointLedger.filter(
    (entry) => !(entry.projectId === project.id && entry.stageId),
  );
  project.stageStates.forEach((stageState) => {
    if (stageState.status !== "approved") return;
    const stage = competition.stages.find((item) => item.id === stageState.stageId);
    if (!stage) return;
    stageState.pointsAwarded = Number(stage.weight);
    project.memberIds.forEach((memberId) => {
      const ledgerId = [project.id, stage.id, memberId].join(":");
      const previous = previousEntries.find((entry) => entry.id === ledgerId);
      const amountUnchanged = previous && Number(previous.amount) === Number(stage.weight);
      state.pointLedger.push({
        id: ledgerId,
        userId: memberId,
        amount: Number(stage.weight),
        competitionId: competition.id,
        projectId: project.id,
        stageId: stage.id,
        source: competition.title,
        detail: `${stage.name}${detailSuffix || "审核通过"}`,
        completionBasis: stageState.completionBasis || previous && previous.completionBasis || "material_approval",
        createdAt: amountUnchanged ? previous.createdAt : now(),
        approvedBy: amountUnchanged ? previous.approvedBy : actor.id,
        recalculatedAt: amountUnchanged ? String(previous.recalculatedAt || "") : now(),
        sourceType: amountUnchanged
          ? String(previous.sourceType || "stage")
          : detailSuffix ? "stage_super_admin_rebuild" : "stage",
      });
    });
  });
}

function saveCompetition(state, openid, payload) {
  const actor = requireAdmin(state, openid);
  const title = requireText(payload.title, "比赛名称", 80);
  const description = optionalText(payload.description, "比赛说明", 2000);
  const level = String(payload.level || "A").toUpperCase();
  const startDate = requireDateKey(payload.startDate, "比赛开始日期");
  const endDate = requireDateKey(payload.endDate, "比赛结束日期");
  const participationMode = String(payload.participationMode || "both");
  const stages = normalizeStages(payload.stages);
  const totalPoints = Number(payload.totalPoints);
  const stageTotal = stages.reduce(
    (sum, stage) => sum + Number(stage.weight || 0),
    0,
  );

  if (!["A", "B", "C"].includes(level)) {
    throw new DomainError("VALIDATION_ERROR", "比赛级别无效");
  }
  if (startDate > endDate) {
    throw new DomainError("VALIDATION_ERROR", "结束日期不能早于开始日期");
  }
  if (!["individual", "team", "both"].includes(participationMode)) {
    throw new DomainError("VALIDATION_ERROR", "参与方式无效");
  }
  if (!Number.isFinite(totalPoints) || totalPoints <= 0) {
    throw new DomainError("VALIDATION_ERROR", "比赛总价值必须大于0");
  }
  if (Math.abs(stageTotal - totalPoints) > 0.0001) {
    throw new DomainError(
      "VALIDATION_ERROR",
      "各节点权值之和必须等于比赛总价值",
    );
  }

  const existing = payload.id
    ? state.competitions.find((item) => item.id === payload.id)
    : null;
  if (payload.id && !existing) {
    throw new DomainError("NOT_FOUND", "比赛不存在");
  }

  if (existing) {
    const relatedProjects = state.projects.filter(
      (project) => project.competitionId === existing.id,
    );
    if (
      participationMode === "individual" &&
      relatedProjects.some((project) => project.mode === "team")
    ) {
      throw new DomainError(
        "VALIDATION_ERROR",
        "已有多人队伍，参与方式只能保留组队能力",
      );
    }
    if (
      participationMode === "team" &&
      relatedProjects.some((project) => project.mode === "individual")
    ) {
      throw new DomainError(
        "VALIDATION_ERROR",
        "已有个人项目，参与方式只能保留个人参与能力",
      );
    }
    const nextStageIds = new Set(stages.map((stage) => stage.id));
    const removedStageFileIds = uniqueCloudFileIds(relatedProjects.flatMap(
      (project) => project.stageStates
        .filter((stageState) => !nextStageIds.has(stageState.stageId))
        .map((stageState) => stageState.material && stageState.material.fileId),
    ));
    if (actor.role !== ROLES.SUPER_ADMIN) relatedProjects.forEach((project) => {
      const approvedStageIds = project.stageStates
        .filter((stageState) => stageState.status === "approved")
        .map((stageState) => stageState.stageId);
      const nextApprovedPrefix = stages
        .slice(0, approvedStageIds.length)
        .map((stage) => stage.id);
      if (
        approvedStageIds.length &&
        approvedStageIds.some((stageId, index) => nextApprovedPrefix[index] !== stageId)
      ) {
        throw new DomainError(
          "VALIDATION_ERROR",
          "已有通过记录的节点顺序及其之前的流程不能调整",
        );
      }
      project.stageStates
        .filter((stageState) => stageState.status === "approved")
        .forEach((stageState) => {
          const oldStage = existing.stages.find(
            (stage) => stage.id === stageState.stageId,
          );
          const nextStage = stages.find(
            (stage) => stage.id === stageState.stageId,
          );
          if (!nextStage) {
            throw new DomainError(
              "VALIDATION_ERROR",
              "已有通过记录的节点不能删除",
            );
          }
          if (Number(nextStage.weight) !== Number(oldStage.weight)) {
            throw new DomainError(
              "VALIDATION_ERROR",
              "已有通过记录的节点不能修改权值",
            );
          }
        });
    });
    Object.assign(existing, {
      title,
      description,
      level,
      startDate,
      endDate,
      participationMode,
      totalPoints,
      stages,
      status: "published",
      updatedAt: now(),
    });
    relatedProjects.forEach((project) => {
      syncProjectStages(project, stages);
      // 普通管理员虽不能改变已通过节点的权值，仍可能修改比赛或节点名称；
      // 始终重建对应流水可让排行榜明细与最新配置一致。最高管理员改分时
      // 同一路径也会原子地重算金额。
      rebuildApprovedStageLedger(
        state,
        project,
        existing,
        actor,
        actor.role === ROLES.SUPER_ADMIN
          ? "由最高管理员调整后重新计分"
          : "审核通过",
      );
    });
    pushAudit(
      state,
      actor,
      "update_competition",
      "competition",
      existing.id,
      title,
    );
    return {
      competitionId: existing.id,
      fileIdsToDelete: removedStageFileIds,
    };
  }

  const competition = {
    id: createId("competition"),
    title,
    description,
    level,
    startDate,
    endDate,
    participationMode,
    totalPoints,
    status: "published",
    stages,
    createdBy: actor.id,
    createdAt: now(),
    updatedAt: now(),
  };
  state.competitions.unshift(competition);
  pushAudit(
    state,
    actor,
    "create_competition",
    "competition",
    competition.id,
    title,
  );
  return { competitionId: competition.id };
}

function competitionDeletionImpact(state, openid, payload) {
  requireAdmin(state, openid);
  const competitionId = String(payload.competitionId || "");
  const competition = state.competitions.find((item) => item.id === competitionId);
  if (!competition) throw new DomainError("NOT_FOUND", "比赛不存在");
  const entries = state.pointLedger.filter(
    (entry) => entry.competitionId === competitionId,
  );
  const impacted = {};
  entries.forEach((entry) => {
    impacted[entry.userId] = (impacted[entry.userId] || 0) + Number(entry.amount || 0);
  });
  const affectedUsers = Object.keys(impacted)
    .map((userId) => {
      const user = findUser(state, userId);
      return {
        userId,
        nickname: user ? user.nickname : "已离开成员",
        pointsRemoved: impacted[userId],
      };
    })
    .sort((a, b) => b.pointsRemoved - a.pointsRemoved ||
      a.nickname.localeCompare(b.nickname, "zh-CN"));
  return {
    competitionId,
    title: competition.title,
    totalPointsRemoved: entries.reduce((sum, entry) => sum + Number(entry.amount || 0), 0),
    ledgerCount: entries.length,
    affectedUserCount: affectedUsers.length,
    affectedUsers,
  };
}

function deleteCompetition(state, openid, payload) {
  const actor = requireAdmin(state, openid);
  if (payload.confirmed !== true) {
    throw new DomainError("CONFIRMATION_REQUIRED", "请先确认删除影响后再继续");
  }
  const competitionId = String(payload.competitionId || "");
  const index = state.competitions.findIndex(
    (competition) => competition.id === competitionId,
  );
  if (index < 0) throw new DomainError("NOT_FOUND", "比赛不存在");
  const competition = state.competitions[index];
  const relatedProjects = state.projects
    .filter((project) => project.competitionId === competitionId);
  const projectIds = relatedProjects
    .map((project) => project.id);
  const fileIdsToDelete = projectMaterialFileIds(relatedProjects);
  const impact = competitionDeletionImpact(state, openid, { competitionId });
  const ledgerCount = impact.ledgerCount;
  state.competitions.splice(index, 1);
  state.projects = state.projects.filter(
    (project) => project.competitionId !== competitionId,
  );
  state.teamInvitations = state.teamInvitations.filter(
    (invitation) => invitation.competitionId !== competitionId,
  );
  state.pointLedger = state.pointLedger.filter(
    (entry) => entry.competitionId !== competitionId,
  );
  pushAudit(
    state,
    actor,
    "delete_competition",
    "competition",
    competitionId,
    `${competition.title}；同步移除${projectIds.length}个项目和${ledgerCount}条积分记录`,
  );
  return {
    competitionId,
    removedProjectCount: projectIds.length,
    removedLedgerCount: ledgerCount,
    affectedUserCount: impact.affectedUserCount,
    totalPointsRemoved: impact.totalPointsRemoved,
    fileIdsToDelete,
  };
}

function findProjectForUser(state, competitionId, userId) {
  return state.projects.find(
    (project) =>
      project.competitionId === competitionId &&
      project.memberIds.includes(userId),
  );
}

function assertCanJoinCompetition(state, competitionId, user) {
  const competition = state.competitions.find(
    (item) => item.id === competitionId,
  );
  if (!competition || competition.status !== "published") {
    throw new DomainError("NOT_FOUND", "比赛不存在或尚未发布");
  }
  if (today() > competition.endDate) {
    throw new DomainError("COMPETITION_ENDED", "比赛已经结束");
  }
  if (findProjectForUser(state, competitionId, user.id)) {
    throw new DomainError("ALREADY_JOINED", "你已经参与本比赛");
  }
  return competition;
}

function createProject(competition, user, mode, teamCode) {
  const createdAt = now();
  return {
    id: createId("project"),
    competitionId: competition.id,
    mode,
    teamCode: teamCode || "",
    memberIds: [user.id],
    leaderId: mode === "team" ? user.id : "",
    status: competition.stages.length ? "active" : "completed",
    activeStageId: competition.stages.length ? competition.stages[0].id : "",
    stageStates: competition.stages.map((stage, index) => ({
      stageId: stage.id,
      status: index === 0 ? "pending" : "locked",
      material: null,
      reviewComment: "",
      reviewHistory: [],
      pointsAwarded: 0,
    })),
    createdBy: user.id,
    createdAt,
    updatedAt: createdAt,
  };
}

function createTeamCode(state) {
  const characters = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  do {
    code = "";
    for (let index = 0; index < 6; index += 1) {
      code += characters[Math.floor(Math.random() * characters.length)];
    }
  } while (state.projects.some((project) => project.teamCode === code));
  return code;
}

function createTeamInviteToken(state) {
  let token = "";
  do {
    token = [
      Date.now().toString(36),
      Math.random().toString(36).slice(2, 12),
      Math.random().toString(36).slice(2, 12),
    ].join("");
  } while (state.teamInvitations.some((invitation) => invitation.token === token));
  return token;
}

function projectHasStarted(project) {
  return project.stageStates.some((stageState) =>
    ["submitted", "rejected", "approved"].includes(stageState.status),
  );
}

function requireTeamProject(state, projectId) {
  const project = state.projects.find((item) => item.id === String(projectId || ""));
  if (!project || project.mode !== "team") {
    throw new DomainError("NOT_FOUND", "队伍不存在");
  }
  return project;
}

function requireTeamLeader(state, openid, projectId) {
  const user = requireUser(state, openid);
  const project = requireTeamProject(state, projectId);
  if (project.leaderId !== user.id) {
    throw new DomainError("FORBIDDEN", "仅队长可以邀请成员");
  }
  return { user, project };
}

function addUserToTeam(state, project, user) {
  const existing = findProjectForUser(state, project.competitionId, user.id);
  if (existing) {
    if (existing.id === project.id) return { alreadyJoined: true };
    throw new DomainError("ALREADY_JOINED", "你已经通过其他项目参与本比赛");
  }
  if (project.memberIds.length >= MAX_TEAM_SIZE) {
    throw new DomainError("TEAM_FULL", `队伍最多${MAX_TEAM_SIZE}人`);
  }
  if (projectHasStarted(project)) {
    throw new DomainError("TEAM_LOCKED", "该队伍已开始提交材料，不能再加入");
  }
  project.memberIds.push(user.id);
  project.updatedAt = now();
  return { alreadyJoined: false };
}

function joinIndividually(state, openid, payload) {
  const user = requireUser(state, openid);
  const competition = assertCanJoinCompetition(
    state,
    String(payload.competitionId || ""),
    user,
  );
  if (competition.participationMode === "team") {
    throw new DomainError("VALIDATION_ERROR", "该比赛仅支持组队参与");
  }
  const project = createProject(competition, user, "individual", "");
  state.projects.push(project);
  pushAudit(
    state,
    user,
    "join_individual",
    "project",
    project.id,
    competition.title,
  );
  return { projectId: project.id };
}

function createTeam(state, openid, payload) {
  const user = requireUser(state, openid);
  const competition = assertCanJoinCompetition(
    state,
    String(payload.competitionId || ""),
    user,
  );
  if (competition.participationMode === "individual") {
    throw new DomainError("VALIDATION_ERROR", "该比赛仅支持个人参与");
  }
  const project = createProject(
    competition,
    user,
    "team",
    createTeamCode(state),
  );
  state.projects.push(project);
  pushAudit(
    state,
    user,
    "create_team",
    "project",
    project.id,
    competition.title,
  );
  return { projectId: project.id };
}

function convertIndividualToTeam(state, openid, payload) {
  const user = requireUser(state, openid);
  const competitionId = String(payload.competitionId || "");
  const competition = state.competitions.find((item) => item.id === competitionId);
  if (!competition || competition.status !== "published") {
    throw new DomainError("NOT_FOUND", "比赛不存在或尚未发布");
  }
  if (competition.participationMode === "individual") {
    throw new DomainError("VALIDATION_ERROR", "该比赛仅支持个人参与");
  }
  const project = findProjectForUser(state, competitionId, user.id);
  if (!project || project.mode !== "individual") {
    throw new DomainError("INVALID_PROJECT_MODE", "当前不是可转换的个人项目");
  }
  if (projectHasStarted(project)) {
    throw new DomainError("TEAM_LOCKED", "项目已开始提交材料，不能再转换参与方式");
  }
  project.mode = "team";
  project.teamCode = createTeamCode(state);
  project.leaderId = user.id;
  project.updatedAt = now();
  pushAudit(
    state,
    user,
    "convert_individual_to_team",
    "project",
    project.id,
    competition.title,
  );
  return { projectId: project.id };
}

function createDirectTeamInvite(state, openid, payload) {
  const context = requireTeamLeader(state, openid, payload.projectId);
  const user = context.user;
  const project = context.project;
  if (projectHasStarted(project)) {
    throw new DomainError("TEAM_LOCKED", "队伍已开始提交材料，不能继续邀请成员");
  }
  const target = findUser(state, String(payload.targetUserId || ""));
  if (!target) throw new DomainError("NOT_FOUND", "受邀成员不存在");
  if (target.id === user.id) {
    throw new DomainError("VALIDATION_ERROR", "不能邀请自己");
  }
  if (findProjectForUser(state, project.competitionId, target.id)) {
    throw new DomainError("ALREADY_JOINED", "该成员已经参与本比赛");
  }
  const competition = state.competitions.find(
    (item) => item.id === project.competitionId,
  );
  const createdAt = now();
  const expiresAt = new Date(
    new Date(createdAt).getTime() + TEAM_DIRECT_INVITE_TTL_MS,
  ).toISOString();
  let invitation = state.teamInvitations.find((item) =>
    item.kind === "direct" &&
    item.projectId === project.id &&
    item.invitedUserId === target.id &&
    item.status === "pending",
  );
  if (invitation) {
    invitation.expiresAt = expiresAt;
    invitation.createdAt = createdAt;
    invitation.inviterId = user.id;
  } else {
    invitation = {
      id: createId("team-invite"),
      token: "",
      kind: "direct",
      competitionId: project.competitionId,
      projectId: project.id,
      inviterId: user.id,
      invitedUserId: target.id,
      status: "pending",
      acceptedUserIds: [],
      createdAt,
      expiresAt,
      respondedAt: "",
    };
    state.teamInvitations.push(invitation);
  }
  pushAudit(state, user, "invite_team_member", "project", project.id, target.nickname);
  return {
    invitationId: invitation.id,
    expiresAt,
    notification: target.openid && competition
      ? {
          openid: target.openid,
          inviterName: user.nickname,
          competitionTitle: competition.title,
          competitionId: competition.id,
          expiresAt,
        }
      : null,
  };
}

function createTeamShareInvite(state, openid, payload) {
  const context = requireTeamLeader(state, openid, payload.projectId);
  const user = context.user;
  const project = context.project;
  if (projectHasStarted(project)) {
    throw new DomainError("TEAM_LOCKED", "队伍已开始提交材料，不能继续邀请成员");
  }
  const createdAt = now();
  const expiresAt = new Date(
    new Date(createdAt).getTime() + TEAM_SHARE_INVITE_TTL_MS,
  ).toISOString();
  state.teamInvitations.forEach((invitation) => {
    if (invitation.kind === "share" && invitation.projectId === project.id &&
        invitation.status === "pending") {
      invitation.status = "expired";
    }
  });
  const invitation = {
    id: createId("team-share"),
    token: createTeamInviteToken(state),
    kind: "share",
    competitionId: project.competitionId,
    projectId: project.id,
    inviterId: user.id,
    invitedUserId: "",
    status: "pending",
    acceptedUserIds: [],
    createdAt,
    expiresAt,
    respondedAt: "",
  };
  state.teamInvitations.push(invitation);
  pushAudit(state, user, "create_team_share_invite", "project", project.id, expiresAt);
  return {
    invitationId: invitation.id,
    token: invitation.token,
    expiresAt,
    projectId: project.id,
  };
}

function joinTeam(state, openid, payload) {
  const user = requireUser(state, openid);
  const competitionId = String(payload.competitionId || "");
  const code = String(payload.teamCode || "").trim().toUpperCase();
  if (!code) throw new DomainError("VALIDATION_ERROR", "请输入组队码");
  assertCanJoinCompetition(state, competitionId, user);
  const project = state.projects.find(
    (item) =>
      item.competitionId === competitionId &&
      item.mode === "team" &&
      item.teamCode === code,
  );
  if (!project) throw new DomainError("NOT_FOUND", "未找到对应队伍");
  addUserToTeam(state, project, user);
  pushAudit(state, user, "join_team", "project", project.id, code);
  return { projectId: project.id };
}

function acceptTeamInvite(state, openid, payload) {
  const user = requireUser(state, openid);
  const invitationId = String(payload.invitationId || "");
  const token = String(payload.token || "");
  const invitation = state.teamInvitations.find((item) =>
    invitationId ? item.id === invitationId : Boolean(token && item.token === token),
  );
  if (!invitation || invitation.status !== "pending") {
    throw new DomainError("NOT_FOUND", "邀请不存在或已经失效");
  }
  if (new Date(invitation.expiresAt).getTime() <= Date.now()) {
    invitation.status = "expired";
    throw new DomainError("INVITE_EXPIRED", "邀请已超过有效时间");
  }
  if (invitation.kind === "direct" && invitation.invitedUserId !== user.id) {
    throw new DomainError("FORBIDDEN", "该邀请不属于当前账号");
  }
  const project = requireTeamProject(state, invitation.projectId);
  const competition = state.competitions.find(
    (item) => item.id === project.competitionId,
  );
  if (!competition || competition.status !== "published") {
    throw new DomainError("NOT_FOUND", "比赛不存在或已经下线");
  }
  if (today() > competition.endDate) {
    throw new DomainError("COMPETITION_ENDED", "比赛已经结束");
  }
  addUserToTeam(state, project, user);
  invitation.respondedAt = now();
  if (invitation.kind === "direct") {
    invitation.status = "accepted";
  } else if (!invitation.acceptedUserIds.includes(user.id)) {
    invitation.acceptedUserIds.push(user.id);
  }
  pushAudit(state, user, "accept_team_invite", "project", project.id, invitation.kind);
  return { projectId: project.id, competitionId: project.competitionId };
}

function declineTeamInvite(state, openid, payload) {
  const user = requireUser(state, openid);
  const invitation = state.teamInvitations.find(
    (item) => item.id === String(payload.invitationId || ""),
  );
  if (!invitation || invitation.kind !== "direct" ||
      invitation.invitedUserId !== user.id || invitation.status !== "pending") {
    throw new DomainError("NOT_FOUND", "待处理邀请不存在");
  }
  invitation.status = "declined";
  invitation.respondedAt = now();
  pushAudit(state, user, "decline_team_invite", "project", invitation.projectId, "");
  return { invitationId: invitation.id };
}

function getTeamDissolutionImpact(state, openid, payload) {
  state = ensureState(state);
  requireAdmin(state, openid);
  const project = requireTeamProject(state, payload.projectId);
  const competition = state.competitions.find((item) => item.id === project.competitionId);
  const entries = state.pointLedger.filter((item) => item.projectId === project.id);
  return {
    projectId: project.id, competitionTitle: competition ? competition.title : "比赛",
    confirmationToken: requestFingerprint("dissolveTeam", { project, entries,
      invitationIds: state.teamInvitations.filter((item) => item.projectId === project.id).map((item) => item.id) }),
    totalPointsRemoved: entries.reduce((sum, item) => sum + Number(item.amount || 0), 0),
    materialCount: projectMaterialFileIds([project]).length,
    invitationCount: state.teamInvitations.filter((item) => item.projectId === project.id).length,
    members: project.memberIds.map((userId) => ({
      userId, nickname: (findUser(state, userId) || {}).nickname || "已离开成员",
      pointsRemoved: entries.filter((item) => item.userId === userId)
        .reduce((sum, item) => sum + Number(item.amount || 0), 0),
    })),
  };
}

function dissolveTeam(state, openid, payload) {
  const actor = requireAdmin(state, openid);
  if (payload.confirmed !== true) {
    throw new DomainError("CONFIRMATION_REQUIRED", "请先确认解散队伍的影响");
  }
  const project = requireTeamProject(state, payload.projectId);
  const impact = getTeamDissolutionImpact(state, openid, payload);
  if (payload.confirmationToken !== impact.confirmationToken) {
    throw new DomainError("IMPACT_CHANGED", "队伍或积分数据已变化，请重新查看影响后确认解散");
  }
  const materialIds = projectMaterialFileIds([project]);
  state.projects = state.projects.filter((item) => item.id !== project.id);
  state.teamInvitations = state.teamInvitations.filter((item) => item.projectId !== project.id);
  state.pointLedger = state.pointLedger.filter((item) => item.projectId !== project.id);
  const referenced = referencedCloudFileIds(state);
  pushAudit(state, actor, "dissolve_team", "project", project.id,
    `${impact.competitionTitle}；解散${impact.members.length}人队伍，撤销${impact.totalPointsRemoved}分；` +
    impact.members.map((member) => `${member.nickname} ${member.pointsRemoved}分`).join("、"));
  return Object.assign({}, impact, { fileIdsToDelete: materialIds.filter((id) => !referenced.has(id)) });
}

function leaveTeam(state, openid, payload) {
  const user = requireUser(state, openid);
  const project = requireTeamProject(state, payload.projectId);
  if (!project.memberIds.includes(user.id)) {
    throw new DomainError("FORBIDDEN", "你不是该队伍成员");
  }
  const competition = state.competitions.find(
    (item) => item.id === project.competitionId,
  );
  const removedPoints = state.pointLedger
    .filter((entry) => entry.projectId === project.id && entry.userId === user.id)
    .reduce((sum, entry) => sum + Number(entry.amount || 0), 0);
  state.pointLedger = state.pointLedger.filter(
    (entry) => !(entry.projectId === project.id && entry.userId === user.id),
  );
  project.memberIds = project.memberIds.filter((memberId) => memberId !== user.id);
  const projectRemoved = project.memberIds.length === 0;
  const fileIdsToDelete = projectRemoved ? projectMaterialFileIds([project]) : [];
  state.teamInvitations = state.teamInvitations.filter((invitation) =>
    !(invitation.projectId === project.id && invitation.invitedUserId === user.id &&
      invitation.status === "pending"),
  );
  if (projectRemoved) {
    state.projects = state.projects.filter((item) => item.id !== project.id);
    state.teamInvitations = state.teamInvitations.filter(
      (invitation) => invitation.projectId !== project.id,
    );
  } else {
    if (project.leaderId === user.id) project.leaderId = project.memberIds[0];
    project.updatedAt = now();
  }
  pushAudit(
    state,
    user,
    "leave_team",
    "project",
    project.id,
    `${competition ? competition.title : "比赛"}；清除${removedPoints}分`,
  );
  return {
    projectId: project.id,
    competitionId: project.competitionId,
    removedPoints,
    projectRemoved,
    fileIdsToDelete,
  };
}

function submitStage(state, openid, payload) {
  const user = requireUser(state, openid);
  const project = state.projects.find(
    (item) => item.id === String(payload.projectId || ""),
  );
  if (!project) throw new DomainError("NOT_FOUND", "项目不存在");
  if (!project.memberIds.includes(user.id)) {
    throw new DomainError("FORBIDDEN", "你不是该项目成员");
  }
  const stageId = String(payload.stageId || "");
  if (project.activeStageId !== stageId) {
    throw new DomainError("STAGE_LOCKED", "当前节点尚未解锁");
  }
  const stageState = project.stageStates.find(
    (item) => item.stageId === stageId,
  );
  if (!stageState || !["pending", "rejected"].includes(stageState.status)) {
    throw new DomainError("INVALID_STAGE_STATUS", "当前节点不能提交");
  }
  const competition = state.competitions.find(
    (item) => item.id === project.competitionId,
  );
  const stage = competition && competition.stages.find((item) => item.id === stageId);
  if (!stage) throw new DomainError("NOT_FOUND", "节点不存在");
  if (["offline_approval", "admin_direct"].includes(stage.submissionPolicy)) {
    throw new DomainError("INVALID_STAGE_POLICY", "该节点不接收线上材料，请按节点要求申请确认");
  }
  const material = payload.material || {};
  const fileName = optionalText(material.fileName, "文件名", 200);
  const note = optionalText(material.note, "提交说明", 2000);
  const fileId = String(material.fileId || "");
  const cloudPath = String(material.cloudPath || "");
  const fileSize = Number(material.fileSize || 0);
  if (!fileName) {
    throw new DomainError("VALIDATION_ERROR", "请选择材料文件，提交说明不能代替文件");
  }
  if (!fileId.startsWith("cloud://")) {
    throw new DomainError("VALIDATION_ERROR", "材料尚未上传到云存储");
  }
  const expectedPrefix = `lab-submissions/${user.id}/`;
  if (!cloudPath.startsWith(expectedPrefix) || !fileId.endsWith(`/${cloudPath}`)) {
    throw new DomainError("VALIDATION_ERROR", "材料存储路径与当前微信身份不匹配");
  }
  if (fileSize < 0 || fileSize > MAX_FILE_SIZE) {
    throw new DomainError("VALIDATION_ERROR", "材料大小不能超过20MB");
  }
  const previousFileId = stageState.material && stageState.material.fileId;
  stageState.material = {
    fileName,
    fileSize,
    fileId,
    cloudPath,
    note,
    submittedBy: user.id,
    submittedAt: now(),
  };
  stageState.submissionType = "material";
  stageState.offlineRequest = null;
  stageState.completionBasis = "";
  stageState.status = "submitted";
  project.updatedAt = now();
  pushAudit(
    state,
    user,
    "submit_stage",
    "project",
    project.id,
    stageId,
  );
  return {
    projectId: project.id,
    fileIdsToDelete: previousFileId && previousFileId !== fileId
      ? uniqueCloudFileIds([previousFileId])
      : [],
  };
}

function requestStageOfflineApproval(state, openid, payload) {
  const user = requireUser(state, openid);
  const project = state.projects.find(
    (item) => item.id === String(payload.projectId || ""),
  );
  if (!project) throw new DomainError("NOT_FOUND", "项目不存在");
  if (!project.memberIds.includes(user.id)) {
    throw new DomainError("FORBIDDEN", "你不是该项目成员");
  }
  const stageId = String(payload.stageId || "");
  if (project.activeStageId !== stageId) {
    throw new DomainError("STAGE_LOCKED", "当前节点尚未解锁");
  }
  const competition = state.competitions.find(
    (item) => item.id === project.competitionId,
  );
  const stage = competition && competition.stages.find((item) => item.id === stageId);
  const stageState = project.stageStates.find((item) => item.stageId === stageId);
  if (!stage || !stageState) throw new DomainError("NOT_FOUND", "节点不存在");
  if (!["pending", "rejected"].includes(stageState.status)) {
    throw new DomainError("INVALID_STAGE_STATUS", "当前节点不能申请线下完成确认");
  }
  if (!["material_or_offline", "offline_approval"].includes(stage.submissionPolicy)) {
    throw new DomainError("INVALID_STAGE_POLICY", "该节点必须按要求提交线上材料");
  }
  const reason = requireText(payload.reason, "线下完成说明", 2000);
  // 完成申请的可信时间由服务端记录；实际线下发生时间可写入说明，不能由
  // 客户端伪造未来时间影响审核凭据。
  const offlineCompletedAt = now();
  const previousFileId = stageState.material && stageState.material.fileId;
  stageState.material = null;
  stageState.submissionType = "offline_request";
  stageState.offlineRequest = {
    reason,
    offlineCompletedAt,
    requestedBy: user.id,
    requestedAt: now(),
  };
  stageState.completionBasis = "";
  stageState.status = "submitted";
  project.updatedAt = now();
  pushAudit(
    state,
    user,
    "request_stage_offline_approval",
    "project",
    project.id,
    `${stage.name}：${reason}`,
  );
  return {
    projectId: project.id,
    stageId,
    fileIdsToDelete: uniqueCloudFileIds([previousFileId]),
  };
}

function reviewStage(state, openid, payload) {
  const actor = requireAdmin(state, openid);
  const project = state.projects.find(
    (item) => item.id === String(payload.projectId || ""),
  );
  if (!project) throw new DomainError("NOT_FOUND", "项目不存在");
  const competition = state.competitions.find(
    (item) => item.id === project.competitionId,
  );
  const stageId = String(payload.stageId || "");
  const stage = competition && competition.stages.find(
    (item) => item.id === stageId,
  );
  const stageState = project.stageStates.find(
    (item) => item.stageId === stageId,
  );
  if (!stage || !stageState) {
    throw new DomainError("NOT_FOUND", "节点不存在");
  }
  if (stageState.status !== "submitted") {
    throw new DomainError("INVALID_STAGE_STATUS", "当前没有待审核材料");
  }
  const action = String(payload.reviewAction || "");
  if (!["approve", "reject"].includes(action)) {
    throw new DomainError("VALIDATION_ERROR", "审核操作无效");
  }
  const comment = optionalText(payload.comment, "审核批注", 2000);
  if (action === "reject" && !comment) {
    throw new DomainError("VALIDATION_ERROR", "驳回时请填写批注");
  }

  const reviewedAt = now();
  stageState.reviewComment = comment;
  stageState.reviewedBy = actor.id;
  stageState.reviewedAt = reviewedAt;
  stageState.reviewHistory = stageState.reviewHistory || [];
  stageState.reviewHistory.push({
    action,
    comment,
    submissionType: String(stageState.submissionType || "material"),
    reviewedBy: actor.id,
    reviewedAt,
  });
  stageState.reviewHistory = stageState.reviewHistory.slice(-MAX_REVIEW_HISTORY);

  if (action === "reject") {
    stageState.status = "rejected";
    project.updatedAt = reviewedAt;
    pushAudit(
      state,
      actor,
      "reject_stage",
      "project",
      project.id,
      stageId,
    );
    return { projectId: project.id };
  }

  stageState.status = "approved";
  stageState.completionBasis = stageState.submissionType === "offline_request"
    ? "offline_approval"
    : "material_approval";
  stageState.approvedAt = reviewedAt;
  stageState.pointsAwarded = Number(stage.weight);
  project.memberIds.forEach((memberId) => {
    const ledgerId = [project.id, stageId, memberId].join(":");
    if (state.pointLedger.some((entry) => entry.id === ledgerId)) return;
    state.pointLedger.push({
      id: ledgerId,
      userId: memberId,
      amount: Number(stage.weight),
      competitionId: competition.id,
      projectId: project.id,
      stageId,
      source: competition.title,
      detail: `${stage.name}审核通过`,
      completionBasis: stageState.completionBasis,
      createdAt: reviewedAt,
      approvedBy: actor.id,
    });
  });
  syncProjectStages(project, competition.stages);
  pushAudit(
    state,
    actor,
    "approve_stage",
    "project",
    project.id,
    stageId,
  );
  return { projectId: project.id };
}

function forceProjectStage(state, openid, payload) {
  const actor = requireSuperAdmin(state, openid);
  const project = state.projects.find(
    (item) => item.id === String(payload.projectId || ""),
  );
  if (!project) throw new DomainError("NOT_FOUND", "项目不存在");
  const competition = state.competitions.find(
    (item) => item.id === project.competitionId,
  );
  if (!competition) throw new DomainError("NOT_FOUND", "比赛不存在");
  const targetStageId = String(payload.targetStageId || "");
  const targetIndex = targetStageId === "__completed__"
    ? competition.stages.length
    : competition.stages.findIndex((stage) => stage.id === targetStageId);
  if (targetIndex < 0) throw new DomainError("NOT_FOUND", "目标节点不存在");

  const forcedAt = now();
  const resetFileIds = uniqueCloudFileIds(project.stageStates
    .filter((stageState) => {
      const index = competition.stages.findIndex(
        (stage) => stage.id === stageState.stageId,
      );
      return index >= targetIndex;
    })
    .map((stageState) => stageState.material && stageState.material.fileId));
  state.pointLedger = state.pointLedger.filter(
    (entry) => !(entry.projectId === project.id && entry.stageId),
  );
  project.stageStates = competition.stages.map((stage, index) => {
    const previous = project.stageStates.find((item) => item.stageId === stage.id) || {
      stageId: stage.id,
      material: null,
      reviewComment: "",
      reviewHistory: [],
      pointsAwarded: 0,
    };
    const stageState = Object.assign({}, previous, {
      reviewHistory: Array.isArray(previous.reviewHistory)
        ? previous.reviewHistory.slice()
        : [],
    });
    if (index < targetIndex) {
      stageState.status = "approved";
      stageState.submissionType = stageState.submissionType || "admin_override";
      stageState.completionBasis = "super_admin_override";
      stageState.reviewComment = "最高管理员强制调度：此前节点视为完成";
      stageState.reviewedBy = actor.id;
      stageState.reviewedAt = forcedAt;
      stageState.approvedAt = forcedAt;
      stageState.pointsAwarded = Number(stage.weight);
      stageState.reviewHistory.push({
        action: "force_approve",
        comment: stageState.reviewComment,
        reviewedBy: actor.id,
        reviewedAt: forcedAt,
      });
      stageState.reviewHistory = stageState.reviewHistory.slice(-MAX_REVIEW_HISTORY);
      project.memberIds.forEach((memberId) => {
        state.pointLedger.push({
          id: [project.id, stage.id, memberId].join(":"),
          userId: memberId,
          amount: Number(stage.weight),
          competitionId: competition.id,
          projectId: project.id,
          stageId: stage.id,
          source: competition.title,
          detail: `${stage.name}由最高管理员强制完成`,
          completionBasis: "super_admin_override",
          createdAt: forcedAt,
          approvedBy: actor.id,
          sourceType: "stage_force_override",
        });
      });
    } else if (index === targetIndex) {
      stageState.status = "pending";
      stageState.material = null;
      stageState.submissionType = "";
      stageState.offlineRequest = null;
      stageState.completionBasis = "";
      stageState.reviewComment = "最高管理员已将项目调度至本节点";
      stageState.pointsAwarded = 0;
      delete stageState.approvedAt;
      delete stageState.reviewedAt;
      delete stageState.reviewedBy;
    } else {
      stageState.status = "locked";
      stageState.material = null;
      stageState.submissionType = "";
      stageState.offlineRequest = null;
      stageState.completionBasis = "";
      stageState.reviewComment = "";
      stageState.pointsAwarded = 0;
      delete stageState.approvedAt;
      delete stageState.reviewedAt;
      delete stageState.reviewedBy;
    }
    return stageState;
  });
  project.activeStageId = targetIndex < competition.stages.length
    ? competition.stages[targetIndex].id
    : "";
  project.status = project.activeStageId ? "active" : "completed";
  project.updatedAt = forcedAt;
  const targetName = targetIndex < competition.stages.length
    ? competition.stages[targetIndex].name
    : "全部节点完成";
  pushAudit(
    state,
    actor,
    "force_project_stage",
    "project",
    project.id,
    `${competition.title} → ${targetName}；此前${targetIndex}个节点视为完成`,
  );
  return {
    projectId: project.id,
    targetStageId: project.activeStageId,
    targetName,
    fileIdsToDelete: resetFileIds,
    approvedStageCount: targetIndex,
  };
}

function updateProjectMembers(state, openid, payload) {
  const actor = requireAdmin(state, openid);
  const project = state.projects.find(
    (item) => item.id === String(payload.projectId || ""),
  );
  if (!project) throw new DomainError("NOT_FOUND", "项目不存在");
  const competition = state.competitions.find(
    (item) => item.id === project.competitionId,
  );
  if (!competition) throw new DomainError("NOT_FOUND", "比赛不存在");
  const memberIds = Array.from(new Set(
    Array.isArray(payload.memberIds) ? payload.memberIds.map(String).filter(Boolean) : [],
  ));
  if (!memberIds.length || memberIds.length > MAX_TEAM_SIZE) {
    throw new DomainError("VALIDATION_ERROR", `项目成员需为1至${MAX_TEAM_SIZE}人`);
  }
  const members = memberIds.map((userId) => findUser(state, userId));
  if (members.some((user) => !user || user.status !== "active")) {
    throw new DomainError("VALIDATION_ERROR", "项目成员不存在或当前不可用");
  }
  memberIds.forEach((userId) => {
    const conflict = state.projects.find((item) =>
      item.id !== project.id && item.competitionId === project.competitionId &&
      item.memberIds.includes(userId),
    );
    if (conflict) {
      const user = findUser(state, userId);
      throw new DomainError(
        "ALREADY_JOINED",
        `${user ? user.nickname : "所选成员"}已通过其他项目参与本比赛`,
      );
    }
  });
  const previousIds = project.memberIds.slice();
  const removedIds = previousIds.filter((userId) => !memberIds.includes(userId));
  const addedIds = memberIds.filter((userId) => !previousIds.includes(userId));
  if (!removedIds.length && !addedIds.length) return { projectId: project.id };

  state.pointLedger = state.pointLedger.filter((entry) =>
    !(entry.projectId === project.id && removedIds.includes(entry.userId)),
  );
  project.memberIds = memberIds;
  if (memberIds.length > 1 && project.mode === "individual") {
    project.mode = "team";
    project.teamCode = createTeamCode(state);
  }
  if (project.mode === "team") {
    const requestedLeaderId = String(payload.leaderId || "");
    project.leaderId = requestedLeaderId && memberIds.includes(requestedLeaderId)
      ? requestedLeaderId
      : memberIds.includes(project.leaderId)
        ? project.leaderId
        : memberIds[0];
    if (!project.teamCode) project.teamCode = createTeamCode(state);
  }
  project.stageStates.forEach((stageState) => {
    if (stageState.status !== "approved") return;
    const stage = competition.stages.find((item) => item.id === stageState.stageId);
    if (!stage) return;
    addedIds.forEach((userId) => {
      const ledgerId = [project.id, stage.id, userId].join(":");
      if (state.pointLedger.some((entry) => entry.id === ledgerId)) return;
      state.pointLedger.push({
        id: ledgerId,
        userId,
        amount: Number(stage.weight),
        competitionId: competition.id,
        projectId: project.id,
        stageId: stage.id,
        source: competition.title,
        detail: `${stage.name}（管理员调整成员后补记）`,
        completionBasis: stageState.completionBasis || "admin_member_adjustment",
        createdAt: stageState.approvedAt || now(),
        approvedBy: actor.id,
        sourceType: "stage_member_adjustment",
      });
    });
  });
  project.updatedAt = now();
  if (addedIds.length) {
    const notice = {
      id: createId("notice"),
      title: `你已加入项目：${competition.title}`,
      content: `管理员已将你加入该比赛项目，请进入“我的项目”查看节点、材料要求与当前进度。`,
      scope: "users",
      groupId: "",
      targetUserIds: addedIds.slice(),
      recipientIds: addedIds.slice(),
      priority: "important",
      status: "published",
      attachments: [],
      publishAt: now(),
      expireAt: "",
      createdBy: actor.id,
      createdAt: now(),
      updatedAt: now(),
      revokedAt: "",
      revokedBy: "",
    };
    state.notices.push(notice);
    syncNoticeReceipts(state, notice);
  }
  pushAudit(
    state,
    actor,
    "update_project_members",
    "project",
    project.id,
    `新增${addedIds.length}人，移出${removedIds.length}人`,
  );
  return { projectId: project.id, addedCount: addedIds.length, removedCount: removedIds.length };
}

function recurringTaskDate(dateKey, recurrence, offset) {
  if (!offset || recurrence === "none") return dateKey;
  const [year, month, day] = dateKey.split("-").map(Number);
  if (recurrence === "weekly") {
    return chinaDateKey(new Date(Date.UTC(year, month - 1, day + offset * 7, 4)));
  }
  const monthIndex = month - 1 + offset;
  const targetYear = year + Math.floor(monthIndex / 12);
  const targetMonthIndex = ((monthIndex % 12) + 12) % 12;
  const lastDay = new Date(Date.UTC(targetYear, targetMonthIndex + 1, 0, 4)).getUTCDate();
  return `${targetYear}-${String(targetMonthIndex + 1).padStart(2, "0")}-${String(Math.min(day, lastDay)).padStart(2, "0")}`;
}

function saveTask(state, openid, payload) {
  const actor = requireUser(state, openid);
  const title = requireText(payload.title, "任务名称", 80);
  const description = optionalText(payload.description, "任务说明", 2000);
  const submissionRequirements = optionalText(
    payload.submissionRequirements,
    "提交内容要求",
    1000,
  );
  const dueDate = requireDateKey(payload.dueDate, "任务截止日期");
  const points = Number(payload.points || 0);
  if (!Number.isInteger(points) || points < 0 || points > 1000) {
    throw new DomainError("VALIDATION_ERROR", "任务分值需为 0 到 1000 的整数");
  }
  const existing = payload.id
    ? state.tasks.find((task) => task.id === String(payload.id))
    : null;
  if (payload.id && !existing) throw new DomainError("NOT_FOUND", "任务不存在");
  if (
    !isAdminRole(actor.role) &&
    points !== Number(existing && existing.points || 0)
  ) {
    throw new DomainError("FORBIDDEN", "仅管理员可以设置或修改任务分值");
  }
  const scope = existing
    ? existing.scope || "global"
    : String(payload.scope || "global");
  const groupId = existing
    ? existing.groupId || ""
    : String(payload.groupId || "");

  if (scope === "global") {
    if (!isAdminRole(actor.role)) {
      throw new DomainError("FORBIDDEN", "仅管理员可以发布全局任务");
    }
  } else if (scope === "group") {
    const group = findGroup(state, groupId);
    if (!group) throw new DomainError("NOT_FOUND", "任务所属小组不存在");
    if (!canManageGroupTasks(state, actor, groupId)) {
      throw new DomainError("FORBIDDEN", "仅该小组组长或管理员可以管理任务");
    }
  } else {
    throw new DomainError("VALIDATION_ERROR", "任务范围无效");
  }
  if (existing && existing.status !== "published") {
    throw new DomainError("INVALID_TASK_STATUS", "仅进行中的任务可以编辑");
  }

  const completionRule = String(payload.completionRule || "read");
  if (!TASK_COMPLETION_RULES.includes(completionRule)) {
    throw new DomainError("VALIDATION_ERROR", "任务完成规则无效");
  }
  let autoCompleteAt = "";
  if (completionRule === "auto") {
    autoCompleteAt = String(payload.autoCompleteAt || "");
    if (!autoCompleteAt || !Number.isFinite(new Date(autoCompleteAt).getTime())) {
      throw new DomainError("VALIDATION_ERROR", "请设置有效的自动完成时间");
    }
  }
  const recurrence = existing ? existing.recurrence || "none" : String(payload.recurrence || "none");
  if (!TASK_RECURRENCES.includes(recurrence)) {
    throw new DomainError("VALIDATION_ERROR", "任务重复规则无效");
  }
  const occurrenceCount = existing ? 1 : Number(payload.occurrenceCount || 1);
  const maximumOccurrences = recurrence === "weekly" ? 52 : recurrence === "monthly" ? 24 : 1;
  if (!Number.isInteger(occurrenceCount) || occurrenceCount < 1 || occurrenceCount > maximumOccurrences) {
    throw new DomainError("VALIDATION_ERROR", `重复任务最多可创建${maximumOccurrences}期`);
  }

  if (existing) {
    const ruleChanged = (existing.completionRule || "read") !== completionRule;
    const pointsChanged = Number(existing.points || 0) !== points;
    const completedRecords = state.taskCompletions.filter(
      (completion) => completion.taskId === existing.id &&
        completion.status === "completed",
    );
    const allExistingCompletions = state.taskCompletions.filter(
      (completion) => completion.taskId === existing.id,
    );
    const fileIdsToDelete = ruleChanged
      ? taskCompletionFileIds(allExistingCompletions)
      : [];
    if (ruleChanged) {
      existing.points = 0;
      completedRecords.forEach((completion) => {
        revalueTaskCompletionPoints(
          state,
          existing,
          completion,
          actor.id,
          "任务完成规则调整，撤销原任务积分",
        );
      });
    }
    existing.title = title;
    existing.description = description;
    existing.dueDate = dueDate;
    existing.completionRule = completionRule;
    existing.submissionRequirements = ["submission", "review"].includes(
      completionRule,
    ) ? submissionRequirements : "";
    existing.autoCompleteAt = autoCompleteAt;
    existing.points = points;
    existing.recurrence = existing.recurrence || "none";
    existing.updatedAt = now();
    if (ruleChanged) {
      state.taskCompletions = state.taskCompletions.filter(
        (completion) => completion.taskId !== existing.id,
      );
    } else if (pointsChanged) {
      completedRecords.forEach((completion) => {
        revalueTaskCompletionPoints(state, existing, completion, actor.id);
      });
    }
    pushAudit(state, actor, "update_task", "task", existing.id, title);
    return { taskId: existing.id, fileIdsToDelete };
  }
  const task = {
    id: createId("task"),
    title,
    description,
    dueDate,
    scope,
    groupId: scope === "group" ? groupId : "",
    recipientIds: scope === "group"
      ? findGroup(state, groupId).memberIds.filter((userId) => {
          const user = findUser(state, userId);
          return user && user.status === "active";
        })
      : state.users.filter((user) => user.status === "active").map((user) => user.id),
    status: "published",
    completionRule,
    submissionRequirements: ["submission", "review"].includes(completionRule)
      ? submissionRequirements
      : "",
    autoCompleteAt,
    points,
    recurrence,
    seriesId: recurrence === "none" ? "" : createId("task-series"),
    seriesIndex: 0,
    createdBy: actor.id,
    createdAt: now(),
  };
  const createdTasks = [task];
  const originalDueAt = new Date(`${dueDate}T00:00:00+08:00`).getTime();
  const autoOffsetMs = autoCompleteAt
    ? new Date(autoCompleteAt).getTime() - originalDueAt
    : 0;
  for (let index = 1; index < occurrenceCount; index += 1) {
    const occurrenceDueDate = recurringTaskDate(dueDate, recurrence, index);
    const occurrenceDueAt = new Date(`${occurrenceDueDate}T00:00:00+08:00`).getTime();
    createdTasks.push(Object.assign({}, clone(task), {
      id: createId("task"),
      dueDate: occurrenceDueDate,
      autoCompleteAt: autoCompleteAt
        ? new Date(occurrenceDueAt + autoOffsetMs).toISOString()
        : "",
      seriesIndex: index,
      createdAt: now(),
    }));
  }
  state.tasks.unshift(...createdTasks.slice().reverse());
  pushAudit(
    state,
    actor,
    "create_task",
    "task",
    task.id,
    `${title}${createdTasks.length > 1 ? `；共${createdTasks.length}期` : ""}`,
  );
  return { taskId: task.id, taskIds: createdTasks.map((item) => item.id) };
}

function changeTaskStatus(state, openid, payload) {
  const actor = requireUser(state, openid);
  const taskId = String(payload.taskId || "");
  const targetStatus = String(payload.status || "");
  const task = state.tasks.find((item) => item.id === taskId);
  if (!task || !canManageTask(state, actor, task)) {
    throw new DomainError("FORBIDDEN", "你无权管理该任务");
  }
  if (!["closed", "withdrawn"].includes(targetStatus)) {
    throw new DomainError("VALIDATION_ERROR", "任务状态操作无效");
  }
  const currentStatus = task.status || "published";
  if (currentStatus === "withdrawn") {
    throw new DomainError("INVALID_TASK_STATUS", "任务已经撤销");
  }
  if (targetStatus === "closed" && currentStatus !== "published") {
    throw new DomainError("INVALID_TASK_STATUS", "仅进行中的任务可以关闭");
  }

  const changedAt = now();
  let affectedUserCount = 0;
  let completionRecordCount = 0;
  let reversedPoints = 0;

  if (targetStatus === "withdrawn") {
    const completions = state.taskCompletions.filter(
      (completion) => completion.taskId === task.id,
    );
    const affectedUserIds = new Set(
      completions.map((completion) => completion.userId).filter(Boolean),
    );
    const configuredPoints = Number(task.points || 0);
    task.points = 0;
    completions.forEach((completion) => {
      const difference = revalueTaskCompletionPoints(
        state,
        task,
        completion,
        actor.id,
        "任务已撤销，冲销原任务积分",
      );
      reversedPoints += Math.max(0, -difference);
    });
    task.points = configuredPoints;
    affectedUserCount = affectedUserIds.size;
    completionRecordCount = completions.length;
    task.withdrawnAt = changedAt;
    task.withdrawnBy = actor.id;
  } else {
    task.closedAt = changedAt;
    task.closedBy = actor.id;
  }

  task.status = targetStatus;
  task.updatedAt = changedAt;
  pushAudit(
    state,
    actor,
    targetStatus === "closed" ? "close_task" : "withdraw_task",
    "task",
    task.id,
    targetStatus === "closed"
      ? task.title
      : `${affectedUserCount}人，冲销${reversedPoints}分`,
  );
  return {
    taskId: task.id,
    status: task.status,
    affectedUserCount,
    completionRecordCount,
    reversedPoints,
  };
}

function deleteTask(state, openid, payload) {
  const actor = requireAdmin(state, openid);
  const taskId = String(payload.taskId || "");
  const task = state.tasks.find((item) => item.id === taskId);
  if (!task) throw new DomainError("NOT_FOUND", "任务不存在");
  if (task.status !== "withdrawn") {
    throw new DomainError(
      "INVALID_TASK_STATUS",
      "请先撤销任务，再执行永久删除",
    );
  }

  const completions = state.taskCompletions.filter(
    (completion) => completion.taskId === taskId,
  );
  const affectedUserCount = new Set(
    completions.map((completion) => completion.userId).filter(Boolean),
  ).size;
  const pointLedgerRecordCount = state.pointLedger.filter(
    (entry) => entry.taskId === taskId,
  ).length;
  const auditRecordCount = state.auditLogs.filter(
    (entry) => entry.targetType === "task" && entry.targetId === taskId,
  ).length;
  const fileIdsToDelete = taskCompletionFileIds(completions);

  state.tasks = state.tasks.filter((item) => item.id !== taskId);
  state.taskCompletions = state.taskCompletions.filter(
    (completion) => completion.taskId !== taskId,
  );
  state.pointLedger = state.pointLedger.filter(
    (entry) => entry.taskId !== taskId,
  );
  pushAudit(
    state,
    actor,
    "delete_task_permanently",
    "task",
    taskId,
    `${task.title}；${affectedUserCount}人，${completions.length}条完成记录，${pointLedgerRecordCount}条积分流水`,
  );

  return {
    taskId,
    affectedUserCount,
    completionRecordCount: completions.length,
    pointLedgerRecordCount,
    auditRecordCount,
    fileIdsToDelete,
  };
}

function requireAccessibleTask(state, openid, taskId) {
  const user = requireUser(state, openid);
  const normalizedTaskId = String(taskId || "");
  const task = state.tasks.find((item) => item.id === normalizedTaskId);
  if (!task || !canAccessTask(state, user, task)) {
    throw new DomainError("NOT_FOUND", "任务不存在或你无权访问");
  }
  return { user, task };
}

function requireActiveTask(task) {
  if (!task || task.status !== "published") {
    throw new DomainError(
      "INVALID_TASK_STATUS",
      task && task.status === "closed"
        ? "任务已关闭，不能继续操作"
        : "任务已撤销，不能继续操作",
    );
  }
}

function upsertTaskCompletion(state, task, user, values) {
  let completion = state.taskCompletions.find(
    (item) => item.taskId === task.id && item.userId === user.id,
  );
  if (!completion) {
    completion = {
      id: createId("task-completion"),
      taskId: task.id,
      userId: user.id,
      materials: [],
      note: "",
      reviewComment: "",
      reviewHistory: [],
      createdAt: now(),
    };
    state.taskCompletions.push(completion);
  }
  Object.assign(completion, values, { updatedAt: now() });
  return completion;
}

function confirmTaskRead(state, openid, payload) {
  const context = requireAccessibleTask(state, openid, payload.taskId);
  const { user, task } = context;
  requireActiveTask(task);
  if ((task.completionRule || "read") !== "read") {
    throw new DomainError("INVALID_TASK_RULE", "该任务不能通过阅读确认完成");
  }
  const completedAt = now();
  const completion = upsertTaskCompletion(state, task, user, {
    status: "completed",
    readAt: completedAt,
    completedAt,
    materials: [],
    note: "",
  });
  revalueTaskCompletionPoints(state, task, completion, user.id);
  pushAudit(state, user, "confirm_task_read", "task", task.id, "");
  return { taskId: task.id, completionId: completion.id, completed: true };
}

function normalizeTaskMaterials(user, rawMaterials) {
  const materials = Array.isArray(rawMaterials) ? rawMaterials : [];
  if (!materials.length) {
    throw new DomainError("VALIDATION_ERROR", "请至少提交一份材料");
  }
  if (materials.length > MAX_TASK_FILES) {
    throw new DomainError(
      "VALIDATION_ERROR",
      `每次最多提交 ${MAX_TASK_FILES} 份材料`,
    );
  }
  return materials.map((material, index) => {
    const fileName = requireText(material && material.fileName, `第 ${index + 1} 份文件名`, 200);
    const fileId = String(material && material.fileId || "");
    const cloudPath = String(material && material.cloudPath || "");
    const fileSize = Number(material && material.fileSize || 0);
    if (!fileId.startsWith("cloud://")) {
      throw new DomainError("VALIDATION_ERROR", `第 ${index + 1} 份材料尚未上传到云存储`);
    }
    if (!cloudPath.startsWith(`lab-task-submissions/${user.id}/`)) {
      throw new DomainError("VALIDATION_ERROR", `第 ${index + 1} 份材料存储路径无效`);
    }
    if (!fileId.endsWith(`/${cloudPath}`)) {
      throw new DomainError("VALIDATION_ERROR", `第 ${index + 1} 份材料文件标识无效`);
    }
    if (!Number.isFinite(fileSize) || fileSize < 0 || fileSize > MAX_FILE_SIZE) {
      throw new DomainError("VALIDATION_ERROR", "单份材料大小不能超过20MB");
    }
    return { fileName, fileId, cloudPath, fileSize };
  });
}

function submitTask(state, openid, payload) {
  const context = requireAccessibleTask(state, openid, payload.taskId);
  const { user, task } = context;
  requireActiveTask(task);
  if (!["submission", "review"].includes(task.completionRule)) {
    throw new DomainError("INVALID_TASK_RULE", "该任务不需要提交材料");
  }
  const materials = normalizeTaskMaterials(user, payload.materials);
  const note = optionalText(payload.note, "提交说明", 1000);
  const submittedAt = now();
  const needsReview = task.completionRule === "review";
  const previousCompletion = state.taskCompletions.find(
    (item) => item.taskId === task.id && item.userId === user.id,
  );
  const previousFileIds = taskCompletionFileIds(previousCompletion ? [previousCompletion] : []);
  const completion = upsertTaskCompletion(state, task, user, {
    status: needsReview ? "pending_review" : "completed",
    materials,
    note,
    submittedAt,
    completedAt: needsReview ? "" : submittedAt,
    reviewComment: "",
    reviewedAt: "",
    reviewedBy: "",
  });
  if (!needsReview) {
    revalueTaskCompletionPoints(state, task, completion, user.id);
  }
  pushAudit(state, user, "submit_task", "task", task.id, String(materials.length));
  return {
    taskId: task.id,
    completionId: completion.id,
    status: completion.status,
    fileIdsToDelete: previousFileIds.filter(
      (fileId) => !materials.some((material) => material.fileId === fileId),
    ),
  };
}

function reviewTaskSubmission(state, openid, payload) {
  const actor = requireUser(state, openid);
  const taskId = String(payload.taskId || "");
  const targetUserId = String(payload.userId || "");
  const task = state.tasks.find((item) => item.id === taskId);
  if (!task || !canManageTask(state, actor, task)) {
    throw new DomainError("FORBIDDEN", "你无权审核该任务");
  }
  if (task.status === "withdrawn") {
    throw new DomainError("INVALID_TASK_STATUS", "任务已撤销，不能继续审核");
  }
  if (task.completionRule !== "review") {
    throw new DomainError("INVALID_TASK_RULE", "该任务不需要审核");
  }
  const completion = state.taskCompletions.find(
    (item) => item.taskId === taskId && item.userId === targetUserId,
  );
  if (!completion || completion.status !== "pending_review") {
    throw new DomainError("INVALID_TASK_STATUS", "当前没有待审核的任务材料");
  }
  const reviewAction = String(payload.reviewAction || "");
  if (!["approve", "reject"].includes(reviewAction)) {
    throw new DomainError("VALIDATION_ERROR", "审核操作无效");
  }
  const comment = optionalText(payload.comment, "审核批注", 1000);
  if (reviewAction === "reject" && !comment) {
    throw new DomainError("VALIDATION_ERROR", "驳回时请填写修改意见");
  }
  const reviewedAt = now();
  completion.status = reviewAction === "approve" ? "completed" : "rejected";
  completion.completedAt = reviewAction === "approve" ? reviewedAt : "";
  completion.reviewComment = comment;
  completion.reviewedAt = reviewedAt;
  completion.reviewedBy = actor.id;
  completion.updatedAt = reviewedAt;
  completion.reviewHistory = completion.reviewHistory || [];
  completion.reviewHistory.push({
    action: reviewAction,
    comment,
    reviewedAt,
    reviewedBy: actor.id,
  });
  completion.reviewHistory = completion.reviewHistory.slice(-MAX_REVIEW_HISTORY);
  if (reviewAction === "approve") {
    revalueTaskCompletionPoints(state, task, completion, actor.id);
  }
  pushAudit(
    state,
    actor,
    reviewAction === "approve" ? "approve_task_submission" : "reject_task_submission",
    "task",
    task.id,
    targetUserId,
  );
  return { taskId, userId: targetUserId, status: completion.status };
}

function toggleTask(state, openid, payload) {
  const context = requireAccessibleTask(state, openid, payload.taskId);
  const { user, task } = context;
  requireActiveTask(task);
  if ((task.completionRule || "read") !== "read") {
    throw new DomainError("INVALID_TASK_RULE", "请进入任务详情按要求完成");
  }
  const taskId = task.id;
  const index = state.taskCompletions.findIndex(
    (item) => item.taskId === taskId && item.userId === user.id,
  );
  if (index >= 0) {
    const completion = state.taskCompletions[index];
    if (completion.status === "completed") {
      const originalPoints = Number(task.points || 0);
      task.points = 0;
      revalueTaskCompletionPoints(
        state,
        task,
        completion,
        user.id,
        "重新打开任务，撤销原任务积分",
      );
      task.points = originalPoints;
    }
    state.taskCompletions.splice(index, 1);
    pushAudit(state, user, "reopen_task", "task", taskId, "");
    return { taskId, completed: false };
  }
  const completedAt = now();
  const completion = {
    id: createId("task-completion"),
    taskId,
    userId: user.id,
    status: "completed",
    materials: [],
    note: "",
    readAt: completedAt,
    completedAt,
    createdAt: completedAt,
    updatedAt: completedAt,
  };
  state.taskCompletions.push(completion);
  revalueTaskCompletionPoints(state, task, completion, user.id);
  pushAudit(state, user, "complete_task", "task", taskId, "");
  return { taskId, completed: true };
}

function getTaskSubmissions(state, openid, taskId) {
  const next = ensureState(state);
  const actor = requireUser(next, openid);
  const task = next.tasks.find((item) => item.id === String(taskId || ""));
  if (!task || !canManageTask(next, actor, task)) {
    throw new DomainError("FORBIDDEN", "你无权查看该任务的提交记录");
  }
  return next.taskCompletions
    .filter((completion) => completion.taskId === task.id)
    .map((completion) => {
      const user = findUser(next, completion.userId);
      return Object.assign(clone(completion), {
        userName: user ? user.nickname : "未知成员",
        userAvatarUrl: user ? user.avatarUrl || "" : "",
      });
    })
    .sort((a, b) => String(b.updatedAt || b.submittedAt || b.completedAt || "")
      .localeCompare(String(a.updatedAt || a.submittedAt || a.completedAt || "")));
}

function getTaskMaterial(state, openid, taskId, targetUserId, fileId) {
  const next = ensureState(state);
  const actor = requireUser(next, openid);
  const task = next.tasks.find((item) => item.id === String(taskId || ""));
  if (!task || (!canAccessTask(next, actor, task) && !canManageTask(next, actor, task))) {
    throw new DomainError("NOT_FOUND", "任务不存在或你无权访问");
  }
  const ownerId = String(targetUserId || actor.id);
  if (ownerId !== actor.id && !canManageTask(next, actor, task)) {
    throw new DomainError("FORBIDDEN", "你无权查看该成员的任务材料");
  }
  const completion = taskCompletionForUser(next, task, ownerId);
  const material = completion && (completion.materials || []).find(
    (item) => item.fileId === String(fileId || ""),
  );
  if (!material || !material.fileId) {
    throw new DomainError("NOT_FOUND", "任务材料不存在");
  }
  return clone(material);
}

function normalizeAttendanceRule(state, actor, payload, existing) {
  if (existing && !canManageAttendanceRule(state, actor, existing)) {
    throw new DomainError("FORBIDDEN", "无权修改这条打卡规则");
  }
  const name = requireText(payload.name, "打卡规则名称", 40);
  const scope = String(payload.scope || "global");
  const groupId = scope === "group" ? String(payload.groupId || "") : "";
  if (!["global", "group"].includes(scope)) {
    throw new DomainError("VALIDATION_ERROR", "打卡规则范围无效");
  }
  if (scope === "global" && !isAdminRole(actor.role)) {
    throw new DomainError("FORBIDDEN", "仅管理员可以配置全局打卡规则");
  }
  const group = groupId ? findGroup(state, groupId) : null;
  if (scope === "group" && !group) {
    throw new DomainError("NOT_FOUND", "打卡小组不存在");
  }
  if (scope === "group" && !isAdminRole(actor.role) &&
      !isGroupLeader(state, actor.id, groupId)) {
    throw new DomainError("FORBIDDEN", "仅本小组组长可以配置小组打卡规则");
  }

  const rawSlots = Array.isArray(payload.timeSlots) && payload.timeSlots.length
    ? payload.timeSlots
    : [{
      id: "",
      name: "默认时段",
      startTime: payload.startTime,
      endTime: payload.endTime,
      flexMinutes: payload.flexMinutes,
    }];
  if (rawSlots.length > 12) {
    throw new DomainError("VALIDATION_ERROR", "每条规则最多配置 12 个打卡时段");
  }
  const timeSlots = rawSlots.map((rawSlot, index) => {
    const startTime = String(rawSlot.startTime || "");
    const endTime = String(rawSlot.endTime || "");
    if (!validTime(startTime) || !validTime(endTime) || endTime <= startTime) {
      throw new DomainError(
        "VALIDATION_ERROR",
        `第 ${index + 1} 个时段的开始和结束时间无效`,
      );
    }
    const flexMinutes = Number(rawSlot.flexMinutes || 0);
    if (!Number.isInteger(flexMinutes) || flexMinutes < 0 || flexMinutes > 240) {
      throw new DomainError(
        "VALIDATION_ERROR",
        `第 ${index + 1} 个时段的弹性时间需为 0 到 240 分钟`,
      );
    }
    return {
      id: String(rawSlot.id || createId("attendance-slot")),
      name: requireText(rawSlot.name || `时段${index + 1}`, "时段名称", 20),
      startTime,
      endTime,
      flexMinutes,
    };
  });
  const weekdays = Array.from(new Set(
    (Array.isArray(payload.weekdays) ? payload.weekdays : [0, 1, 2, 3, 4, 5, 6])
      .map(Number)
      .filter((day) => Number.isInteger(day) && day >= 0 && day <= 6),
  ));
  if (!weekdays.length) {
    throw new DomainError("VALIDATION_ERROR", "请至少选择一个适用星期");
  }

  const hasLatitude = payload.latitude !== "" && payload.latitude !== null &&
    payload.latitude !== undefined;
  const hasLongitude = payload.longitude !== "" && payload.longitude !== null &&
    payload.longitude !== undefined;
  if (hasLatitude !== hasLongitude) {
    throw new DomainError("VALIDATION_ERROR", "请同时设置经纬度，或留空表示不限位置");
  }
  let latitude = null;
  let longitude = null;
  let radiusMeters = 0;
  if (hasLatitude && hasLongitude) {
    latitude = Number(payload.latitude);
    longitude = Number(payload.longitude);
    radiusMeters = Number(payload.radiusMeters || 0);
    if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
        !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
      throw new DomainError("VALIDATION_ERROR", "经纬度格式无效");
    }
    if (!Number.isFinite(radiusMeters) || radiusMeters <= 0 || radiusMeters > 100000) {
      throw new DomainError("VALIDATION_ERROR", "打卡半径需为 1 到 100000 米");
    }
    radiusMeters = Math.round(radiusMeters);
  }

  return {
    name,
    scope,
    groupId,
    latitude,
    longitude,
    radiusMeters,
    startTime: timeSlots[0].startTime,
    endTime: timeSlots[0].endTime,
    flexMinutes: timeSlots[0].flexMinutes,
    timeSlots,
    weekdays,
    enabled: payload.enabled !== false,
  };
}

function saveAttendanceRule(state, openid, payload) {
  const actor = requireUser(state, openid);
  const existing = payload.id
    ? state.attendanceRules.find((rule) => rule.id === String(payload.id))
    : null;
  if (payload.id && !existing) throw new DomainError("NOT_FOUND", "打卡规则不存在");
  const nextRule = normalizeAttendanceRule(state, actor, payload, existing);
  if (existing) {
    Object.assign(existing, nextRule, { updatedAt: now() });
    pushAudit(state, actor, "update_attendance_rule", "attendance_rule", existing.id, existing.name);
    return { ruleId: existing.id };
  }
  const createdAt = now();
  const rule = Object.assign(nextRule, {
    id: createId("attendance-rule"),
    createdBy: actor.id,
    createdAt,
    updatedAt: createdAt,
  });
  state.attendanceRules.unshift(rule);
  pushAudit(state, actor, "create_attendance_rule", "attendance_rule", rule.id, rule.name);
  return { ruleId: rule.id };
}

function deleteAttendanceRule(state, openid, payload) {
  const actor = requireUser(state, openid);
  const index = state.attendanceRules.findIndex(
    (rule) => rule.id === String(payload.ruleId || ""),
  );
  if (index < 0) throw new DomainError("NOT_FOUND", "打卡规则不存在");
  const rule = state.attendanceRules[index];
  if (!canManageAttendanceRule(state, actor, rule)) {
    throw new DomainError("FORBIDDEN", "无权删除这条打卡规则");
  }
  state.attendanceRules.splice(index, 1);
  pushAudit(state, actor, "delete_attendance_rule", "attendance_rule", rule.id, rule.name);
  return { ruleId: rule.id };
}

function resetActiveAttendanceRecords(state, openid, payload) {
  const actor = requireAdmin(state, openid);
  const userIds = Array.from(new Set(
    (Array.isArray(payload.userIds) ? payload.userIds : [])
      .map((userId) => String(userId || "").trim())
      .filter(Boolean),
  ));
  if (!userIds.length || userIds.length > 50) {
    throw new DomainError("VALIDATION_ERROR", "请选择 1 到 50 名需要重置打卡状态的成员");
  }
  const users = userIds.map((userId) => {
    const user = findUser(state, userId);
    if (!user) throw new DomainError("NOT_FOUND", "需要重置的成员不存在");
    return user;
  });
  const targetIds = new Set(userIds);
  const removedByUserId = new Map(userIds.map((userId) => [userId, 0]));
  state.attendanceRecords = state.attendanceRecords.filter((record) => {
    const shouldRemove = targetIds.has(record.userId) && record.status === "active";
    if (shouldRemove) {
      removedByUserId.set(record.userId, Number(removedByUserId.get(record.userId) || 0) + 1);
    }
    return !shouldRemove;
  });
  const affectedUsers = users.map((user) => ({
    userId: user.id,
    nickname: user.nickname,
    removedCount: Number(removedByUserId.get(user.id) || 0),
  }));
  affectedUsers.forEach((item) => {
    pushAudit(
      state,
      actor,
      "reset_active_attendance",
      "attendance",
      item.userId,
      `${item.nickname}：清除 ${item.removedCount} 条进行中打卡`,
    );
  });
  return {
    removedCount: affectedUsers.reduce((sum, item) => sum + item.removedCount, 0),
    affectedUsers,
  };
}

function checkLocationForRule(rule, payload) {
  if (!Number.isFinite(rule.latitude) || !Number.isFinite(rule.longitude)) {
    return { ok: true, distance: 0 };
  }
  const latitude = Number(payload.latitude);
  const longitude = Number(payload.longitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    return { ok: false, missing: true, distance: 0 };
  }
  const distance = distanceMeters(latitude, longitude, rule.latitude, rule.longitude);
  return { ok: distance <= Number(rule.radiusMeters || 0), distance };
}

function clockIn(state, openid, payload) {
  const user = requireUser(state, openid);
  const checkedAt = now();
  const checkedAtMs = new Date(checkedAt).getTime();
  cleanupActiveAttendanceRecords(state, { referenceTime: checkedAtMs });
  const availableSlots = availableAttendanceSlots(state, user, checkedAtMs);
  if (!availableSlots.length) {
    throw new DomainError("OUTSIDE_ATTENDANCE_WINDOW", "当前不在任何可打卡时段内");
  }
  const alreadyActive = state.attendanceRecords.some((record) =>
    record.userId === user.id && record.status === "active" &&
    checkedAtMs < attendanceRecordCleanupAt(state, record),
  );
  if (alreadyActive) {
    throw new DomainError("ALREADY_CLOCKED_IN", "当前已有进行中的打卡，请先下班");
  }

  const matched = [];
  let locationRestricted = false;
  let locationMissing = false;
  availableSlots.forEach(({ rule, slot, window, dateKey }) => {
    const location = checkLocationForRule(rule, payload);
    if (!location.ok) {
      locationMissing = locationMissing || Boolean(location.missing);
      locationRestricted = true;
      return;
    }
    matched.push({ rule, slot, window, dateKey, location });
  });
  if (!matched.length) {
    if (locationMissing) {
      throw new DomainError("LOCATION_REQUIRED", "请授权当前位置后再打卡");
    }
    if (locationRestricted) {
      throw new DomainError("LOCATION_OUT_OF_RANGE", "当前位置不在任何打卡范围内");
    }
    throw new DomainError("OUTSIDE_ATTENDANCE_WINDOW", "当前没有可用的打卡规则");
  }
  if (locationMissing && matched.length < availableSlots.length) {
    throw new DomainError("LOCATION_REQUIRED", "部分适用规则需要当前位置，请授权后再打卡");
  }

  const sessionId = createId("attendance-session");
  matched.forEach(({ rule, slot, window, dateKey, location }) => {
    state.attendanceRecords.push({
      id: createId("attendance"),
      userId: user.id,
      ruleId: rule.id,
      ruleName: rule.name,
      slotId: slot.id,
      slotName: slot.name,
      sessionId,
      scope: rule.scope,
      groupId: rule.groupId || "",
      date: dateKey,
      status: "active",
      checkInAt: checkedAt,
      checkOutAt: "",
      scheduledStartAt: window.startAt,
      scheduledEndAt: window.endAt,
      flexMinutes: Number(slot.flexMinutes || 0),
      cleanupAt: window.cleanupAt,
      latitude: Number.isFinite(Number(payload.latitude)) ? Number(payload.latitude) : null,
      longitude: Number.isFinite(Number(payload.longitude)) ? Number(payload.longitude) : null,
      accuracy: Number(payload.accuracy || 0),
      distanceMeters: Math.round(location.distance || 0),
      createdAt: checkedAt,
    });
  });
  const ruleNames = matched.map((item) => `${item.rule.name}·${item.slot.name}`);
  pushAudit(state, user, "clock_in", "attendance", user.id, ruleNames.join("、"));
  return { ruleNames };
}

function clockOut(state, openid) {
  const user = requireUser(state, openid);
  const checkedAt = now();
  cleanupActiveAttendanceRecords(state, { referenceTime: checkedAt });
  const activeRecords = state.attendanceRecords.filter((record) =>
    record.userId === user.id && record.status === "active",
  );
  if (!activeRecords.length) {
    throw new DomainError("NO_ACTIVE_ATTENDANCE", "当前没有进行中的打卡");
  }
  activeRecords.forEach((record) => {
    record.status = "completed";
    const scheduledEndAt = Number(record.scheduledEndAt || 0);
    record.checkOutAt = scheduledEndAt && scheduledEndAt < new Date(checkedAt).getTime()
      ? new Date(scheduledEndAt).toISOString()
      : checkedAt;
    record.updatedAt = checkedAt;
  });
  pushAudit(state, user, "clock_out", "attendance", user.id, String(activeRecords.length));
  return {
    recordCount: activeRecords.length,
    todayMinutes: attendanceMinutes(state, user.id, chinaDateKey(checkedAt)),
  };
}

function petWalletForUser(state, user) {
  const settled = Object.assign({}, state, {
    attendanceRecords: state.attendanceRecords.filter(record => record.status !== "active" && record.date <= today()),
    attendanceAdjustments: state.attendanceAdjustments.filter(item => item.date <= today()),
  });
  const minutes = Array.from(attendanceMinutesIndex(settled, { userIds: [user.id] }).get(user.id).values())
    .reduce((sum, value) => sum + value, 0);
  return pets.wallet(state, user.id, { points: pointsForUser(state, user.id), minutes });
}

function getPetState(state, openid, supportsPools = true) {
  const next = ensureState(state);
  const user = requireUser(next, openid);
  settleAutomaticTasks(next);
  return pets.getState(next, user, petWalletForUser(next, user).historical, supportsPools);
}

function getPetTransactions(state, openid, payload) {
  const next = ensureState(state);
  return pets.transactions(next, requireUser(next, openid), payload || {});
}

function petMutation(state, openid, action, payload) {
  const user = requireUser(state, openid);
  settleAutomaticTasks(state);
  const earnings = petWalletForUser(state, user).historical;
  const operations = { claimStarterPet: pets.claimStarter, drawPet: pets.draw,
    careForPet: pets.care, setPetDisplay: pets.setDisplay };
  const result = operations[action](state, user, payload, earnings);
  pushAudit(state, user, action, "pet", result.petId || "", action);
  return result;
}

function dispatchMutation(state, openid, unionid, action, payload) {
  const next = ensureState(state);
  const data = payload || {};
  let result;
  switch (action) {
    case "claimStarterPet":
    case "drawPet":
    case "careForPet":
    case "setPetDisplay":
      result = petMutation(next, openid, action, data);
      break;
    case "login":
      result = login(next, openid, unionid, data);
      break;
    case "registerAndroidPasswordMember":
      result = registerAndroidPasswordMember(next, openid, data);
      break;
    case "updateProfile":
      result = updateProfile(next, openid, data);
      break;
    case "setUserRole":
      result = setUserRole(next, openid, data);
      break;
    case "setUserStatus":
      result = setUserStatus(next, openid, data);
      break;
    case "deletePendingUser":
      result = deletePendingUser(next, openid, data);
      break;
    case "saveNotice":
      result = saveNotice(next, openid, data);
      break;
    case "revokeNotice":
      result = revokeNotice(next, openid, data);
      break;
    case "markNoticeRead":
      result = markNoticeRead(next, openid, data);
      break;
    case "adjustUserPoints":
      result = adjustUserPoints(next, openid, data);
      break;
    case "createGroup":
      result = createGroup(next, openid, data);
      break;
    case "updateGroup":
      result = updateGroup(next, openid, data);
      break;
    case "deleteGroup":
      result = deleteGroup(next, openid, data);
      break;
    case "assignGroupMember":
      result = assignGroupMember(next, openid, data);
      break;
    case "setGroupLeader":
      result = setGroupLeader(next, openid, data);
      break;
    case "applyToGroup":
      result = applyToGroup(next, openid, data);
      break;
    case "reviewGroupApplication":
      result = reviewGroupApplication(next, openid, data);
      break;
    case "saveCompetition":
      result = saveCompetition(next, openid, data);
      break;
    case "deleteCompetition":
      result = deleteCompetition(next, openid, data);
      break;
    case "saveAttendanceRule":
      result = saveAttendanceRule(next, openid, data);
      break;
    case "deleteAttendanceRule":
      result = deleteAttendanceRule(next, openid, data);
      break;
    case "resetActiveAttendanceRecords":
      result = resetActiveAttendanceRecords(next, openid, data);
      break;
    case "adjustAttendance":
      result = adjustAttendance(next, openid, data);
      break;
    case "resolveAttendanceAnomaly":
      result = resolveAttendanceAnomaly(next, openid, data);
      break;
    case "recordAttendanceExport":
      result = recordAttendanceExport(next, openid, data);
      break;
    case "clockIn":
      result = clockIn(next, openid, data);
      break;
    case "clockOut":
      result = clockOut(next, openid, data);
      break;
    case "joinCompetitionIndividually":
      result = joinIndividually(next, openid, data);
      break;
    case "createCompetitionTeam":
      result = createTeam(next, openid, data);
      break;
    case "convertIndividualToTeam":
      result = convertIndividualToTeam(next, openid, data);
      break;
    case "joinCompetitionTeam":
      result = joinTeam(next, openid, data);
      break;
    case "createDirectTeamInvite":
      result = createDirectTeamInvite(next, openid, data);
      break;
    case "createTeamShareInvite":
      result = createTeamShareInvite(next, openid, data);
      break;
    case "acceptTeamInvite":
      result = acceptTeamInvite(next, openid, data);
      break;
    case "declineTeamInvite":
      result = declineTeamInvite(next, openid, data);
      break;
    case "leaveCompetitionTeam":
      result = leaveTeam(next, openid, data);
      break;
    case "dissolveTeam":
      result = dissolveTeam(next, openid, data);
      break;
    case "forceProjectStage":
      result = forceProjectStage(next, openid, data);
      break;
    case "updateProjectMembers":
      result = updateProjectMembers(next, openid, data);
      break;
    case "submitStage":
      result = submitStage(next, openid, data);
      break;
    case "requestStageOfflineApproval":
      result = requestStageOfflineApproval(next, openid, data);
      break;
    case "reviewStage":
      result = reviewStage(next, openid, data);
      break;
    case "saveTask":
      result = saveTask(next, openid, data);
      break;
    case "changeTaskStatus":
      result = changeTaskStatus(next, openid, data);
      break;
    case "deleteTask":
      result = deleteTask(next, openid, data);
      break;
    case "confirmTaskRead":
      result = confirmTaskRead(next, openid, data);
      break;
    case "submitTask":
      result = submitTask(next, openid, data);
      break;
    case "reviewTaskSubmission":
      result = reviewTaskSubmission(next, openid, data);
      break;
    case "toggleTaskCompletion":
      result = toggleTask(next, openid, data);
      break;
    default:
      throw new DomainError("UNKNOWN_ACTION", "不支持的云端操作");
  }
  settleAutomaticTasks(next);
  next.updatedAt = now();
  return { state: next, result };
}

function getSession(state, openid) {
  const next = ensureState(state);
  const user = findUserByOpenid(next, openid);
  if (!user) {
    return {
      needsProfile: true,
      snapshot: createPublicSnapshot(next),
    };
  }
  return {
    needsProfile: false,
    needsApproval: user.status === "pending",
    membershipStatus: user.status,
    snapshot: createSnapshot(next, openid),
  };
}

function getMaterial(state, openid, projectId, stageId) {
  const next = ensureState(state);
  const user = requireUser(next, openid);
  const project = next.projects.find((item) => item.id === projectId);
  if (!project) throw new DomainError("NOT_FOUND", "项目不存在");
  if (!isAdminRole(user.role) && !project.memberIds.includes(user.id)) {
    throw new DomainError("FORBIDDEN", "无权查看该项目材料");
  }
  const stageState = project.stageStates.find(
    (item) => item.stageId === stageId,
  );
  const material = stageState && stageState.material;
  if (!material || !material.fileId) {
    throw new DomainError("NOT_FOUND", "当前节点没有云端文件");
  }
  return clone(material);
}

module.exports = {
  ACTIVE_ATTENDANCE_PURGE_VERSION,
  DomainError,
  ROLES,
  SCHEMA_VERSION,
  PET_SCHEMA_VERSION: pets.PET_SCHEMA_VERSION,
  SUPER_ADMIN_NICKNAME,
  PASSWORD_MEMBER_PREFIX,
  isPasswordMember,
  TASK_COMPLETION_RULES,
  TASK_STATUSES,
  USER_STATUSES,
  createInitialState,
  createSnapshot,
  createPublicSnapshot,
  dispatchMutation,
  competitionDeletionImpact,
  cleanupActiveAttendanceRecords,
  ensureState,
  findUserByOpenid,
  getMaterial,
  getOrphanUploadFileIds,
  getTaskMaterial,
  getTaskSubmissions,
  getSession,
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
  settleAutomaticTasks,
  findGroup,
  findGroupForUser,
  isGroupLeader,
};
