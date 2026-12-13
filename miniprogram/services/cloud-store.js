const runtime = require("../config/runtime");

const CACHE_KEY = "lab-cloud-snapshot-v1";
const AVATAR_CACHE_KEY = "lab-avatar-url-cache-v1";
const DEFAULT_SYNC_MAX_AGE_MS = 15000;
const AVATAR_CACHE_TTL_MS = 45 * 60 * 1000;
const TASK_COMPLETION_RULES = ["read", "submission", "auto", "review"];
const TASK_STATUSES = ["published", "closed", "withdrawn"];

let cloudInitialized = false;
let memoryState = null;
let syncPromise = null;
let lastSyncAt = 0;
let memoryRevision = 0;
const avatarUrlCache = Object.create(null);
const avatarCacheMeta = Object.create(null);
const avatarUrlPromises = Object.create(null);
let avatarCacheLoaded = false;

function loadAvatarCache() {
  if (avatarCacheLoaded) return;
  avatarCacheLoaded = true;
  if (typeof wx === "undefined" || !wx.getStorageSync) return;
  let stored = {};
  try {
    stored = wx.getStorageSync(AVATAR_CACHE_KEY) || {};
  } catch (error) {
    console.warn("头像缓存读取失败", error);
  }
  Object.keys(stored).forEach((key) => {
    const entry = stored[key] || {};
    if (!entry.url) return;
    avatarUrlCache[key] = String(entry.url);
    avatarCacheMeta[key] = Number(entry.cachedAt || 0);
  });
}

function persistAvatarCache() {
  if (typeof wx === "undefined") return;
  const keys = Object.keys(avatarUrlCache)
    .sort((a, b) => Number(avatarCacheMeta[b] || 0) - Number(avatarCacheMeta[a] || 0))
    .slice(0, 200);
  const data = {};
  keys.forEach((key) => {
    data[key] = {
      url: avatarUrlCache[key],
      cachedAt: Number(avatarCacheMeta[key] || Date.now()),
    };
  });
  if (wx.setStorage) {
    wx.setStorage({
      key: AVATAR_CACHE_KEY,
      data,
      fail(error) { console.warn("头像缓存写入失败", error); },
    });
  } else if (wx.setStorageSync) {
    try {
      wx.setStorageSync(AVATAR_CACHE_KEY, data);
    } catch (error) {
      console.warn("头像缓存写入失败", error);
    }
  }
}

function cacheAvatarUrl(key, url, shouldPersist) {
  if (!key || !url) return;
  avatarUrlCache[key] = url;
  avatarCacheMeta[key] = Date.now();
  if (shouldPersist !== false) persistAvatarCache();
}

function emptyState() {
  return {
    currentUserId: "",
    users: [],
    groups: [],
    groupApplications: [],
    competitions: [],
    projects: [],
    teamInvitations: [],
    participations: [],
    tasks: [],
    taskCompletions: [],
    pointLedger: [],
    notices: [],
    unreadNoticeCount: 0,
    membership: null,
    attendance: {
      currentUser: null,
      leaderboard: [],
    },
    attendanceRules: [],
  };
}

function normalizeSnapshot(snapshot) {
  const normalized = Object.assign(emptyState(), clone(snapshot || {}));
  normalized.users = Array.isArray(normalized.users) ? normalized.users : [];
  normalized.groups = Array.isArray(normalized.groups) ? normalized.groups : [];
  normalized.groupApplications = Array.isArray(normalized.groupApplications)
    ? normalized.groupApplications
    : [];
  normalized.competitions = Array.isArray(normalized.competitions)
    ? normalized.competitions
    : [];
  normalized.projects = Array.isArray(normalized.projects) ? normalized.projects : [];
  normalized.teamInvitations = Array.isArray(normalized.teamInvitations)
    ? normalized.teamInvitations
    : [];
  normalized.participations = Array.isArray(normalized.participations)
    ? normalized.participations
    : [];
  normalized.tasks = Array.isArray(normalized.tasks) ? normalized.tasks : [];
  normalized.taskCompletions = Array.isArray(normalized.taskCompletions)
    ? normalized.taskCompletions
    : [];
  normalized.tasks = normalized.tasks.map((task) => Object.assign({}, task, {
    status: TASK_STATUSES.includes(task.status) ? task.status : "published",
    completionRule: TASK_COMPLETION_RULES.includes(task.completionRule)
      ? task.completionRule
      : "read",
    submissionRequirements: String(task.submissionRequirements || ""),
    autoCompleteAt: String(task.autoCompleteAt || ""),
    points: Number.isInteger(Number(task.points))
      ? Math.max(0, Math.min(1000, Number(task.points)))
      : 0,
  }));
  normalized.taskCompletions = normalized.taskCompletions.map(
    (completion) => Object.assign({}, completion, {
      status: completion.status || "completed",
      materials: Array.isArray(completion.materials) ? completion.materials : [],
      note: String(completion.note || ""),
      reviewComment: String(completion.reviewComment || ""),
      reviewHistory: Array.isArray(completion.reviewHistory)
        ? completion.reviewHistory
        : [],
      awardedPoints: Number(completion.awardedPoints || 0),
    }),
  );
  normalized.pointLedger = Array.isArray(normalized.pointLedger)
    ? normalized.pointLedger
    : [];
  normalized.notices = Array.isArray(normalized.notices)
    ? normalized.notices
    : [];
  normalized.unreadNoticeCount = Number(normalized.unreadNoticeCount || 0);
  normalized.attendance = normalized.attendance || {};
  normalized.attendance.leaderboard = Array.isArray(
    normalized.attendance.leaderboard,
  ) ? normalized.attendance.leaderboard : [];
  normalized.attendanceRules = Array.isArray(normalized.attendanceRules)
    ? normalized.attendanceRules
    : [];
  return normalized;
}

