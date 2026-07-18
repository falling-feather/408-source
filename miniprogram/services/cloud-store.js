const runtime = require("../config/runtime");

const CACHE_KEY = "lab-cloud-snapshot-v1";
const DEFAULT_SYNC_MAX_AGE_MS = 15000;
const TASK_COMPLETION_RULES = ["read", "submission", "auto", "review"];

let cloudInitialized = false;
let memoryState = null;
let syncPromise = null;
let lastSyncAt = 0;
let memoryRevision = 0;
const avatarUrlCache = Object.create(null);

function emptyState() {
  return {
    currentUserId: "",
    users: [],
    groups: [],
    groupApplications: [],
    competitions: [],
    projects: [],
    participations: [],
    tasks: [],
    taskCompletions: [],
    pointLedger: [],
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
  normalized.participations = Array.isArray(normalized.participations)
    ? normalized.participations
    : [];
  normalized.tasks = Array.isArray(normalized.tasks) ? normalized.tasks : [];
  normalized.taskCompletions = Array.isArray(normalized.taskCompletions)
    ? normalized.taskCompletions
    : [];
  normalized.tasks = normalized.tasks.map((task) => Object.assign({}, task, {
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
  const cached = wx.getStorageSync(CACHE_KEY);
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
      fail() {
        if (wx.setStorageSync) wx.setStorageSync(CACHE_KEY, memoryState);
      },
    });
  } else if (memoryState && wx.setStorageSync) {
    wx.setStorageSync(CACHE_KEY, memoryState);
  } else if (!memoryState && wx.removeStorageSync) {
    wx.removeStorageSync(CACHE_KEY);
  }
}

function callCloud(action, payload) {
  ensureCloud();
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error("云端服务响应超时，请稍后重试"));
    }, runtime.cloud.timeoutMs);

    wx.cloud.callFunction({
      name: runtime.cloud.apiFunctionName,
      data: { action, payload: payload || {} },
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
  const data = await callCloud("login", { nickname });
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
  const data = await callCloud(action, payload);
  const result = applyCloudData(data) || {};
  return result;
}

async function setUserRole(targetUserId, role) {
  const result = await mutate("setUserRole", { targetUserId, role });
  return getUser(result.userId);
}

async function updateProfile(payload) {
  const result = await mutate("updateProfile", {
    nickname: payload && payload.nickname,
    avatarUrl: payload && payload.avatarUrl,
  });
  Object.keys(avatarUrlCache).forEach((key) => delete avatarUrlCache[key]);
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

async function joinCompetitionTeam(competitionId, userId, teamCode) {
  const result = await mutate("joinCompetitionTeam", {
    competitionId,
    teamCode,
  });
  return getProject(result.projectId);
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

async function reviewStage(projectId, stageId, actorUserId, action, comment) {
  const result = await mutate("reviewStage", {
    projectId,
    stageId,
    reviewAction: action,
    comment,
  });
  return getProject(result.projectId);
}

async function saveTask(payload) {
  const result = await mutate("saveTask", payload);
  return clone(state().tasks.find((task) => task.id === result.taskId) || null);
}

function getTask(taskId) {
  return clone(state().tasks.find((task) => task.id === taskId) || null);
}

function automaticTaskCompletion(task, userId) {
  if (!task || task.completionRule !== "auto" || !task.autoCompleteAt) return null;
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

function getPointDetails(userId) {
  return clone(
    state().pointLedger
      .filter((entry) => entry.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
  );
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
  const cloudPath = `lab-avatars/${user.id}/avatar.jpg`;
  return new Promise((resolve, reject) => {
    wx.cloud.uploadFile({
      cloudPath,
      filePath: tempFilePath,
      success(result) {
        if (!result.fileID) {
          reject(new Error("云存储未返回头像标识"));
          return;
        }
        Object.keys(avatarUrlCache).forEach((key) => delete avatarUrlCache[key]);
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

function resolveAvatarUrl(avatarUrl, cacheToken) {
  const fileId = String(avatarUrl || "");
  if (!fileId || !fileId.startsWith("cloud://")) {
    return Promise.resolve(fileId);
  }
  const cacheKey = avatarCacheKey(fileId, cacheToken);
  if (avatarUrlCache[cacheKey]) return Promise.resolve(avatarUrlCache[cacheKey]);
  ensureCloud();
  return new Promise((resolve) => {
    wx.cloud.getTempFileURL({
      fileList: [fileId],
      success(result) {
        const file = result && result.fileList && result.fileList[0];
        const url = file && file.tempFileURL ? file.tempFileURL : "";
        if (url) avatarUrlCache[cacheKey] = url;
        resolve(url);
      },
      fail() {
        resolve("");
      },
    });
  });
}

function resolveAvatarUrls(users) {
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
    if (avatarUrlCache[key]) {
      urls[entry.id] = avatarUrlCache[key];
      return;
    }
    pending.push(Object.assign(entry, { cacheKey: key }));
  });
  if (!pending.length) return Promise.resolve(urls);
  ensureCloud();
  const uniqueFileIds = Array.from(new Set(pending.map((entry) => entry.fileId)));
  return new Promise((resolve) => {
    wx.cloud.getTempFileURL({
      fileList: uniqueFileIds,
      success(result) {
        const byFileId = (result && result.fileList || []).reduce((map, file) => {
          map[file.fileID] = file.tempFileURL || "";
          return map;
        }, {});
        pending.forEach((entry) => {
          const url = byFileId[entry.fileId] || "";
          urls[entry.id] = url;
          if (url) avatarUrlCache[entry.cacheKey] = url;
        });
        resolve(urls);
      },
      fail() {
        pending.forEach((entry) => { urls[entry.id] = ""; });
        resolve(urls);
      },
    });
  });
}

function getMaterialUrl(projectId, stageId) {
  return callCloud("getMaterialUrl", { projectId, stageId });
}

function getTaskMaterialUrl(taskId, userId, fileId) {
  return callCloud("getTaskMaterialUrl", { taskId, userId, fileId });
}

module.exports = {
  CACHE_KEY,
  init,
  sync,
  findIdentityUser,
  login,
  loginWithIdentity,
  logout,
  getCurrentUser,
  getUser,
  getUserByIdentityKey,
  listUsers,
  setUserRole,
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
  joinCompetitionTeam,
  getProject,
  getUserProjectForCompetition,
  listProjectsForUser,
  listAllProjects,
  listProjectContexts,
  getProjectContext,
  getCompetitionParticipantCounts,
  listCompetitionParticipants,
  submitStage,
  reviewStage,
  saveTask,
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
  getPointDetails,
  getPendingReviewCount,
  uploadStageFile,
  uploadTaskFile,
  uploadAvatar,
  resolveAvatarUrl,
  resolveAvatarUrls,
  getMaterialUrl,
  getTaskMaterialUrl,
  __getState: state,
};
