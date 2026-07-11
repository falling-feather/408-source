const { SCHEMA_VERSION, createInitialState } = require("../data/seed");
const {
  SUPER_ADMIN_NICKNAME,
  ROLES,
  normalizeNickname,
  resolveRole,
  isAdminRole,
} = require("../config/auth");

const STORAGE_KEY = "lab-collaboration-prototype-v2";

let memoryState = null;
let idCounter = 0;

function clone(value) {
  if (value === undefined || value === null) return value;
  return JSON.parse(JSON.stringify(value));
}

function canUseStorage() {
  return typeof wx !== "undefined" &&
    typeof wx.getStorageSync === "function" &&
    typeof wx.setStorageSync === "function";
}

function writeRaw(state) {
  const snapshot = clone(state);
  memoryState = snapshot;
  if (canUseStorage()) {
    wx.setStorageSync(STORAGE_KEY, snapshot);
  }
}

function migrateState(stored) {
  if (!stored) {
    return { state: createInitialState(), changed: true };
  }
  if (stored.schemaVersion === SCHEMA_VERSION) {
    return { state: stored, changed: false };
  }
  if (stored.schemaVersion === 2) {
    stored.schemaVersion = SCHEMA_VERSION;
    stored.settings = stored.settings || { superAdminIdentityKey: "" };
    stored.users = (stored.users || []).map((user) =>
      Object.assign(
        {
          identityKey: "",
          authSource: "local_legacy",
          avatarUrl: "",
        },
        user,
      ),
    );
    return { state: stored, changed: true };
  }
  return { state: createInitialState(), changed: true };
}

function ensureSuperAdmin(state) {
  let changed = false;
  state.settings = state.settings || { superAdminIdentityKey: "" };
  const boundIdentityKey = state.settings.superAdminIdentityKey;
  let superAdmin = boundIdentityKey
    ? state.users.find((user) => user.identityKey === boundIdentityKey)
    : state.users.find((user) => user.nickname === SUPER_ADMIN_NICKNAME);

  if (boundIdentityKey && !superAdmin) {
    state.settings.superAdminIdentityKey = "";
    changed = true;
    superAdmin = state.users.find(
      (user) => user.nickname === SUPER_ADMIN_NICKNAME,
    );
  }
  if (!superAdmin) {
    superAdmin = {
      id: "user-super-admin",
      nickname: SUPER_ADMIN_NICKNAME,
      role: ROLES.SUPER_ADMIN,
      identityKey: "",
      authSource: "local_seed",
      avatarUrl: "",
      joinedAt: new Date().toISOString(),
    };
    state.users.unshift(superAdmin);
    changed = true;
  }
  if (superAdmin.role !== ROLES.SUPER_ADMIN) {
    superAdmin.role = ROLES.SUPER_ADMIN;
    changed = true;
  }
  if (state.settings.superAdminIdentityKey) {
    state.users.forEach((user) => {
      if (user.id !== superAdmin.id && user.role === ROLES.SUPER_ADMIN) {
        user.role = ROLES.MEMBER;
        changed = true;
      }
    });
  }
  return changed;
}

function readRaw() {
  if (memoryState) return clone(memoryState);

  let stored = null;
  if (canUseStorage()) {
    stored = wx.getStorageSync(STORAGE_KEY);
  }
  const migration = migrateState(stored);
  stored = migration.state;
  const changed = ensureSuperAdmin(stored) || migration.changed;
  memoryState = clone(stored);
  if (changed && canUseStorage()) {
    wx.setStorageSync(STORAGE_KEY, memoryState);
  }
  return clone(memoryState);
}

function mutate(mutator) {
  const state = readRaw();
  const result = mutator(state);
  ensureSuperAdmin(state);
  writeRaw(state);
  return clone(result);
}

function createId(prefix) {
  idCounter += 1;
  return [
    prefix,
    Date.now().toString(36),
    idCounter.toString(36),
    Math.random().toString(36).slice(2, 7),
  ].join("-");
}