function clone(value) {
  if (value === undefined || value === null) return value;
  return JSON.parse(JSON.stringify(value));
}

function ensureCloud() {
  if (cloudInitialized) return;
  if (typeof wx === "undefined" || !wx.cloud) {
    throw new Error("当前基础库不支持微信云开发");
  }
  const options = { traceUser: true };
  if (runtime.cloud.envId) options.env = runtime.cloud.envId;
  wx.cloud.init(options);
  cloudInitialized = true;
}

function loadCache() {
  if (memoryState || typeof wx === "undefined" || !wx.getStorageSync) return;
  let cached = null;
  try {
    cached = wx.getStorageSync(CACHE_KEY);
  } catch (error) {
    console.warn("业务缓存读取失败", error);
  }
  if (cached && cached.schemaVersion) {
    memoryState = normalizeSnapshot(cached);
    const syncedAt = new Date(memoryState.syncedAt || 0).getTime();
    lastSyncAt = Number.isFinite(syncedAt) ? syncedAt : 0;
  }
}

function writeCache(snapshot) {
  memoryState = snapshot ? normalizeSnapshot(snapshot) : null;
  lastSyncAt = memoryState ? Date.now() : 0;
  memoryRevision += 1;
  if (typeof wx === "undefined") return;
  if (memoryState && wx.setStorage) {
    wx.setStorage({
      key: CACHE_KEY,
      data: memoryState,
      fail(error) {
        console.warn("异步业务缓存写入失败", error);
        if (!wx.setStorageSync) return;
        try {
          wx.setStorageSync(CACHE_KEY, memoryState);
        } catch (syncError) {
          console.warn("同步业务缓存写入失败", syncError);
        }
      },
    });
  } else if (memoryState && wx.setStorageSync) {
    try {
      wx.setStorageSync(CACHE_KEY, memoryState);
    } catch (error) {
      console.warn("业务缓存写入失败", error);
    }
  } else if (!memoryState && wx.removeStorageSync) {
    try {
      wx.removeStorageSync(CACHE_KEY);
    } catch (error) {
      console.warn("业务缓存清理失败", error);
    }
  }
}

function fallbackToPublicSnapshot() {
  loadCache();
  const cached = memoryState || emptyState();
  writeCache({
    schemaVersion: cached.schemaVersion || 0,
    version: cached.version || 0,
    currentUserId: "",
    users: [],
    competitions: (cached.competitions || []).filter(
      (competition) => competition.status === "published",
    ),
    projects: [],
    teamInvitations: [],
    participations: [],
    groups: [],
    groupApplications: [],
    tasks: (cached.tasks || []).filter((task) =>
      task.status === "published" && (task.scope || "global") === "global",
    ).map((task) => {
      const publicTask = Object.assign({}, task);
      delete publicTask.recipientIds;
      delete publicTask.createdBy;
      delete publicTask.updatedBy;
      delete publicTask.closedBy;
      delete publicTask.withdrawnBy;
      return publicTask;
    }),
    taskCompletions: [],
    pointLedger: [],
    notices: [],
    unreadNoticeCount: 0,
    attendance: { currentUser: null, leaderboard: [] },
    attendanceRules: [],
    syncedAt: "",
  });
  // 公开降级快照不能被当成刚同步完成；网络恢复后下一次页面进入应立即重试。
  lastSyncAt = 0;
  return null;
}

function callCloud(action, payload, requestId, timeoutMs) {
  ensureCloud();
  return new Promise((resolve, reject) => {
    let settled = false;
    const effectiveTimeoutMs = Number.isFinite(Number(timeoutMs))
      ? Math.max(1000, Number(timeoutMs))
      : runtime.cloud.timeoutMs;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error("云端服务响应超时，请稍后重试"));
    }, effectiveTimeoutMs);

    wx.cloud.callFunction({
      name: runtime.cloud.apiFunctionName,
      data: {
        action,
        payload: payload || {},
        requestId: String(requestId || ""),
      },
      success(response) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        const result = response && response.result;
        if (!result || result.ok !== true) {
          const error = new Error(
            result && result.error && result.error.message
              ? result.error.message
              : "云端服务返回异常",
          );
          error.code = result && result.error && result.error.code;
          reject(error);
          return;
        }
        resolve(result.data || {});
      },
      fail(error) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        const message = error && error.errMsg
          ? String(error.errMsg).replace(/^cloud\.callFunction:fail\s*/i, "")
          : "无法连接云端服务";
        reject(new Error(message));
      },
    });
  });
}

function createRequestId(action) {
  return [
    String(action || "mutation"),
    Date.now().toString(36),
    Math.random().toString(36).slice(2, 12),
  ].join(":");
}

