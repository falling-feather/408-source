const SUPER_ADMIN_NICKNAME = "落入白川的羽";

const ROLES = {
  SUPER_ADMIN: "super_admin",
  ADMIN: "admin",
  MEMBER: "member",
};

const SCHEMA_VERSION = 11;
const ACTIVE_ATTENDANCE_PURGE_VERSION = 1;
const MAX_TEAM_SIZE = 20;
const MAX_FILE_SIZE = 20 * 1024 * 1024;
const MAX_AUDIT_LOGS = 500;
const MAX_TASK_FILES = 6;
const TASK_COMPLETION_RULES = ["read", "submission", "auto", "review"];

class DomainError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "DomainError";
    this.code = code;
  }
}

function clone(value) {
  if (value === undefined || value === null) return value;
  return JSON.parse(JSON.stringify(value));
}

function now() {
  return new Date().toISOString();
}

function today() {
  return now().slice(0, 10);
}

function createId(prefix) {
  return [
    prefix,
    Date.now().toString(36),
    Math.random().toString(36).slice(2, 10),
  ].join("-");
}

function createInitialState() {
  return {
    schemaVersion: SCHEMA_VERSION,
    version: 0,
    settings: {
      superAdminOpenid: "",
      activeAttendancePurgeVersion: ACTIVE_ATTENDANCE_PURGE_VERSION,
    },
    users: [],
    groups: [],
    groupApplications: [],
    competitions: [],
    projects: [],
    tasks: [],
    taskCompletions: [],
    pointLedger: [],
    attendanceRules: [],
    attendanceRecords: [],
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
  next.auditLogs = Array.isArray(next.auditLogs) ? next.auditLogs : [];
  next.users.forEach((user) => {
    user.avatarUrl = String(user.avatarUrl || "");
  });
  next.tasks.forEach((task) => {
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
      ? completion.reviewHistory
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
  next.groups.forEach((group) => {
    group.memberIds = Array.from(new Set(
      Array.isArray(group.memberIds) ? group.memberIds.filter(Boolean) : [],
    ));
    group.leaderId = String(group.leaderId || "");
    if (group.leaderId && !group.memberIds.includes(group.leaderId)) {
      group.leaderId = "";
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

function requireUser(state, openid) {
  const user = findUserByOpenid(state, openid);
  if (!user) {
    throw new DomainError("PROFILE_REQUIRED", "请先完成实验室身份绑定");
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
    createdBy: group.createdBy || "",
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
  if (!task || task.status !== "published") return false;
  if ((task.scope || "global") === "global") return true;
  return isAdminRole(user.role) || Boolean(
    task.groupId && findGroup(state, task.groupId) &&
      findGroup(state, task.groupId).memberIds.includes(user.id),
  );
}

function canManageTask(state, user, task) {
  if (!task || !user) return false;
  if ((task.scope || "global") === "global") return isAdminRole(user.role);
  return canManageGroupTasks(state, user, task.groupId);
}

function isTaskAutoCompleted(task, referenceTime) {
  if (!task || task.completionRule !== "auto" || !task.autoCompleteAt) {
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

function publicUser(state, user) {
  const group = findGroupForUser(state, user.id);
  return {
    id: user.id,
    nickname: user.nickname,
    role: user.role,
    avatarUrl: user.avatarUrl || "",
    authSource: "wechat_cloud",
    joinedAt: user.joinedAt,
    updatedAt: user.updatedAt || user.joinedAt || "",
    points: pointsForUser(state, user.id),
    groupId: group ? group.id : "",
    groupName: group ? group.name : "未分组",
    isGroupLeader: Boolean(group && group.leaderId === user.id),
  };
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
      if (!user) return;
      result.push({
        id: user.id,
        nickname: user.nickname,
        role: user.role,
        competitionId: project.competitionId,
        projectId: project.id,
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
  const candidates = configuredRules.length ? configuredRules : [defaultAttendanceRule()];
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

function attendanceMinutes(state, userId, filterDate) {
  return mergeMinutes(
    state.attendanceRecords
      .filter((record) => record.userId === userId &&
        (!filterDate || record.date === filterDate))
      .map((record) => recordInterval(record, now())),
  );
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
    todayMinutes: attendanceMinutes(state, user.id, todayKey),
    totalMinutes: attendanceMinutes(state, user.id),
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

function createAttendanceLeaderboard(state) {
  const todayKey = chinaDateKey();
  return state.users.map((user) => ({
    userId: user.id,
    todayMinutes: attendanceMinutes(state, user.id, todayKey),
    totalMinutes: attendanceMinutes(state, user.id),
  }));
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

function createPublicSnapshot(state) {
  return {
    schemaVersion: state.schemaVersion,
    version: state.version,
    currentUserId: "",
    users: state.users.map((item) => publicUser(state, item)),
    competitions: clone(state.competitions.filter((item) => item.status === "published")),
    projects: [],
    participations: createParticipationSummaries(state),
    groups: [],
    groupApplications: [],
    tasks: clone(state.tasks.filter((task) =>
      task.status === "published" && (task.scope || "global") === "global",
    )),
    taskCompletions: [],
    pointLedger: [],
    attendance: {
      currentUser: null,
      leaderboard: createAttendanceLeaderboard(state),
    },
    attendanceRules: [],
    syncedAt: now(),
  };
}

function createSnapshot(state, openid) {
  const user = requireUser(state, openid);
  const admin = isAdminRole(user.role);
  const visibleProjects = admin
    ? state.projects
    : state.projects.filter((project) => project.memberIds.includes(user.id));

  const visibleTasks = state.tasks.filter((task) =>
    admin || canAccessTask(state, user, task),
  );

  return {
    schemaVersion: state.schemaVersion,
    version: state.version,
    currentUserId: user.id,
    users: state.users.map((item) => publicUser(state, item)),
    competitions: clone(
      state.competitions.filter((competition) =>
        admin ? true : competition.status === "published",
      ),
    ),
    projects: clone(visibleProjects),
    participations: createParticipationSummaries(state),
    groups: state.groups.map((group) => publicGroup(state, group)),
    groupApplications: clone(
      admin
        ? state.groupApplications
        : state.groupApplications.filter(
          (application) => application.applicantId === user.id,
        ),
    ),
    tasks: clone(visibleTasks),
    taskCompletions: clone(
      state.taskCompletions.filter((item) => item.userId === user.id),
    ),
    pointLedger: clone(
      admin
        ? state.pointLedger
        : state.pointLedger.filter((entry) => entry.userId === user.id),
    ),
    attendance: {
      currentUser: createAttendanceSummary(state, user),
      leaderboard: createAttendanceLeaderboard(state),
    },
    attendanceRules: state.attendanceRules
      .filter((rule) => canManageAttendanceRule(state, user, rule))
      .map((rule) => publicAttendanceRule(state, rule)),
    syncedAt: now(),
  };
}

function login(state, openid, unionid, payload) {
  const nickname = requireText(payload.nickname, "姓名或实验室昵称", 20);
  let user = findUserByOpenid(state, openid);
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
  pushAudit(state, user, "login", "user", user.id, "微信身份登录");
  return { userId: user.id };
}

function updateProfile(state, openid, payload) {
  const user = requireUser(state, openid);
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

  const changed = user.nickname !== nickname || user.avatarUrl !== avatarUrl;
  user.nickname = nickname;
  user.avatarUrl = avatarUrl;
  user.updatedAt = now();
  if (changed) {
    pushAudit(state, user, "update_profile", "user", user.id, nickname);
  }
  return { userId: user.id };
}

function setUserRole(state, openid, payload) {
  const actor = requireSuperAdmin(state, openid);
  const target = findUser(state, String(payload.targetUserId || ""));
  if (!target) throw new DomainError("NOT_FOUND", "成员不存在");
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
  group.leaderId = leaderId;
  group.updatedAt = now();
  const leader = leaderId ? findUser(state, leaderId) : null;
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
  state.groups.splice(index, 1);
  state.groupApplications = state.groupApplications.filter(
    (application) => application.groupId !== groupId,
  );
  state.tasks = state.tasks.filter((task) => task.groupId !== groupId);
  state.taskCompletions = state.taskCompletions.filter(
    (completion) => !taskIds.includes(completion.taskId),
  );
  pushAudit(state, actor, "delete_group", "group", groupId, group.name);
  return { groupId, removedTaskCount: taskIds.length };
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
    return { id, name, weight };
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

function saveCompetition(state, openid, payload) {
  const actor = requireAdmin(state, openid);
  const title = requireText(payload.title, "比赛名称", 80);
  const description = optionalText(payload.description, "比赛说明", 2000);
  const level = String(payload.level || "A").toUpperCase();
  const startDate = String(payload.startDate || "");
  const endDate = String(payload.endDate || "");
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
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
    throw new DomainError("VALIDATION_ERROR", "请设置有效的起止日期");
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
    relatedProjects.forEach((project) => {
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
    relatedProjects.forEach((project) => syncProjectStages(project, stages));
    pushAudit(
      state,
      actor,
      "update_competition",
      "competition",
      existing.id,
      title,
    );
    return { competitionId: existing.id };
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
  const projectIds = state.projects
    .filter((project) => project.competitionId === competitionId)
    .map((project) => project.id);
  const impact = competitionDeletionImpact(state, openid, { competitionId });
  const ledgerCount = impact.ledgerCount;
  state.competitions.splice(index, 1);
  state.projects = state.projects.filter(
    (project) => project.competitionId !== competitionId,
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
  if (project.memberIds.length >= MAX_TEAM_SIZE) {
    throw new DomainError("TEAM_FULL", `队伍最多${MAX_TEAM_SIZE}人`);
  }
  const started = project.stageStates.some((stageState) =>
    ["submitted", "rejected", "approved"].includes(stageState.status),
  );
  if (started) {
    throw new DomainError("TEAM_LOCKED", "该队伍已开始提交材料，不能再加入");
  }
  project.memberIds.push(user.id);
  project.updatedAt = now();
  pushAudit(state, user, "join_team", "project", project.id, code);
  return { projectId: project.id };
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
  const material = payload.material || {};
  const fileName = optionalText(material.fileName, "文件名", 200);
  const note = optionalText(material.note, "提交说明", 2000);
  const fileId = String(material.fileId || "");
  const cloudPath = String(material.cloudPath || "");
  const fileSize = Number(material.fileSize || 0);
  if (!fileName && !note) {
    throw new DomainError("VALIDATION_ERROR", "请选择材料或填写提交说明");
  }
  if (fileName && !fileId.startsWith("cloud://")) {
    throw new DomainError("VALIDATION_ERROR", "材料尚未上传到云存储");
  }
  if (fileSize < 0 || fileSize > MAX_FILE_SIZE) {
    throw new DomainError("VALIDATION_ERROR", "材料大小不能超过20MB");
  }
  stageState.material = {
    fileName,
    fileSize,
    fileId,
    cloudPath,
    note,
    submittedBy: user.id,
    submittedAt: now(),
  };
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
  return { projectId: project.id };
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
    reviewedBy: actor.id,
    reviewedAt,
  });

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

function saveTask(state, openid, payload) {
  const actor = requireUser(state, openid);
  const title = requireText(payload.title, "任务名称", 80);
  const description = optionalText(payload.description, "任务说明", 2000);
  const submissionRequirements = optionalText(
    payload.submissionRequirements,
    "提交内容要求",
    1000,
  );
  const dueDate = String(payload.dueDate || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) {
    throw new DomainError("VALIDATION_ERROR", "请选择有效的截止日期");
  }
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

  if (existing) {
    const ruleChanged = (existing.completionRule || "read") !== completionRule;
    const pointsChanged = Number(existing.points || 0) !== points;
    const completedRecords = state.taskCompletions.filter(
      (completion) => completion.taskId === existing.id &&
        completion.status === "completed",
    );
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
    return { taskId: existing.id };
  }
  const task = {
    id: createId("task"),
    title,
    description,
    dueDate,
    scope,
    groupId: scope === "group" ? groupId : "",
    status: "published",
    completionRule,
    submissionRequirements: ["submission", "review"].includes(completionRule)
      ? submissionRequirements
      : "",
    autoCompleteAt,
    points,
    createdBy: actor.id,
    createdAt: now(),
  };
  state.tasks.unshift(task);
  pushAudit(state, actor, "create_task", "task", task.id, title);
  return { taskId: task.id };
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
  if (!["submission", "review"].includes(task.completionRule)) {
    throw new DomainError("INVALID_TASK_RULE", "该任务不需要提交材料");
  }
  const materials = normalizeTaskMaterials(user, payload.materials);
  const note = optionalText(payload.note, "提交说明", 1000);
  const submittedAt = now();
  const needsReview = task.completionRule === "review";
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
  if (!task || !canAccessTask(next, actor, task)) {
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

function dispatchMutation(state, openid, unionid, action, payload) {
  const next = ensureState(state);
  const data = payload || {};
  let result;
  switch (action) {
    case "login":
      result = login(next, openid, unionid, data);
      break;
    case "updateProfile":
      result = updateProfile(next, openid, data);
      break;
    case "setUserRole":
      result = setUserRole(next, openid, data);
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
    case "joinCompetitionTeam":
      result = joinTeam(next, openid, data);
      break;
    case "submitStage":
      result = submitStage(next, openid, data);
      break;
    case "reviewStage":
      result = reviewStage(next, openid, data);
      break;
    case "saveTask":
      result = saveTask(next, openid, data);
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
  return { needsProfile: false, snapshot: createSnapshot(next, openid) };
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
  SUPER_ADMIN_NICKNAME,
  TASK_COMPLETION_RULES,
  createInitialState,
  createSnapshot,
  createPublicSnapshot,
  dispatchMutation,
  competitionDeletionImpact,
  cleanupActiveAttendanceRecords,
  ensureState,
  findUserByOpenid,
  getMaterial,
  getTaskMaterial,
  getTaskSubmissions,
  getSession,
  settleAutomaticTasks,
  findGroup,
  findGroupForUser,
  isGroupLeader,
};