function now() {
  return new Date().toISOString();
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

function findUser(state, userId) {
  return state.users.find((user) => user.id === userId);
}

function requireKnownUser(state, userId) {
  const user = findUser(state, userId);
  if (!user) throw new Error("用户不存在，请重新登录");
  return user;
}

function requireAdminUser(state, userId) {
  const user = requireKnownUser(state, userId);
  if (!isAdminRole(user.role)) throw new Error("仅管理员可执行此操作");
  return user;
}

function scoreForUser(state, userId) {
  return state.pointLedger
    .filter((entry) => entry.userId === userId)
    .reduce((sum, entry) => sum + Number(entry.amount || 0), 0);
}

function decorateUser(state, user) {
  return Object.assign({}, user, {
    points: scoreForUser(state, user.id),
  });
}

function init() {
  return readRaw();
}

function login(nickname) {
  const normalized = normalizeNickname(nickname);
  if (!normalized) throw new Error("请输入昵称");
  if (normalized.length > 20) throw new Error("昵称不能超过20个字符");

  return mutate((state) => {
    let user = state.users.find((item) => item.nickname === normalized);
    if (
      normalized === SUPER_ADMIN_NICKNAME &&
      state.settings.superAdminIdentityKey
    ) {
      throw new Error("最高管理员已绑定微信身份，请使用微信快捷登录");
    }
    if (!user) {
      user = {
        id: createId("user"),
        nickname: normalized,
        role: resolveRole(
          normalized,
          ROLES.MEMBER,
          "",
          state.settings.superAdminIdentityKey,
        ),
        identityKey: "",
        authSource: "local_preview",
        avatarUrl: "",
        joinedAt: now(),
      };
      state.users.push(user);
    } else {
      user.role = resolveRole(
        normalized,
        user.role,
        user.identityKey,
        state.settings.superAdminIdentityKey,
      );
    }
    state.currentUserId = user.id;
    return decorateUser(state, user);
  });
}

function loginWithIdentity(identity, nickname) {
  const identityKey = String(identity && identity.identityKey || "").trim();
  if (!identityKey) throw new Error("微信身份无效，请重新登录");

  return mutate((state) => {
    let user = state.users.find((item) => item.identityKey === identityKey);
    const normalized = normalizeNickname(nickname || (user && user.nickname));
    if (!user && !normalized) throw new Error("请设置实验室称呼");
    if (normalized.length > 20) throw new Error("称呼不能超过20个字符");

    if (
      normalized === SUPER_ADMIN_NICKNAME &&
      state.settings.superAdminIdentityKey &&
      state.settings.superAdminIdentityKey !== identityKey
    ) {
      throw new Error("该最高管理员称呼已与其他微信身份绑定");
    }

    if (!user) {
      user = state.users.find(
        (item) => item.nickname === normalized && !item.identityKey,
      );
      if (!user) {
        user = {
          id: createId("user"),
          nickname: normalized,
          role: ROLES.MEMBER,
          joinedAt: now(),
        };
        state.users.push(user);
      }
      user.identityKey = identityKey;
    }

    if (normalized) user.nickname = normalized;
    user.authSource = identity.source || "wechat";
    user.avatarUrl = identity.avatarUrl || user.avatarUrl || "";

    if (
      !state.settings.superAdminIdentityKey &&
      user.nickname === SUPER_ADMIN_NICKNAME
    ) {
      state.settings.superAdminIdentityKey = identityKey;
    }
    user.role = resolveRole(
      user.nickname,
      user.role,
      identityKey,
      state.settings.superAdminIdentityKey,
    );
    state.currentUserId = user.id;
    return decorateUser(state, user);
  });
}

function logout() {
  mutate((state) => {
    state.currentUserId = "";
  });
}

function getCurrentUser() {
  const state = readRaw();
  const user = findUser(state, state.currentUserId);
  return user ? clone(decorateUser(state, user)) : null;
}

function getUser(userId) {
  const state = readRaw();
  const user = findUser(state, userId);
  return user ? clone(decorateUser(state, user)) : null;
}

function getUserByIdentityKey(identityKey) {
  const state = readRaw();
  const user = state.users.find((item) => item.identityKey === identityKey);
  return user ? clone(decorateUser(state, user)) : null;
}

function listUsers() {
  const state = readRaw();
  return state.users
    .map((user) => decorateUser(state, user))
    .sort((a, b) => a.joinedAt.localeCompare(b.joinedAt));
}

function setUserRole(targetUserId, role, actorUserId) {
  return mutate((state) => {
    const actor = requireKnownUser(state, actorUserId);
    if (actor.role !== ROLES.SUPER_ADMIN) {
      throw new Error("仅最高管理员可调整成员身份");
    }
    const target = requireKnownUser(state, targetUserId);
    if (
      target.nickname === SUPER_ADMIN_NICKNAME ||
      (state.settings.superAdminIdentityKey &&
        target.identityKey === state.settings.superAdminIdentityKey)
    ) {
      throw new Error("最高管理员身份不可移除");
    }
    if (![ROLES.ADMIN, ROLES.MEMBER].includes(role)) {
      throw new Error("无效的成员身份");
    }
    target.role = role;
    return decorateUser(state, target);
  });
}

function normalizeStages(stages) {
  if (!Array.isArray(stages) || stages.length === 0) {
    throw new Error("至少需要设置一个项目节点");
  }
  const ids = {};
  return stages.map((stage) => {
    const name = String(stage.name || "").trim();
    const weight = Number(stage.weight);
    const id = String(stage.id || createId("stage"));
    if (!name) throw new Error("节点名称不能为空");
    if (!Number.isFinite(weight) || weight <= 0) {
      throw new Error("节点权值必须大于0");
    }
    if (ids[id]) throw new Error("节点标识重复，请重新添加节点");
    ids[id] = true;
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

function saveCompetition(payload, actorUserId) {
  return mutate((state) => {
    requireAdminUser(state, actorUserId);
    const title = String(payload.title || "").trim();
    const description = String(payload.description || "").trim();
    const level = String(payload.level || "A").toUpperCase();
    const startDate = String(payload.startDate || "");
    const endDate = String(payload.endDate || "");
    const participationMode = String(payload.participationMode || "both");
    const stages = normalizeStages(payload.stages);
    const totalPoints = Number(payload.totalPoints);
    const stageTotal = stages.reduce((sum, stage) => sum + stage.weight, 0);

    if (!title) throw new Error("请输入比赛名称");
    if (!["A", "B", "C"].includes(level)) throw new Error("比赛级别无效");
    if (!startDate || !endDate) throw new Error("请设置起止日期");
    if (startDate > endDate) throw new Error("结束日期不能早于开始日期");
    if (!["individual", "team", "both"].includes(participationMode)) {
      throw new Error("参与方式无效");
    }
    if (!Number.isFinite(totalPoints) || totalPoints <= 0) {
      throw new Error("比赛总价值必须大于0");
    }
    if (Math.abs(stageTotal - totalPoints) > 0.0001) {
      throw new Error("各节点权值之和必须等于比赛总价值");
    }

    const existing = payload.id
      ? state.competitions.find((item) => item.id === payload.id)
      : null;

    if (payload.id && !existing) throw new Error("比赛不存在");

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
              throw new Error("已有通过记录的节点不能删除");
            }
            if (Number(nextStage.weight) !== Number(oldStage.weight)) {
              throw new Error("已有通过记录的节点不能修改权值");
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
      return existing;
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
      createdBy: actorUserId,
      createdAt: now(),
      updatedAt: now(),
    };
    state.competitions.unshift(competition);
    return competition;
  });
}

function listCompetitions() {
  return readRaw().competitions.sort((a, b) =>
    b.updatedAt.localeCompare(a.updatedAt),
  );
}

function getCompetition(competitionId) {
  const competition = readRaw().competitions.find(
    (item) => item.id === competitionId,
  );
  return clone(competition || null);
}

function findProjectForUser(state, competitionId, userId) {
  return state.projects.find(
    (project) =>
      project.competitionId === competitionId &&
      project.memberIds.includes(userId),
  );
}

function assertCanJoinCompetition(state, competitionId, userId) {
  requireKnownUser(state, userId);
  const competition = state.competitions.find(
    (item) => item.id === competitionId,
  );
  if (!competition || competition.status !== "published") {
    throw new Error("比赛不存在或尚未发布");
  }
  if (today() > competition.endDate) throw new Error("比赛已经结束");
  if (findProjectForUser(state, competitionId, userId)) {
    throw new Error("你已经参与本比赛");
  }
  return competition;
}

function createProject(competition, userId, mode, teamCode) {
  const createdAt = now();
  return {
    id: createId("project"),
    competitionId: competition.id,
    mode,
    teamCode: teamCode || "",
    memberIds: [userId],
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
    createdBy: userId,
    createdAt,
    updatedAt: createdAt,
  };
}

function createTeamCode(state) {
  let code = "";
  do {
    const characters = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    code = "";
    for (let index = 0; index < 6; index += 1) {
      code += characters[Math.floor(Math.random() * characters.length)];
    }
  } while (state.projects.some((project) => project.teamCode === code));
  return code;
}

function joinCompetitionIndividually(competitionId, userId) {
  return mutate((state) => {
    const competition = assertCanJoinCompetition(state, competitionId, userId);
    if (competition.participationMode === "team") {
      throw new Error("该比赛仅支持组队参与");
    }
    const project = createProject(competition, userId, "individual", "");
    state.projects.push(project);
    return project;
  });
}

function createCompetitionTeam(competitionId, userId) {
  return mutate((state) => {
    const competition = assertCanJoinCompetition(state, competitionId, userId);
    if (competition.participationMode === "individual") {
      throw new Error("该比赛仅支持个人参与");
    }
    const project = createProject(
      competition,
      userId,
      "team",
      createTeamCode(state),
    );
    state.projects.push(project);
    return project;
  });
}

function joinCompetitionTeam(competitionId, userId, teamCode) {
  const normalizedCode = String(teamCode || "").trim().toUpperCase();
  if (!normalizedCode) throw new Error("请输入组队码");

  return mutate((state) => {
    assertCanJoinCompetition(state, competitionId, userId);
    const project = state.projects.find(
      (item) =>
        item.competitionId === competitionId &&
        item.mode === "team" &&
        item.teamCode === normalizedCode,
    );
    if (!project) throw new Error("未找到对应队伍");
    const hasStarted = project.stageStates.some((stageState) =>
      ["submitted", "rejected", "approved"].includes(stageState.status),
    );
    if (hasStarted) throw new Error("该队伍已开始提交材料，不能再加入");
    project.memberIds.push(userId);
    project.updatedAt = now();
    return project;
  });
}

function getProject(projectId) {
  const project = readRaw().projects.find((item) => item.id === projectId);
  return clone(project || null);
}

function getUserProjectForCompetition(competitionId, userId) {
  const state = readRaw();
  return clone(findProjectForUser(state, competitionId, userId) || null);
}

function listProjectsForUser(userId) {
  return readRaw().projects
    .filter((project) => project.memberIds.includes(userId))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

function listAllProjects() {
  return readRaw().projects.sort((a, b) =>
    b.updatedAt.localeCompare(a.updatedAt),
  );
}

function buildProjectContext(state, project) {
  return {
    project,
    competition:
      state.competitions.find((item) => item.id === project.competitionId) || null,
    members: project.memberIds
      .map((userId) => findUser(state, userId))
      .filter(Boolean)
      .map((user) => decorateUser(state, user)),
  };
}

function listProjectContexts(userId, includeAll) {
  const state = readRaw();
  return state.projects
    .filter((project) => includeAll || project.memberIds.includes(userId))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .map((project) => buildProjectContext(state, project));
}

function getProjectContext(projectId) {
  const state = readRaw();
  const project = state.projects.find((item) => item.id === projectId);
  return project ? buildProjectContext(state, project) : null;
}

function getCompetitionParticipantCounts() {
  const state = readRaw();
  return state.projects.reduce((counts, project) => {
    counts[project.competitionId] =
      (counts[project.competitionId] || 0) + project.memberIds.length;
    return counts;
  }, {});
}

function listCompetitionParticipants(competitionId) {
  const state = readRaw();
  const result = [];
  state.projects
    .filter((project) => project.competitionId === competitionId)
    .forEach((project) => {
      project.memberIds.forEach((userId) => {
        const user = findUser(state, userId);
        if (!user) return;
        result.push({
          id: user.id,
          nickname: user.nickname,
          role: user.role,
          projectId: project.id,
          mode: project.mode,
          teamCode: project.teamCode,
          teamSize: project.memberIds.length,
          joinedAt: project.createdAt,
        });
      });
    });
  return result.sort((a, b) => a.nickname.localeCompare(b.nickname, "zh-CN"));
}

function submitStage(projectId, stageId, userId, material) {
  return mutate((state) => {
    requireKnownUser(state, userId);
    const project = state.projects.find((item) => item.id === projectId);
    if (!project) throw new Error("项目不存在");
    if (!project.memberIds.includes(userId)) throw new Error("你不是该项目成员");
    if (project.activeStageId !== stageId) throw new Error("当前节点尚未解锁");
    const stageState = project.stageStates.find(
      (item) => item.stageId === stageId,
    );
    if (!stageState || !["pending", "rejected"].includes(stageState.status)) {
      throw new Error("当前节点不能提交");
    }
    const fileName = String(material.fileName || "").trim();
    const note = String(material.note || "").trim();
    if (!fileName && !note) throw new Error("请选择材料或填写提交说明");

    stageState.material = {
      fileName,
      fileSize: Number(material.fileSize || 0),
      tempFilePath: String(material.tempFilePath || ""),
      note,
      submittedBy: userId,
      submittedAt: now(),
    };
    stageState.status = "submitted";
    project.updatedAt = now();
    return project;
  });
}

function reviewStage(projectId, stageId, actorUserId, action, comment) {
  return mutate((state) => {
    requireAdminUser(state, actorUserId);
    const project = state.projects.find((item) => item.id === projectId);
    if (!project) throw new Error("项目不存在");
    const competition = state.competitions.find(
      (item) => item.id === project.competitionId,
    );
    const stage = competition.stages.find((item) => item.id === stageId);
    const stageState = project.stageStates.find(
      (item) => item.stageId === stageId,
    );
    if (!stage || !stageState) throw new Error("节点不存在");
    if (stageState.status !== "submitted") throw new Error("当前没有待审核材料");
    if (!["approve", "reject"].includes(action)) throw new Error("审核操作无效");
    const reviewComment = String(comment || "").trim();
    if (action === "reject" && !reviewComment) {
      throw new Error("驳回时请填写批注");
    }

    const reviewedAt = now();
    stageState.reviewComment = reviewComment;
    stageState.reviewedBy = actorUserId;
    stageState.reviewedAt = reviewedAt;
    stageState.reviewHistory = stageState.reviewHistory || [];
    stageState.reviewHistory.push({
      action,
      comment: reviewComment,
      reviewedBy: actorUserId,
      reviewedAt,
    });

    if (action === "reject") {
      stageState.status = "rejected";
      project.updatedAt = reviewedAt;
      return project;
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
        detail: stage.name + "审核通过",
        createdAt: reviewedAt,
        approvedBy: actorUserId,
      });
    });

    syncProjectStages(project, competition.stages);
    return project;
  });
}

function saveTask(payload, actorUserId) {
  return mutate((state) => {
    requireAdminUser(state, actorUserId);
    const title = String(payload.title || "").trim();
    const description = String(payload.description || "").trim();
    const dueDate = String(payload.dueDate || "");
    if (!title) throw new Error("请输入任务名称");
    if (!dueDate) throw new Error("请选择截止日期");
    const task = {
      id: createId("task"),
      title,
      description,
      dueDate,
      status: "published",
      createdBy: actorUserId,
      createdAt: now(),
    };
    state.tasks.unshift(task);
    return task;
  });
}

function listTasks(userId) {
  const state = readRaw();
  return state.tasks.map((task) => {
    const completion = state.taskCompletions.find(
      (item) => item.taskId === task.id && item.userId === userId,
    );
    return Object.assign({}, task, {
      completed: Boolean(completion),
      completedAt: completion ? completion.completedAt : "",
    });
  });
}

function toggleTaskCompletion(taskId, userId) {
  return mutate((state) => {
    requireKnownUser(state, userId);
    if (!state.tasks.some((task) => task.id === taskId)) {
      throw new Error("任务不存在");
    }
    const index = state.taskCompletions.findIndex(
      (item) => item.taskId === taskId && item.userId === userId,
    );
    if (index >= 0) {
      state.taskCompletions.splice(index, 1);
      return false;
    }
    state.taskCompletions.push({ taskId, userId, completedAt: now() });
    return true;
  });
}

function getLeaderboard() {
  const state = readRaw();
  return state.users
    .map((user) => decorateUser(state, user))
    .sort((a, b) => b.points - a.points || a.nickname.localeCompare(b.nickname, "zh-CN"))
    .map((user, index) => Object.assign({}, user, { rank: index + 1 }));
}

function getPointDetails(userId) {
  const state = readRaw();
  return state.pointLedger
    .filter((entry) => entry.userId === userId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function getPendingReviewCount() {
  return readRaw().projects.reduce(
    (count, project) =>
      count +
      project.stageStates.filter((stageState) => stageState.status === "submitted")
        .length,
    0,
  );
}

function resetLocalData() {
  const state = createInitialState();
  writeRaw(state);
  return clone(state);
}

module.exports = {
  STORAGE_KEY,
  init,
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
  resetLocalData,
  __getState: readRaw,
};