async function callMutationCloud(action, payload) {
  const requestId = createRequestId(action);
  try {
    return await callCloud(action, payload, requestId);
  } catch (error) {
    // 仅重试没有业务错误码的网络/超时失败；服务端已明确拒绝时立即返回，
    // 避免 NOT_FOUND、状态冲突等错误被无意义调用两次。
    if (error && error.code) throw error;
    return callCloud(action, payload, requestId);
  }
}

function applyCloudData(data) {
  if (data && data.snapshot) writeCache(data.snapshot);
  return data && data.result;
}

function state() {
  loadCache();
  return memoryState || emptyState();
}

function findUser(userId) {
  return state().users.find((user) => user.id === userId);
}

function init() {
  ensureCloud();
  loadCache();
  return Promise.resolve(clone(memoryState));
}

function sync(options) {
  const config = options || {};
  const maxAgeMs = Number.isFinite(Number(config.maxAgeMs))
    ? Math.max(0, Number(config.maxAgeMs))
    : DEFAULT_SYNC_MAX_AGE_MS;
  loadCache();
  if (!config.force && memoryState && Date.now() - lastSyncAt < maxAgeMs) {
    return Promise.resolve(getCurrentUser());
  }
  if (syncPromise) return syncPromise;
  syncPromise = callCloud("session")
    .then((data) => {
      if (data.snapshot) writeCache(data.snapshot);
      else writeCache(null);
      return getCurrentUser();
    })
    .finally(() => {
      syncPromise = null;
    });
  return syncPromise;
}

async function findIdentityUser() {
  await sync({ force: true });
  return getCurrentUser();
}

async function loginWithIdentity(identity, nickname) {
  const data = await callMutationCloud("login", { nickname });
  applyCloudData(data);
  return getCurrentUser();
}

function login(nickname) {
  return loginWithIdentity(null, nickname);
}

function logout() {
  writeCache(null);
}

function getCurrentUser() {
  const current = findUser(state().currentUserId);
  return clone(current || null);
}

function getUser(userId) {
  return clone(findUser(userId) || null);
}

function getUserByIdentityKey() {
  return getCurrentUser();
}

function listUsers() {
  return clone(state().users).sort((a, b) =>
    String(a.joinedAt || "").localeCompare(String(b.joinedAt || "")),
  );
}

async function mutate(action, payload) {
  const data = await callMutationCloud(action, payload);
  const result = applyCloudData(data) || {};
  return result;
}

async function setUserRole(targetUserId, role) {
  const result = await mutate("setUserRole", { targetUserId, role });
  return getUser(result.userId);
}

async function setUserStatus(targetUserId, status, reason) {
  const result = await mutate("setUserStatus", { targetUserId, status, reason });
  return getUser(result.userId);
}

async function deletePendingUser(targetUserId) {
  return mutate("deletePendingUser", {
    targetUserId,
    confirmed: true,
  });
}

function listNotices() {
  return clone(state().notices).sort((a, b) =>
    String(b.publishAt || b.createdAt || "").localeCompare(
      String(a.publishAt || a.createdAt || ""),
    ),
  );
}

function getUnreadNoticeCount() {
  return Number(state().unreadNoticeCount || 0);
}

function getNotice(noticeId) {
  return clone(state().notices.find((notice) => notice.id === noticeId) || null);
}

async function saveNotice(payload) {
  const result = await mutate("saveNotice", payload);
  return getNotice(result.noticeId);
}

async function revokeNotice(noticeId) {
  const result = await mutate("revokeNotice", { noticeId });
  return getNotice(result.noticeId);
}

async function markNoticeRead(noticeId) {
  const result = await mutate("markNoticeRead", { noticeId });
  return getNotice(result.noticeId);
}

async function updateProfile(payload) {
  const result = await mutate("updateProfile", {
    nickname: payload && payload.nickname,
    avatarUrl: payload && payload.avatarUrl,
  });
  return getUser(result.userId);
}

async function createGroup(payload) {
  const result = await mutate("createGroup", payload);
  return getGroup(result.groupId);
}

async function updateGroup(payload) {
  const result = await mutate("updateGroup", payload);
  return getGroup(result.groupId);
}

async function deleteGroup(groupId) {
  return mutate("deleteGroup", { groupId });
}

async function assignGroupMember(groupId, userId) {
  const result = await mutate("assignGroupMember", { groupId, userId });
  return getUser(result.userId);
}

async function setGroupLeader(groupId, leaderId) {
  const result = await mutate("setGroupLeader", { groupId, leaderId });
  return getGroup(result.groupId);
}

async function applyToGroup(groupId) {
  return mutate("applyToGroup", { groupId });
}

async function reviewGroupApplication(applicationId, reviewAction) {
  return mutate("reviewGroupApplication", { applicationId, reviewAction });
}

function listGroups() {
  return clone(state().groups).sort((a, b) =>
    String(a.name || "").localeCompare(String(b.name || ""), "zh-CN"),
  );
}

function getGroup(groupId) {
  return clone(state().groups.find((group) => group.id === groupId) || null);
}

function getUserGroup(userId) {
  return clone(
    state().groups.find((group) => (group.memberIds || []).includes(userId)) || null,
  );
}

