const runtime = require("../config/runtime");

const CACHE_KEY = "lab-cloud-snapshot-v1";

let cloudInitialized = false;
let memoryState = null;
let syncPromise = null;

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
  if (cached && cached.schemaVersion) memoryState = cached;
}

function writeCache(snapshot) {
  memoryState = snapshot ? clone(snapshot) : null;
  if (typeof wx === "undefined") return;
  if (memoryState && wx.setStorageSync) {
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
  return memoryState || {
    currentUserId: "",
    users: [],
    competitions: [],
    projects: [],
    participations: [],
    tasks: [],
    taskCompletions: [],
    pointLedger: [],
  };
}

function findUser(userId) {
  return state().users.find((user) => user.id === userId);
}

function init() {
  ensureCloud();
  loadCache();
  return Promise.resolve(clone(memoryState));
}

function sync() {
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
  await sync();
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

async function saveCompetition(payload) {
  const result = await mutate("saveCompetition", payload);
  return getCompetition(result.competitionId);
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

function listTasks(userId) {
  const snapshot = state();
  return clone(
    snapshot.tasks.map((task) => {
      const completion = snapshot.taskCompletions.find(
        (item) => item.taskId === task.id && item.userId === userId,
      );
      return Object.assign({}, task, {
        completed: Boolean(completion),
        completedAt: completion ? completion.completedAt : "",
      });
    }),
  );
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
  if (!file || !file.path) return Promise.reject(new Error("请选择材料文件"));
  if (Number(file.size || 0) > 20 * 1024 * 1024) {
    return Promise.reject(new Error("材料大小不能超过20MB"));
  }
  const cloudPath = [
    "lab-submissions",
    user.id,
    `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${sanitizeFileName(file.name)}`,
  ].join("/");
  return new Promise((resolve, reject) => {
    wx.cloud.uploadFile({
      cloudPath,
      filePath: file.path,
      success(result) {
        if (!result.fileID) {
          reject(new Error("云存储未返回文件标识"));
          return;
        }
        resolve({
          fileId: result.fileID,
          cloudPath,
          fileName: file.name || "",
          fileSize: Number(file.size || 0),
        });
      },
      fail() {
        reject(new Error("材料上传失败，请检查网络后重试"));
      },
    });
  });
}

function getMaterialUrl(projectId, stageId) {
  return callCloud("getMaterialUrl", { projectId, stageId });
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
  saveCompetition,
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
  listTasks,
  toggleTaskCompletion,
  getLeaderboard,
  getPointDetails,
  getPendingReviewCount,
  uploadStageFile,
  getMaterialUrl,
  __getState: state,
};
