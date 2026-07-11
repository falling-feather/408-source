const SUPER_ADMIN_NICKNAME = "落入白川的羽";

const ROLES = {
  SUPER_ADMIN: "super_admin",
  ADMIN: "admin",
  MEMBER: "member",
};

const SCHEMA_VERSION = 4;
const MAX_TEAM_SIZE = 20;
const MAX_FILE_SIZE = 20 * 1024 * 1024;
const MAX_AUDIT_LOGS = 500;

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
    },
    users: [],
    competitions: [],
    projects: [],
    tasks: [],
    taskCompletions: [],
    pointLedger: [],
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
  next.users = Array.isArray(next.users) ? next.users : [];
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
  next.auditLogs = Array.isArray(next.auditLogs) ? next.auditLogs : [];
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

function publicUser(state, user) {
  return {
    id: user.id,
    nickname: user.nickname,
    role: user.role,
    avatarUrl: user.avatarUrl || "",
    authSource: "wechat_cloud",
    joinedAt: user.joinedAt,
    points: pointsForUser(state, user.id),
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

function createSnapshot(state, openid) {
  const user = requireUser(state, openid);
  const admin = isAdminRole(user.role);
  const visibleProjects = admin
    ? state.projects
    : state.projects.filter((project) => project.memberIds.includes(user.id));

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
    tasks: clone(state.tasks.filter((task) => task.status === "published")),
    taskCompletions: clone(
      admin
        ? state.taskCompletions
        : state.taskCompletions.filter((item) => item.userId === user.id),
    ),
    pointLedger: clone(state.pointLedger),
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
  const actor = requireAdmin(state, openid);
  const title = requireText(payload.title, "任务名称", 80);
  const description = optionalText(payload.description, "任务说明", 2000);
  const dueDate = String(payload.dueDate || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) {
    throw new DomainError("VALIDATION_ERROR", "请选择有效的截止日期");
  }
  const task = {
    id: createId("task"),
    title,
    description,
    dueDate,
    status: "published",
    createdBy: actor.id,
    createdAt: now(),
  };
  state.tasks.unshift(task);
  pushAudit(state, actor, "create_task", "task", task.id, title);
  return { taskId: task.id };
}

function toggleTask(state, openid, payload) {
  const user = requireUser(state, openid);
  const taskId = String(payload.taskId || "");
  if (!state.tasks.some((task) => task.id === taskId)) {
    throw new DomainError("NOT_FOUND", "任务不存在");
  }
  const index = state.taskCompletions.findIndex(
    (item) => item.taskId === taskId && item.userId === user.id,
  );
  if (index >= 0) {
    state.taskCompletions.splice(index, 1);
    pushAudit(state, user, "reopen_task", "task", taskId, "");
    return { taskId, completed: false };
  }
  state.taskCompletions.push({ taskId, userId: user.id, completedAt: now() });
  pushAudit(state, user, "complete_task", "task", taskId, "");
  return { taskId, completed: true };
}

function dispatchMutation(state, openid, unionid, action, payload) {
  const next = ensureState(state);
  const data = payload || {};
  let result;
  switch (action) {
    case "login":
      result = login(next, openid, unionid, data);
      break;
    case "setUserRole":
      result = setUserRole(next, openid, data);
      break;
    case "saveCompetition":
      result = saveCompetition(next, openid, data);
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
    case "toggleTaskCompletion":
      result = toggleTask(next, openid, data);
      break;
    default:
      throw new DomainError("UNKNOWN_ACTION", "不支持的云端操作");
  }
  next.updatedAt = now();
  return { state: next, result };
}

function getSession(state, openid) {
  const next = ensureState(state);
  const user = findUserByOpenid(next, openid);
  if (!user) return { needsProfile: true, snapshot: null };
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
  DomainError,
  ROLES,
  SCHEMA_VERSION,
  SUPER_ADMIN_NICKNAME,
  createInitialState,
  createSnapshot,
  dispatchMutation,
  ensureState,
  findUserByOpenid,
  getMaterial,
  getSession,
};