function listGroupApplications(userId, includeAll) {
  const snapshot = state();
  return clone(snapshot.groupApplications)
    .filter((application) => includeAll || application.applicantId === userId)
    .map((application) => {
      const group = snapshot.groups.find((item) => item.id === application.groupId);
      const applicant = snapshot.users.find((item) => item.id === application.applicantId);
      return Object.assign({}, application, {
        groupName: group ? group.name : "已删除小组",
        applicantName: applicant ? applicant.nickname : "未知成员",
      });
    })
    .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
}

async function saveCompetition(payload) {
  const result = await mutate("saveCompetition", payload);
  return getCompetition(result.competitionId);
}

async function getCompetitionDeletionImpact(competitionId) {
  return callCloud("getCompetitionDeletionImpact", { competitionId });
}

async function deleteCompetition(competitionId, confirmed) {
  return mutate("deleteCompetition", { competitionId, confirmed: Boolean(confirmed) });
}

function listCompetitions() {
  return clone(state().competitions).sort((a, b) =>
    String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")),
  );
}

function getCompetition(competitionId) {
  return clone(
    state().competitions.find((item) => item.id === competitionId) || null,
  );
}

async function joinCompetitionIndividually(competitionId) {
  const result = await mutate("joinCompetitionIndividually", { competitionId });
  return getProject(result.projectId);
}

async function createCompetitionTeam(competitionId) {
  const result = await mutate("createCompetitionTeam", { competitionId });
  return getProject(result.projectId);
}

async function convertIndividualToTeam(competitionId) {
  const result = await mutate("convertIndividualToTeam", { competitionId });
  return getProject(result.projectId);
}

async function joinCompetitionTeam(competitionId, userId, teamCode) {
  const result = await mutate("joinCompetitionTeam", {
    competitionId,
    teamCode,
  });
  return getProject(result.projectId);
}

async function createDirectTeamInvite(projectId, targetUserId) {
  return mutate("createDirectTeamInvite", { projectId, targetUserId });
}

async function createTeamShareInvite(projectId) {
  return mutate("createTeamShareInvite", { projectId });
}

async function acceptTeamInvite(payload) {
  const result = await mutate("acceptTeamInvite", payload || {});
  return getProject(result.projectId);
}

async function declineTeamInvite(invitationId) {
  return mutate("declineTeamInvite", { invitationId });
}

async function leaveCompetitionTeam(projectId) {
  return mutate("leaveCompetitionTeam", { projectId });
}

function getTeamDissolutionImpact(projectId) {
  return callCloud("getTeamDissolutionImpact", { projectId });
}

async function dissolveTeam(projectId, confirmationToken) {
  return mutate("dissolveTeam", { projectId, confirmed: true, confirmationToken });
}

function listTeamInvitations(competitionId, userId) {
  return clone(state().teamInvitations.filter((invitation) => {
    if (competitionId && invitation.competitionId !== competitionId) return false;
    const project = state().projects.find((item) => item.id === invitation.projectId);
    return invitation.invitedUserId === userId || Boolean(
      project && project.leaderId === userId,
    );
  }));
}

function getProject(projectId) {
  return clone(state().projects.find((item) => item.id === projectId) || null);
}

function getUserProjectForCompetition(competitionId, userId) {
  return clone(
    state().projects.find(
      (project) =>
        project.competitionId === competitionId &&
        project.memberIds.includes(userId),
    ) || null,
  );
}

function listProjectsForUser(userId) {
  return clone(
    state().projects
      .filter((project) => project.memberIds.includes(userId))
      .sort((a, b) =>
        String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")),
      ),
  );
}

function listAllProjects() {
  return clone(state().projects).sort((a, b) =>
    String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")),
  );
}

function projectContext(project) {
  const snapshot = state();
  return {
    project: clone(project),
    competition: clone(
      snapshot.competitions.find(
        (item) => item.id === project.competitionId,
      ) || null,
    ),
    members: clone(
      project.memberIds
        .map((userId) => snapshot.users.find((user) => user.id === userId))
        .filter(Boolean),
    ),
  };
}

function listProjectContexts(userId, includeAll) {
  return state().projects
    .filter((project) => includeAll || project.memberIds.includes(userId))
    .sort((a, b) =>
      String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")),
    )
    .map(projectContext);
}

function getProjectContext(projectId) {
  const project = state().projects.find((item) => item.id === projectId);
  return project ? projectContext(project) : null;
}

function getCompetitionParticipantCounts() {
  return state().participations.reduce((counts, item) => {
    counts[item.competitionId] = (counts[item.competitionId] || 0) + 1;
    return counts;
  }, {});
}

function listCompetitionParticipants(competitionId) {
  return clone(
    state().participations
      .filter((item) => item.competitionId === competitionId)
      .sort((a, b) => a.nickname.localeCompare(b.nickname, "zh-CN")),
  );
}

async function submitStage(projectId, stageId, userId, material) {
  const result = await mutate("submitStage", {
    projectId,
    stageId,
    material,
  });
  return getProject(result.projectId);
}

async function requestStageOfflineApproval(projectId, stageId, payload) {
  return mutate("requestStageOfflineApproval", {
    projectId,
    stageId,
    reason: payload && payload.reason,
    offlineCompletedAt: payload && payload.offlineCompletedAt,
  });
}

async function reviewStage(projectId, stageId, actorUserId, action, comment) {
  const result = await mutate("reviewStage", {
    projectId,
    stageId,
    reviewAction: action,
    comment,
  });
  return getProject(result.projectId);
}

async function forceProjectStage(projectId, targetStageId) {
  const result = await mutate("forceProjectStage", { projectId, targetStageId });
  return getProject(result.projectId);
}

async function updateProjectMembers(projectId, memberIds, leaderId) {
  const result = await mutate("updateProjectMembers", {
    projectId,
    memberIds,
    leaderId: leaderId || "",
  });
  return getProject(result.projectId);
}

async function saveTask(payload) {
  const result = await mutate("saveTask", payload);
  return clone(state().tasks.find((task) => task.id === result.taskId) || null);
}

async function changeTaskStatus(taskId, status) {
  return mutate("changeTaskStatus", { taskId, status });
}

async function deleteTask(taskId) {
  return mutate("deleteTask", { taskId });
}

function getTask(taskId) {
  return clone(state().tasks.find((task) => task.id === taskId) || null);
}

function automaticTaskCompletion(task, userId) {
  if (
    !task ||
    task.status !== "published" ||
    task.completionRule !== "auto" ||
    !task.autoCompleteAt
  ) return null;
  const completeAt = new Date(task.autoCompleteAt).getTime();
  if (!Number.isFinite(completeAt) || Date.now() < completeAt) return null;
  return {
    id: `task-auto-${task.id}-${userId || "viewer"}`,
    taskId: task.id,
    userId: userId || "",
    status: "completed",
    materials: [],
    note: "",
    completedAt: task.autoCompleteAt,
    automatic: true,
  };
}

function getTaskCompletion(taskId, userId) {
  const snapshot = state();
  const task = snapshot.tasks.find((item) => item.id === taskId);
  if (!task) return null;
  const completion = snapshot.taskCompletions.find(
    (item) => item.taskId === taskId && item.userId === userId,
  );
  return clone(completion || automaticTaskCompletion(task, userId));
}

function listTasks(userId) {
  const snapshot = state();
  const completionsByTaskId = snapshot.taskCompletions.reduce((map, completion) => {
    if (completion.userId === userId) map[completion.taskId] = completion;
    return map;
  }, Object.create(null));
  return clone(
    snapshot.tasks.map((task) => {
      const completion = completionsByTaskId[task.id] ||
        automaticTaskCompletion(task, userId);
      return Object.assign({}, task, {
        completed: Boolean(completion && completion.status === "completed"),
        completionStatus: completion ? completion.status : "pending",
        completedAt: completion ? completion.completedAt : "",
        reviewComment: completion ? completion.reviewComment || "" : "",
      });
    }),
  );
}

async function confirmTaskRead(taskId) {
  return mutate("confirmTaskRead", { taskId });
}

async function submitTask(taskId, payload) {
  return mutate("submitTask", Object.assign({ taskId }, payload || {}));
}

async function reviewTaskSubmission(taskId, userId, reviewAction, comment) {
  return mutate("reviewTaskSubmission", {
    taskId,
    userId,
    reviewAction,
    comment,
  });
}

async function fetchTaskSubmissions(taskId) {
  const data = await callCloud("getTaskSubmissions", { taskId });
  return clone(data.submissions || []);
}

async function toggleTaskCompletion(taskId) {
  const result = await mutate("toggleTaskCompletion", { taskId });
  return Boolean(result.completed);
}

function getLeaderboard() {
  return clone(state().users)
    .sort(
      (a, b) =>
        Number(b.points || 0) - Number(a.points || 0) ||
        a.nickname.localeCompare(b.nickname, "zh-CN"),
    )
    .map((user, index) => Object.assign({}, user, { rank: index + 1 }));
}

async function adjustUserPoints(userId, amount, reason) {
  return mutate("adjustUserPoints", { userId, amount, reason });
}

function getAttendanceStatus() {
  const attendance = state().attendance || {};
  return clone(attendance.currentUser || {
    active: false,
    autoEnded: false,
    inGracePeriod: false,
    activeRuleNames: [],
    checkInAt: "",
    todayMinutes: 0,
    totalMinutes: 0,
  });
}

function getAttendanceLeaderboard() {
  const snapshot = state();
  const statsByUserId = (snapshot.attendance && snapshot.attendance.leaderboard || [])
    .reduce((result, item) => {
      result[item.userId] = item;
      return result;
    }, {});
  return clone(snapshot.users)
    .map((user) => Object.assign({}, user, {
      todayMinutes: Number(statsByUserId[user.id] && statsByUserId[user.id].todayMinutes || 0),
      attendanceMinutes: Number(statsByUserId[user.id] && statsByUserId[user.id].totalMinutes || 0),
    }))
    .sort((a, b) => b.attendanceMinutes - a.attendanceMinutes ||
      a.nickname.localeCompare(b.nickname, "zh-CN"))
    .map((user, index) => Object.assign({}, user, { rank: index + 1 }));
}

function listAttendanceRules() {
  return clone(state().attendanceRules).sort((a, b) =>
    String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")),
  );
}

async function saveAttendanceRule(payload) {
  const result = await mutate("saveAttendanceRule", payload);
  return listAttendanceRules().find((item) => item.id === result.ruleId) || null;
}

async function deleteAttendanceRule(ruleId) {
  return mutate("deleteAttendanceRule", { ruleId });
}

async function clockIn(payload) {
  return mutate("clockIn", payload);
}

async function clockOut() {
  return mutate("clockOut", {});
}

async function resetActiveAttendanceRecords(userIds) {
  return mutate("resetActiveAttendanceRecords", {
    userIds: Array.isArray(userIds) ? userIds : [],
  });
}

function getAttendanceReport(payload) {
  return callCloud("getAttendanceReport", payload || {});
}

function getAttendanceHistory(payload) {
  return callCloud("getAttendanceHistory", payload || {});
}

function getAttendanceAnomalies(payload) {
  return callCloud("getAttendanceAnomalies", payload || {});
}

function exportAttendanceExcel(payload) {
  // Excel 需要在云端汇总、排版、上传，使用独立长超时，避免普通接口也被迫等待。
  return callCloud("exportAttendanceExcel", payload || {}, "", 60000);
}

function getAuditLogs(payload) {
  return callCloud("getAuditLogs", payload || {});
}

async function adjustAttendance(payload) {
  return mutate("adjustAttendance", payload || {});
}

async function resolveAttendanceAnomaly(payload) {
  return mutate("resolveAttendanceAnomaly", payload || {});
}

function getPointDetails(userId) {
  return clone(
    state().pointLedger
      .map((entry, index) => ({ entry, index }))
      .filter((item) => item.entry.userId === userId)
      .sort((a, b) =>
        String(b.entry.createdAt || "").localeCompare(
          String(a.entry.createdAt || ""),
        ) || b.index - a.index,
      )
      .map((item) => item.entry),
  );
}

async function fetchPointDetails(userId, options) {
  const response = await fetchPointDetailsPage(userId, options);
  return response.entries;
}

async function fetchPointDetailsPage(userId, options) {
  const config = options || {};
  const response = await callCloud("getPointLedger", {
    userId,
    offset: Number(config.offset || 0),
    limit: Number(config.limit || 200),
  });
  return {
    user: clone(response.user || null),
    total: Number(response.total || 0),
    offset: Number(response.offset || 0),
    limit: Number(response.limit || 0),
    entries: clone(response.entries || []),
  };
}

function getPendingReviewCount() {
  return state().projects.reduce(
    (count, project) =>
      count +
      project.stageStates.filter((stage) => stage.status === "submitted").length,
    0,
  );
}

function sanitizeFileName(name) {
  const cleaned = String(name || "file")
    .replace(/[\\/:*?"<>|\s]+/g, "-")
    .replace(/[^\w.\-\u4e00-\u9fa5]/g, "")
    .slice(-120);
  return cleaned || "file";
}

function uploadStageFile(file) {
  ensureCloud();
  const user = getCurrentUser();
  if (!user) return Promise.reject(new Error("请先登录"));
  const filePath = file && (file.path || file.tempFilePath || file.tempFileURL);
  const fileName = file && (file.name || file.originalFileName || file.fileName) || "材料文件";
  const fileSize = Number(file && (file.size || file.fileSize) || 0);
  if (!filePath) return Promise.reject(new Error("未取得可上传的材料文件，请重新选择"));
  if (fileSize > 20 * 1024 * 1024) {
    return Promise.reject(new Error("材料大小不能超过20MB"));
  }
  const cloudPath = [
    "lab-submissions",
    user.id,
    `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${sanitizeFileName(fileName)}`,
  ].join("/");
  return new Promise((resolve, reject) => {
    wx.cloud.uploadFile({
      cloudPath,
      filePath,
      success(result) {
        if (!result.fileID) {
          reject(new Error("云存储未返回文件标识"));
          return;
        }
        resolve({
          fileId: result.fileID,
          cloudPath,
          fileName,
          fileSize,
        });
      },
      fail(error) {
        const detail = String(error && error.errMsg || "").replace(/^cloud\.uploadFile:fail\s*/i, "");
        reject(new Error(detail ? `材料上传失败：${detail}` : "材料上传失败，请检查网络后重试"));
      },
    });
  });
}

function uploadTaskFile(file) {
  ensureCloud();
  const user = getCurrentUser();
  if (!user) return Promise.reject(new Error("请先登录"));
  const filePath = file && (file.path || file.tempFilePath || file.tempFileURL);
  const fileName = file && (file.name || file.originalFileName || file.fileName) || "任务材料";
  const fileSize = Number(file && (file.size || file.fileSize) || 0);
  if (!filePath) return Promise.reject(new Error("未取得可上传的任务材料，请重新选择"));
  if (fileSize > 20 * 1024 * 1024) {
    return Promise.reject(new Error("单份材料大小不能超过20MB"));
  }
  const cloudPath = [
    "lab-task-submissions",
    user.id,
    `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${sanitizeFileName(fileName)}`,
  ].join("/");
  return new Promise((resolve, reject) => {
    wx.cloud.uploadFile({
      cloudPath,
      filePath,
      success(result) {
        if (!result.fileID) {
          reject(new Error("云存储未返回文件标识"));
          return;
        }
        resolve({ fileId: result.fileID, cloudPath, fileName, fileSize });
      },
      fail(error) {
        const detail = String(error && error.errMsg || "")
          .replace(/^cloud\.uploadFile:fail\s*/i, "");
        reject(new Error(
          detail ? `任务材料上传失败：${detail}` : "任务材料上传失败，请检查网络后重试",
        ));
      },
    });
  });
}

function uploadAvatar(tempFilePath) {
  ensureCloud();
  const user = getCurrentUser();
  if (!user) return Promise.reject(new Error("请先登录"));
  if (!tempFilePath) return Promise.reject(new Error("请选择头像"));
  const extensionMatch = String(tempFilePath).match(/\.([a-zA-Z0-9]{2,5})(?:\?|$)/);
  const extension = extensionMatch ? extensionMatch[1].toLowerCase() : "jpg";
  const cloudPath = `lab-avatars/${user.id}/avatar-${Date.now()}.${extension}`;
  return new Promise((resolve, reject) => {
    wx.cloud.uploadFile({
      cloudPath,
      filePath: tempFilePath,
      success(result) {
        if (!result.fileID) {
          reject(new Error("云存储未返回头像标识"));
          return;
        }
        resolve({ fileId: result.fileID, cloudPath });
      },
      fail(error) {
        const detail = String(error && error.errMsg || "").replace(/^cloud\.uploadFile:fail\s*/i, "");
        reject(new Error(detail ? `头像上传失败：${detail}` : "头像上传失败，请检查网络后重试"));
      },
    });
  });
}

function avatarCacheKey(fileId, cacheToken) {
  return `${fileId}::${String(cacheToken || "")}`;
}

function findAvatarFallback(fileId, excludedKey) {
  const prefix = `${fileId}::`;
  return Object.keys(avatarUrlCache)
    .filter((key) => key !== excludedKey && key.startsWith(prefix))
    .sort((a, b) => Number(avatarCacheMeta[b] || 0) - Number(avatarCacheMeta[a] || 0))
    .map((key) => avatarUrlCache[key])
    .find(Boolean) || "";
}

function getCachedAvatarUrl(avatarUrl, cacheToken) {
  const fileId = String(avatarUrl || "");
  if (!fileId || !fileId.startsWith("cloud://")) return fileId;
  loadAvatarCache();
  const cacheKey = avatarCacheKey(fileId, cacheToken);
  return avatarUrlCache[cacheKey] || findAvatarFallback(fileId, cacheKey);
}

function requestAvatarUrls(fileIds) {
  return callCloud("getAvatarUrls", { fileIds }).then((result) => result.urls || {});
}

function resolveAvatarUrl(avatarUrl, cacheToken, options) {
  const fileId = String(avatarUrl || "");
  if (!fileId || !fileId.startsWith("cloud://")) {
    return Promise.resolve(fileId);
  }
  loadAvatarCache();
  const cacheKey = avatarCacheKey(fileId, cacheToken);
  const exactCached = avatarUrlCache[cacheKey] || "";
  const cached = exactCached || findAvatarFallback(fileId, cacheKey);
  const force = Boolean(options && options.force);
  const fresh = exactCached && Date.now() - Number(avatarCacheMeta[cacheKey] || 0) <
    AVATAR_CACHE_TTL_MS;
  if (!force && fresh) return Promise.resolve(cached);
  if (avatarUrlPromises[cacheKey]) return avatarUrlPromises[cacheKey];
  avatarUrlPromises[cacheKey] = requestAvatarUrls([fileId])
    .then((urls) => {
      const url = urls[fileId] || "";
      if (url) cacheAvatarUrl(cacheKey, url);
      return url || cached;
    })
    .catch(() => cached)
    .finally(() => {
      delete avatarUrlPromises[cacheKey];
    });
  return avatarUrlPromises[cacheKey];
}

function refreshAvatarUrl(avatarUrl, cacheToken) {
  return resolveAvatarUrl(avatarUrl, cacheToken, { force: true });
}

function resolveAvatarUrls(users) {
  loadAvatarCache();
  const entries = (Array.isArray(users) ? users : []).map((user, index) => ({
    id: String(user && user.id || index),
    fileId: String(user && user.avatarUrl || ""),
    cacheToken: String(user && user.updatedAt || ""),
  }));
  const urls = {};
  const pending = [];
  entries.forEach((entry) => {
    if (!entry.fileId || !entry.fileId.startsWith("cloud://")) {
      urls[entry.id] = entry.fileId;
      return;
    }
    const key = avatarCacheKey(entry.fileId, entry.cacheToken);
    const exactCached = avatarUrlCache[key] || "";
    const fresh = exactCached &&
      Date.now() - Number(avatarCacheMeta[key] || 0) < AVATAR_CACHE_TTL_MS;
    if (fresh) {
      urls[entry.id] = avatarUrlCache[key];
      return;
    }
    urls[entry.id] = exactCached || findAvatarFallback(entry.fileId, key);
    pending.push(Object.assign(entry, { cacheKey: key }));
  });
  if (!pending.length) return Promise.resolve(urls);
  const uniqueFileIds = Array.from(new Set(pending.map((entry) => entry.fileId)));
  const batches = [];
  for (let index = 0; index < uniqueFileIds.length; index += 50) {
    batches.push(uniqueFileIds.slice(index, index + 50));
  }
  return Promise.all(batches.map((batch) => requestAvatarUrls(batch).catch(() => ({}))))
    .then((results) => {
      const byFileId = Object.assign({}, ...results);
      let cacheChanged = false;
      pending.forEach((entry) => {
        const stale = avatarUrlCache[entry.cacheKey] || urls[entry.id] || "";
        const url = byFileId[entry.fileId] || stale;
        urls[entry.id] = url;
        if (byFileId[entry.fileId]) {
          cacheAvatarUrl(entry.cacheKey, url, false);
          cacheChanged = true;
        }
      });
      if (cacheChanged) persistAvatarCache();
      return urls;
    });
}

function getMaterialUrl(projectId, stageId) {
  return callCloud("getMaterialUrl", { projectId, stageId });
}

function getTaskMaterialUrl(taskId, userId, fileId) {
  return callCloud("getTaskMaterialUrl", { taskId, userId, fileId });
}

function createAndroidWechatCode() {
  return callCloud("createAndroidWechatCode", {});
}

function getSystemHealth() {
  return callCloud("getSystemHealth", {});
}

function getPetState() { return callCloud("getPetState", { supportsPools: true }); }
function getPetTransactions(options) { return callCloud("getPetTransactions", options || {}); }
function getPetWallet() { return clone(state().petWallet || null); }
function claimStarterPet() { return mutate("claimStarterPet", {}); }
function drawPet(poolId, currency, terms) { return mutate("drawPet", { poolId, currency, terms }); }
function careForPet(petId, action, terms) { return mutate("careForPet", { petId, action, terms }); }
function setPetDisplay(petId, enabled) { return mutate("setPetDisplay", { petId, enabled }); }

function cleanupOrphanUploads(files) {
  const candidates = (Array.isArray(files) ? files : [])
    .map((file) => ({
      fileId: String(file && file.fileId || ""),
      cloudPath: String(file && file.cloudPath || ""),
    }))
    .filter((file) => file.fileId && file.cloudPath);
  if (!candidates.length) return Promise.resolve({ deletedCount: 0 });
  return callCloud("cleanupOrphanUploads", { files: candidates })
    .catch(() => ({ deletedCount: 0, cleanupFailed: true }));
}

module.exports = {
  createAndroidWechatCode,
  CACHE_KEY,
  init,
  sync,
  fallbackToPublicSnapshot,
  findIdentityUser,
  login,
  loginWithIdentity,
  logout,
  getCurrentUser,
  getUser,
  getUserByIdentityKey,
  listUsers,
  setUserRole,
  setUserStatus,
  deletePendingUser,
  listNotices,
  getUnreadNoticeCount,
  getNotice,
  saveNotice,
  revokeNotice,
  markNoticeRead,
  updateProfile,
  createGroup,
  updateGroup,
  deleteGroup,
  assignGroupMember,
  setGroupLeader,
  applyToGroup,
  reviewGroupApplication,
  listGroups,
  getGroup,
  getUserGroup,
  listGroupApplications,
  saveCompetition,
  getCompetitionDeletionImpact,
  deleteCompetition,
  listCompetitions,
  getCompetition,
  joinCompetitionIndividually,
  createCompetitionTeam,
  convertIndividualToTeam,
  joinCompetitionTeam,
  createDirectTeamInvite,
  createTeamShareInvite,
  acceptTeamInvite,
  declineTeamInvite,
  leaveCompetitionTeam,
  getTeamDissolutionImpact,
  dissolveTeam,
  listTeamInvitations,
  getProject,
  getUserProjectForCompetition,
  listProjectsForUser,
  listAllProjects,
  listProjectContexts,
  getProjectContext,
  getCompetitionParticipantCounts,
  listCompetitionParticipants,
  submitStage,
  requestStageOfflineApproval,
  reviewStage,
  forceProjectStage,
  updateProjectMembers,
  saveTask,
  changeTaskStatus,
  deleteTask,
  getTask,
  getTaskCompletion,
  listTasks,
  confirmTaskRead,
  submitTask,
  reviewTaskSubmission,
  fetchTaskSubmissions,
  toggleTaskCompletion,
  getLeaderboard,
  adjustUserPoints,
  getAttendanceStatus,
  getAttendanceLeaderboard,
  listAttendanceRules,
  saveAttendanceRule,
  deleteAttendanceRule,
  clockIn,
  clockOut,
  resetActiveAttendanceRecords,
  getAttendanceReport,
  getAttendanceHistory,
  getAttendanceAnomalies,
  exportAttendanceExcel,
  getAuditLogs,
  adjustAttendance,
  resolveAttendanceAnomaly,
  getPointDetails,
  fetchPointDetails,
  fetchPointDetailsPage,
  getPendingReviewCount,
  uploadStageFile,
  uploadTaskFile,
  uploadAvatar,
  resolveAvatarUrl,
  resolveAvatarUrls,
  getCachedAvatarUrl,
  refreshAvatarUrl,
  getMaterialUrl,
  getTaskMaterialUrl,
  getSystemHealth,
  getPetState,
  getPetTransactions,
  getPetWallet,
  claimStarterPet,
  drawPet,
  careForPet,
  setPetDisplay,
  cleanupOrphanUploads,
  __getState: state,
};
