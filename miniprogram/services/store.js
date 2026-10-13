const { SCHEMA_VERSION, createInitialState } = require("../data/seed");
const {
  SUPER_ADMIN_NICKNAME,
  ROLES,
  normalizeNickname,
  resolveRole,
  isAdminRole,
} = require("../config/auth");

const STORAGE_KEY = "lab-collaboration-prototype-v2";
const TASK_COMPLETION_RULES = ["read", "submission", "auto", "review"];
const TASK_STATUSES = ["published", "closed", "withdrawn"];
const MAX_TASK_FILES = 6;
const MAX_TEAM_SIZE = 20;
const TEAM_SHARE_INVITE_TTL_MS = 30 * 60 * 1000;
const TEAM_DIRECT_INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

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

function normalizeTaskState(state) {
  state.tasks = Array.isArray(state.tasks) ? state.tasks : [];
  state.taskCompletions = Array.isArray(state.taskCompletions)
    ? state.taskCompletions
    : [];
  state.tasks.forEach((task) => {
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
  });
  state.taskCompletions.forEach((completion) => {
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
}

function normalizeTeamState(state) {
  state.projects = Array.isArray(state.projects) ? state.projects : [];
  state.teamInvitations = Array.isArray(state.teamInvitations)
    ? state.teamInvitations
    : [];
  state.projects.forEach((project) => {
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
  });
}

function migrateState(stored) {
  if (!stored) {
    return { state: createInitialState(), changed: true };
  }
  if (stored.schemaVersion === SCHEMA_VERSION) {
    return { state: stored, changed: false };
  }
  if ([2, 3, 4, 5, 6].includes(stored.schemaVersion)) {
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
    stored.groups = Array.isArray(stored.groups) ? stored.groups : [];
    stored.groupApplications = Array.isArray(stored.groupApplications)
      ? stored.groupApplications
      : [];
    normalizeTaskState(stored);
    normalizeTeamState(stored);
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
  normalizeTaskState(stored);
  normalizeTeamState(stored);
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
  return new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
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

function requireSuperAdminUser(state, userId) {
  const user = requireKnownUser(state, userId);
  if (user.role !== ROLES.SUPER_ADMIN) {
    throw new Error("仅最高管理员可执行此操作");
  }
  return user;
}

function scoreForUser(state, userId) {
  return state.pointLedger
    .filter((entry) => entry.userId === userId)
    .reduce((sum, entry) => sum + Number(entry.amount || 0), 0);
}

function findGroup(state, groupId) {
  return (state.groups || []).find((group) => group.id === groupId);
}

function findGroupForUser(state, userId) {
  return (state.groups || []).find(
    (group) => (group.memberIds || []).includes(userId),
  ) || null;
}

function decorateGroup(state, group) {
  const leader = group.leaderId ? findUser(state, group.leaderId) : null;
  return Object.assign({}, group, {
    memberIds: (group.memberIds || []).slice(),
    memberCount: (group.memberIds || []).length,
    leaderName: leader ? leader.nickname : "未设置",
  });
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
  if ((task.scope || "global") === "global") return true;
  const group = findGroup(state, task.groupId);
  return isAdminRole(user.role) || Boolean(
    group && group.memberIds.includes(user.id),
  );
}

function canManageTask(state, user, task) {
  if (!task || !user) return false;
  if ((task.scope || "global") === "global") return isAdminRole(user.role);
  return canManageGroupTasks(state, user, task.groupId);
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
  let changed = false;
  state.tasks
    .filter((task) => {
      if (task.status !== "published" || task.completionRule !== "auto") return false;
      const dueAt = new Date(task.autoCompleteAt || "").getTime();
      const currentAt = new Date(referenceTime || Date.now()).getTime();
      return Number.isFinite(dueAt) && Number.isFinite(currentAt) && currentAt >= dueAt;
    })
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
          changed = true;
        }
        if (
          completion.status === "completed" &&
          revalueTaskCompletionPoints(
            state,
            task,
            completion,
            task.createdBy,
            "任务到达设定时间后自动完成",
          )
        ) {
          changed = true;
        }
      });
    });
  return changed;
}

function decorateUser(state, user) {
  const group = findGroupForUser(state, user.id);
  return Object.assign({}, user, {
    points: scoreForUser(state, user.id),
    groupId: group ? group.id : "",
    groupName: group ? group.name : "未分组",
    isGroupLeader: Boolean(group && group.leaderId === user.id),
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

function updateProfile(payload) {
  const data = payload || {};
  const nickname = normalizeNickname(data.nickname);
  if (!nickname) throw new Error("请输入昵称");
  if (nickname.length > 20) throw new Error("昵称不能超过20个字符");

  return mutate((state) => {
    const user = requireKnownUser(state, state.currentUserId);
    const nicknameOwner = state.users.find(
      (item) => item.nickname === nickname && item.id !== user.id,
    );
    if (nicknameOwner) throw new Error("该昵称已被其他成员使用");
    if (user.role === ROLES.SUPER_ADMIN && nickname !== SUPER_ADMIN_NICKNAME) {
      throw new Error("本地验收最高管理员请保留默认昵称");
    }
    user.nickname = nickname;
    if (Object.prototype.hasOwnProperty.call(data, "avatarUrl")) {
      const avatarUrl = String(data.avatarUrl || "").trim();
      if (avatarUrl.length > 512) throw new Error("头像地址无效");
      user.avatarUrl = avatarUrl;
    }
    return decorateUser(state, user);
  });
}

function uploadAvatar(tempFilePath) {
  if (!tempFilePath) return Promise.reject(new Error("请选择头像"));
  return Promise.resolve({ fileId: String(tempFilePath) });
}

function resolveAvatarUrl(avatarUrl) {
  return Promise.resolve(String(avatarUrl || ""));
}

function getCachedAvatarUrl(avatarUrl) {
  return String(avatarUrl || "");
}

function refreshAvatarUrl(avatarUrl) {
  return resolveAvatarUrl(avatarUrl);
}

function resolveAvatarUrls(users) {
  return Promise.resolve((Array.isArray(users) ? users : []).reduce((result, user) => {
    result[user.id] = String(user.avatarUrl || "");
    return result;
  }, {}));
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

function createGroup(payload, actorUserId) {
  return mutate((state) => {
    const actor = requireAdminUser(state, actorUserId);
    const name = String(payload.name || "").trim();
    const description = String(payload.description || "").trim();
    if (!name) throw new Error("请输入小组名称");
    if (name.length > 40) throw new Error("小组名称不能超过40个字符");
    if (description.length > 500) throw new Error("小组说明不能超过500个字符");
    if (state.groups.some((group) => group.name === name)) {
      throw new Error("已存在同名小组");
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
    return decorateGroup(state, group);
  });
}

function updateGroup(payload, actorUserId) {
  return mutate((state) => {
    requireAdminUser(state, actorUserId);
    const group = findGroup(state, String(payload.groupId || ""));
    if (!group) throw new Error("小组不存在");
    const name = String(payload.name || "").trim();
    const description = String(payload.description || "").trim();
    if (!name) throw new Error("请输入小组名称");
    if (name.length > 40) throw new Error("小组名称不能超过40个字符");
    if (description.length > 500) throw new Error("小组说明不能超过500个字符");
    if (state.groups.some((item) => item.id !== group.id && item.name === name)) {
      throw new Error("已存在同名小组");
    }
    group.name = name;
    group.description = description;
    group.updatedAt = now();
    return decorateGroup(state, group);
  });
}

function removeUserFromAllGroups(state, userId) {
  state.groups.forEach((group) => {
    const memberIndex = group.memberIds.indexOf(userId);
    if (memberIndex < 0) return;
    group.memberIds.splice(memberIndex, 1);
    if (group.leaderId === userId) group.leaderId = "";
    group.updatedAt = now();
  });
}

function assignGroupMember(groupId, userId, actorUserId) {
  return mutate((state) => {
    requireAdminUser(state, actorUserId);
    const member = requireKnownUser(state, userId);
    const targetGroup = groupId ? findGroup(state, groupId) : null;
    if (groupId && !targetGroup) throw new Error("小组不存在");
    removeUserFromAllGroups(state, member.id);
    if (targetGroup) {
      targetGroup.memberIds.push(member.id);
      targetGroup.updatedAt = now();
    }
    state.groupApplications = state.groupApplications.filter(
      (application) => application.applicantId !== member.id ||
        application.status !== "pending",
    );
    return decorateUser(state, member);
  });
}

function setGroupLeader(groupId, leaderId, actorUserId) {
  return mutate((state) => {
    requireAdminUser(state, actorUserId);
    const group = findGroup(state, groupId);
    if (!group) throw new Error("小组不存在");
    if (leaderId && !group.memberIds.includes(leaderId)) {
      throw new Error("小组长必须是本组成员");
    }
    group.leaderId = leaderId || "";
    group.updatedAt = now();
    return decorateGroup(state, group);
  });
}

function applyToGroup(groupId, userId) {
  return mutate((state) => {
    const user = requireKnownUser(state, userId);
    const group = findGroup(state, groupId);
    if (!group) throw new Error("小组不存在");
    if (findGroupForUser(state, user.id)) {
      throw new Error("你已经加入小组，如需调整请联系管理员");
    }
    if (state.groupApplications.some(
      (application) => application.groupId === groupId &&
        application.applicantId === user.id && application.status === "pending",
    )) {
      throw new Error("你已提交该小组的申请");
    }
    const application = {
      id: createId("group-application"),
      groupId,
      applicantId: user.id,
      status: "pending",
      createdAt: now(),
      reviewedAt: "",
      reviewedBy: "",
    };
    state.groupApplications.unshift(application);
    return application;
  });
}

function reviewGroupApplication(applicationId, action, actorUserId) {
  return mutate((state) => {
    requireAdminUser(state, actorUserId);
    const application = state.groupApplications.find(
      (item) => item.id === applicationId,
    );
    if (!application) throw new Error("入组申请不存在");
    if (application.status !== "pending") throw new Error("该申请已经处理");
    if (!['approve', 'reject'].includes(action)) throw new Error("申请处理操作无效");
    const group = findGroup(state, application.groupId);
    const member = requireKnownUser(state, application.applicantId);
    if (!group) throw new Error("申请关联的小组不存在");
    application.status = action === "approve" ? "approved" : "rejected";
    application.reviewedAt = now();
    application.reviewedBy = actorUserId;
    if (action === "approve") {
      removeUserFromAllGroups(state, member.id);
      group.memberIds.push(member.id);
      group.updatedAt = now();
      state.groupApplications = state.groupApplications.filter(
        (item) => item.id === application.id ||
          item.applicantId !== member.id || item.status !== "pending",
      );
    }
    return application;
  });
}

function deleteGroup(groupId, actorUserId) {
  return mutate((state) => {
    requireAdminUser(state, actorUserId);
    const index = state.groups.findIndex((group) => group.id === groupId);
    if (index < 0) throw new Error("小组不存在");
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
    return true;
  });
}

function listGroups() {
  const state = readRaw();
  return state.groups
    .map((group) => decorateGroup(state, group))
    .sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
}

function getGroup(groupId) {
  const state = readRaw();
  const group = findGroup(state, groupId);
  return group ? decorateGroup(state, group) : null;
}

function getUserGroup(userId) {
  const state = readRaw();
  const group = findGroupForUser(state, userId);
  return group ? decorateGroup(state, group) : null;
}

function listGroupApplications(userId, includeAll) {
  const state = readRaw();
  return state.groupApplications
    .filter((application) => includeAll || application.applicantId === userId)
    .map((application) => {
      const group = findGroup(state, application.groupId);
      const applicant = findUser(state, application.applicantId);
      return Object.assign({}, application, {
        groupName: group ? group.name : "已删除小组",
        applicantName: applicant ? applicant.nickname : "未知成员",
      });
    })
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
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

function rebuildApprovedStageLedger(state, project, competition, actorUserId) {
  state.pointLedger = state.pointLedger.filter(
    (entry) => !(entry.projectId === project.id && entry.stageId),
  );
  project.stageStates.forEach((stageState) => {
    if (stageState.status !== "approved") return;
    const stage = competition.stages.find((item) => item.id === stageState.stageId);
    if (!stage) return;
    stageState.pointsAwarded = Number(stage.weight);
    project.memberIds.forEach((memberId) => {
      state.pointLedger.push({
        id: [project.id, stage.id, memberId].join(":"),
        userId: memberId,
        amount: Number(stage.weight),
        competitionId: competition.id,
        projectId: project.id,
        stageId: stage.id,
        source: competition.title,
        detail: `${stage.name}由最高管理员调整后重新计分`,
        createdAt: now(),
        approvedBy: actorUserId,
        sourceType: "stage_super_admin_rebuild",
      });
    });
  });
}

function saveCompetition(payload, actorUserId) {
  return mutate((state) => {
    const actor = requireAdminUser(state, actorUserId);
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
      if (actor.role !== ROLES.SUPER_ADMIN) relatedProjects.forEach((project) => {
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
      relatedProjects.forEach((project) => {
        syncProjectStages(project, stages);
        if (actor.role === ROLES.SUPER_ADMIN) {
          rebuildApprovedStageLedger(state, project, existing, actorUserId);
        }
      });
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

function deleteCompetition(competitionId, actorUserId) {
  return mutate((state) => {
    requireAdminUser(state, actorUserId);
    const index = state.competitions.findIndex(
      (competition) => competition.id === competitionId,
    );
    if (index < 0) throw new Error("比赛不存在");
    const projectIds = state.projects
      .filter((project) => project.competitionId === competitionId)
      .map((project) => project.id);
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
    return { competitionId, removedProjectCount: projectIds.length };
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
    leaderId: mode === "team" ? userId : "",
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
  if (!project || project.mode !== "team") throw new Error("队伍不存在");
  return project;
}

function requireTeamLeader(state, projectId, userId) {
  const user = requireKnownUser(state, userId);
  const project = requireTeamProject(state, projectId);
  if (project.leaderId !== user.id) throw new Error("仅队长可以邀请成员");
  return { user, project };
}

function addUserToTeam(state, project, userId) {
  requireKnownUser(state, userId);
  const existing = findProjectForUser(state, project.competitionId, userId);
  if (existing) {
    if (existing.id === project.id) return;
    throw new Error("你已经通过其他项目参与本比赛");
  }
  if (project.memberIds.length >= MAX_TEAM_SIZE) {
    throw new Error(`队伍最多${MAX_TEAM_SIZE}人`);
  }
  if (projectHasStarted(project)) {
    throw new Error("该队伍已开始提交材料，不能再加入");
  }
  project.memberIds.push(userId);
  project.updatedAt = now();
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

function convertIndividualToTeam(competitionId, userId) {
  return mutate((state) => {
    requireKnownUser(state, userId);
    const competition = state.competitions.find((item) => item.id === competitionId);
    if (!competition || competition.status !== "published") {
      throw new Error("比赛不存在或尚未发布");
    }
    if (competition.participationMode === "individual") {
      throw new Error("该比赛仅支持个人参与");
    }
    const project = findProjectForUser(state, competitionId, userId);
    if (!project || project.mode !== "individual") {
      throw new Error("当前不是可转换的个人项目");
    }
    if (projectHasStarted(project)) {
      throw new Error("项目已开始提交材料，不能再转换参与方式");
    }
    project.mode = "team";
    project.teamCode = createTeamCode(state);
    project.leaderId = userId;
    project.updatedAt = now();
    return project;
  });
}

function createDirectTeamInvite(projectId, targetUserId, actorUserId) {
  return mutate((state) => {
    const context = requireTeamLeader(state, projectId, actorUserId);
    const project = context.project;
    if (projectHasStarted(project)) {
      throw new Error("队伍已开始提交材料，不能继续邀请成员");
    }
    const target = requireKnownUser(state, targetUserId);
    if (target.id === actorUserId) throw new Error("不能邀请自己");
    if (findProjectForUser(state, project.competitionId, target.id)) {
      throw new Error("该成员已经参与本比赛");
    }
    const createdAt = now();
    const expiresAt = new Date(
      new Date(createdAt).getTime() + TEAM_DIRECT_INVITE_TTL_MS,
    ).toISOString();
    let invitation = state.teamInvitations.find((item) =>
      item.kind === "direct" && item.projectId === project.id &&
      item.invitedUserId === target.id && item.status === "pending",
    );
    if (invitation) {
      invitation.createdAt = createdAt;
      invitation.expiresAt = expiresAt;
      invitation.inviterId = actorUserId;
    } else {
      invitation = {
        id: createId("team-invite"),
        token: "",
        kind: "direct",
        competitionId: project.competitionId,
        projectId: project.id,
        inviterId: actorUserId,
        invitedUserId: target.id,
        status: "pending",
        acceptedUserIds: [],
        createdAt,
        expiresAt,
        respondedAt: "",
      };
      state.teamInvitations.push(invitation);
    }
    return invitation;
  });
}

function createTeamShareInvite(projectId, actorUserId) {
  return mutate((state) => {
    const context = requireTeamLeader(state, projectId, actorUserId);
    const project = context.project;
    if (projectHasStarted(project)) {
      throw new Error("队伍已开始提交材料，不能继续邀请成员");
    }
    const createdAt = now();
    const expiresAt = new Date(
      new Date(createdAt).getTime() + TEAM_SHARE_INVITE_TTL_MS,
    ).toISOString();
    state.teamInvitations.forEach((invitation) => {
      if (invitation.kind === "share" && invitation.projectId === project.id &&
          invitation.status === "pending") invitation.status = "expired";
    });
    const invitation = {
      id: createId("team-share"),
      token: createTeamInviteToken(state),
      kind: "share",
      competitionId: project.competitionId,
      projectId: project.id,
      inviterId: actorUserId,
      invitedUserId: "",
      status: "pending",
      acceptedUserIds: [],
      createdAt,
      expiresAt,
      respondedAt: "",
    };
    state.teamInvitations.push(invitation);
    return invitation;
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
    addUserToTeam(state, project, userId);
    return project;
  });
}

function acceptTeamInvite(payload, userId) {
  const input = payload || {};
  return mutate((state) => {
    requireKnownUser(state, userId);
    const invitation = state.teamInvitations.find((item) =>
      input.invitationId
        ? item.id === String(input.invitationId)
        : Boolean(input.token && item.token === String(input.token)),
    );
    if (!invitation || invitation.status !== "pending") {
      throw new Error("邀请不存在或已经失效");
    }
    if (new Date(invitation.expiresAt).getTime() <= Date.now()) {
      invitation.status = "expired";
      throw new Error("邀请已超过有效时间");
    }
    if (invitation.kind === "direct" && invitation.invitedUserId !== userId) {
      throw new Error("该邀请不属于当前账号");
    }
    const project = requireTeamProject(state, invitation.projectId);
    const competition = state.competitions.find(
      (item) => item.id === project.competitionId,
    );
    if (!competition || competition.status !== "published") {
      throw new Error("比赛不存在或已经下线");
    }
    if (today() > competition.endDate) throw new Error("比赛已经结束");
    addUserToTeam(state, project, userId);
    invitation.respondedAt = now();
    if (invitation.kind === "direct") invitation.status = "accepted";
    else if (!invitation.acceptedUserIds.includes(userId)) {
      invitation.acceptedUserIds.push(userId);
    }
    return project;
  });
}

function declineTeamInvite(invitationId, userId) {
  return mutate((state) => {
    requireKnownUser(state, userId);
    const invitation = state.teamInvitations.find(
      (item) => item.id === invitationId,
    );
    if (!invitation || invitation.kind !== "direct" ||
        invitation.invitedUserId !== userId || invitation.status !== "pending") {
      throw new Error("待处理邀请不存在");
    }
    invitation.status = "declined";
    invitation.respondedAt = now();
    return invitation;
  });
}

function leaveCompetitionTeam(projectId, userId) {
  return mutate((state) => {
    requireKnownUser(state, userId);
    const project = requireTeamProject(state, projectId);
    if (!project.memberIds.includes(userId)) throw new Error("你不是该队伍成员");
    const removedPoints = state.pointLedger
      .filter((entry) => entry.projectId === project.id && entry.userId === userId)
      .reduce((sum, entry) => sum + Number(entry.amount || 0), 0);
    state.pointLedger = state.pointLedger.filter(
      (entry) => !(entry.projectId === project.id && entry.userId === userId),
    );
    project.memberIds = project.memberIds.filter((memberId) => memberId !== userId);
    state.teamInvitations = state.teamInvitations.filter((invitation) =>
      !(invitation.projectId === project.id && invitation.invitedUserId === userId &&
        invitation.status === "pending"),
    );
    if (!project.memberIds.length) {
      state.projects = state.projects.filter((item) => item.id !== project.id);
      state.teamInvitations = state.teamInvitations.filter(
        (invitation) => invitation.projectId !== project.id,
      );
    } else {
      if (project.leaderId === userId) project.leaderId = project.memberIds[0];
      project.updatedAt = now();
    }
    return {
      projectId,
      competitionId: project.competitionId,
      removedPoints,
      projectRemoved: project.memberIds.length === 0,
    };
  });
}

function listTeamInvitations(competitionId, userId) {
  const state = readRaw();
  return clone(state.teamInvitations.filter((invitation) => {
    if (competitionId && invitation.competitionId !== competitionId) return false;
    const project = state.projects.find((item) => item.id === invitation.projectId);
    return invitation.invitedUserId === userId || Boolean(
      project && project.leaderId === userId,
    );
  }));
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
    const tempFilePath = String(material.tempFilePath || "").trim();
    const note = String(material.note || "").trim();
    if (!fileName || !tempFilePath) throw new Error("请选择材料文件，提交说明不能代替文件");

    stageState.material = {
      fileName,
      fileSize: Number(material.fileSize || 0),
      tempFilePath,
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

function forceProjectStage(projectId, targetStageId, actorUserId) {
  return mutate((state) => {
    requireSuperAdminUser(state, actorUserId);
    const project = state.projects.find((item) => item.id === projectId);
    if (!project) throw new Error("项目不存在");
    const competition = state.competitions.find(
      (item) => item.id === project.competitionId,
    );
    if (!competition) throw new Error("比赛不存在");
    const targetIndex = targetStageId === "__completed__"
      ? competition.stages.length
      : competition.stages.findIndex((stage) => stage.id === targetStageId);
    if (targetIndex < 0) throw new Error("目标节点不存在");
    const forcedAt = now();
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
        stageState.reviewComment = "最高管理员强制调度：此前节点视为完成";
        stageState.reviewedBy = actorUserId;
        stageState.reviewedAt = forcedAt;
        stageState.approvedAt = forcedAt;
        stageState.pointsAwarded = Number(stage.weight);
        stageState.reviewHistory.push({
          action: "force_approve",
          comment: stageState.reviewComment,
          reviewedBy: actorUserId,
          reviewedAt: forcedAt,
        });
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
            createdAt: forcedAt,
            approvedBy: actorUserId,
            sourceType: "stage_force_override",
          });
        });
      } else if (index === targetIndex) {
        stageState.status = "pending";
        stageState.reviewComment = "最高管理员已将项目调度至本节点";
        stageState.pointsAwarded = 0;
        delete stageState.approvedAt;
      } else {
        stageState.status = "locked";
        stageState.reviewComment = "";
        stageState.pointsAwarded = 0;
        delete stageState.approvedAt;
      }
      return stageState;
    });
    project.activeStageId = targetIndex < competition.stages.length
      ? competition.stages[targetIndex].id
      : "";
    project.status = project.activeStageId ? "active" : "completed";
    project.updatedAt = forcedAt;
    return project;
  });
}

function saveTask(payload, actorUserId) {
  return mutate((state) => {
    const actor = requireKnownUser(state, actorUserId);
    const title = String(payload.title || "").trim();
    const description = String(payload.description || "").trim();
    const submissionRequirements = String(
      payload.submissionRequirements || "",
    ).trim();
    const dueDate = String(payload.dueDate || "");
    if (!title) throw new Error("请输入任务名称");
    if (!dueDate) throw new Error("请选择截止日期");
    const points = Number(payload.points || 0);
    if (!Number.isInteger(points) || points < 0 || points > 1000) {
      throw new Error("任务分值需为 0 到 1000 的整数");
    }
    const existing = payload.id
      ? state.tasks.find((task) => task.id === payload.id)
      : null;
    if (payload.id && !existing) throw new Error("任务不存在");
    if (
      !isAdminRole(actor.role) &&
      points !== Number(existing && existing.points || 0)
    ) {
      throw new Error("仅管理员可以设置或修改任务分值");
    }
    const scope = existing ? existing.scope || "global" : payload.scope || "global";
    const groupId = existing ? existing.groupId || "" : String(payload.groupId || "");
    if (scope === "global") {
      if (!isAdminRole(actor.role)) throw new Error("仅管理员可以发布全局任务");
    } else if (scope === "group") {
      if (!findGroup(state, groupId)) throw new Error("任务所属小组不存在");
      if (!canManageGroupTasks(state, actor, groupId)) {
        throw new Error("仅该小组组长或管理员可以管理任务");
      }
    } else {
      throw new Error("任务范围无效");
    }
    if (existing && existing.status !== "published") {
      throw new Error("仅进行中的任务可以编辑");
    }
    const completionRule = String(payload.completionRule || "read");
    if (!TASK_COMPLETION_RULES.includes(completionRule)) {
      throw new Error("任务完成规则无效");
    }
    let autoCompleteAt = "";
    if (completionRule === "auto") {
      autoCompleteAt = String(payload.autoCompleteAt || "");
      if (!autoCompleteAt || !Number.isFinite(new Date(autoCompleteAt).getTime())) {
        throw new Error("请设置有效的自动完成时间");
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
      Object.assign(existing, {
        title,
        description,
        dueDate,
        completionRule,
        submissionRequirements: ["submission", "review"].includes(completionRule)
          ? submissionRequirements
          : "",
        autoCompleteAt,
        points,
        updatedAt: now(),
      });
      if (ruleChanged) {
        state.taskCompletions = state.taskCompletions.filter(
          (completion) => completion.taskId !== existing.id,
        );
      } else if (pointsChanged) {
        completedRecords.forEach((completion) => {
          revalueTaskCompletionPoints(state, existing, completion, actor.id);
        });
      }
      return existing;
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
      createdBy: actorUserId,
      createdAt: now(),
    };
    state.tasks.unshift(task);
    return task;
  });
}

function changeTaskStatus(taskId, status, actorUserId) {
  return mutate((state) => {
    const actor = requireKnownUser(state, actorUserId);
    const task = state.tasks.find((item) => item.id === String(taskId || ""));
    if (!task || !canManageTask(state, actor, task)) {
      throw new Error("你无权管理该任务");
    }
    const targetStatus = String(status || "");
    if (!["closed", "withdrawn"].includes(targetStatus)) {
      throw new Error("任务状态操作无效");
    }
    const currentStatus = task.status || "published";
    if (currentStatus === "withdrawn") throw new Error("任务已经撤销");
    if (targetStatus === "closed" && currentStatus !== "published") {
      throw new Error("仅进行中的任务可以关闭");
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
    return {
      taskId: task.id,
      status: task.status,
      affectedUserCount,
      completionRecordCount,
      reversedPoints,
    };
  });
}

function deleteTask(taskId, actorUserId) {
  return mutate((state) => {
    requireAdminUser(state, actorUserId);
    const normalizedTaskId = String(taskId || "");
    const task = state.tasks.find((item) => item.id === normalizedTaskId);
    if (!task) throw new Error("任务不存在");
    if (task.status !== "withdrawn") {
      throw new Error("请先撤销任务，再执行永久删除");
    }

    const completions = state.taskCompletions.filter(
      (completion) => completion.taskId === normalizedTaskId,
    );
    const affectedUserCount = new Set(
      completions.map((completion) => completion.userId).filter(Boolean),
    ).size;
    const pointLedgerRecordCount = state.pointLedger.filter(
      (entry) => entry.taskId === normalizedTaskId,
    ).length;

    state.tasks = state.tasks.filter((item) => item.id !== normalizedTaskId);
    state.taskCompletions = state.taskCompletions.filter(
      (completion) => completion.taskId !== normalizedTaskId,
    );
    state.pointLedger = state.pointLedger.filter(
      (entry) => entry.taskId !== normalizedTaskId,
    );

    return {
      taskId: normalizedTaskId,
      affectedUserCount,
      completionRecordCount: completions.length,
      pointLedgerRecordCount,
      auditRecordCount: 0,
    };
  });
}

function requireActiveTask(task) {
  if (!task || task.status !== "published") {
    throw new Error(
      task && task.status === "closed"
        ? "任务已关闭，不能继续操作"
        : "任务已撤销，不能继续操作",
    );
  }
}

function listTasks(userId) {
  const state = readRaw();
  if (settleAutomaticTasks(state)) writeRaw(state);
  const user = findUser(state, userId);
  if (!user) return [];
  const completionsByTaskId = state.taskCompletions.reduce((map, completion) => {
    if (completion.userId === userId) map[completion.taskId] = completion;
    return map;
  }, Object.create(null));
  return state.tasks.filter(
    (task) => canAccessTask(state, user, task) || canManageTask(state, user, task),
  ).map((task) => {
    const completion = completionsByTaskId[task.id] ||
      automaticTaskCompletion(task, userId);
    return Object.assign({}, task, {
      completed: Boolean(completion && completion.status === "completed"),
      completionStatus: completion ? completion.status : "pending",
      completedAt: completion ? completion.completedAt : "",
      reviewComment: completion ? completion.reviewComment || "" : "",
    });
  });
}

function getTaskCompletion(taskId, userId) {
  const state = readRaw();
  const task = state.tasks.find((item) => item.id === taskId);
  if (!task) return null;
  const completion = state.taskCompletions.find(
    (item) => item.taskId === taskId && item.userId === userId,
  );
  return clone(completion || automaticTaskCompletion(task, userId));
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

function confirmTaskRead(taskId, userId) {
  return mutate((state) => {
    const user = requireKnownUser(state, userId);
    const task = state.tasks.find((item) => item.id === taskId);
    if (!task || !canAccessTask(state, user, task)) {
      throw new Error("任务不存在或你无权访问");
    }
    requireActiveTask(task);
    if ((task.completionRule || "read") !== "read") {
      throw new Error("该任务不能通过阅读确认完成");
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
    return completion;
  });
}

function submitTask(taskId, payload, userId) {
  return mutate((state) => {
    const user = requireKnownUser(state, userId);
    const task = state.tasks.find((item) => item.id === taskId);
    if (!task || !canAccessTask(state, user, task)) {
      throw new Error("任务不存在或你无权访问");
    }
    requireActiveTask(task);
    if (!["submission", "review"].includes(task.completionRule)) {
      throw new Error("该任务不需要提交材料");
    }
    const rawMaterials = Array.isArray(payload && payload.materials)
      ? payload.materials
      : [];
    if (!rawMaterials.length) throw new Error("请至少提交一份材料");
    if (rawMaterials.length > MAX_TASK_FILES) {
      throw new Error(`每次最多提交 ${MAX_TASK_FILES} 份材料`);
    }
    const materials = rawMaterials.map((material, index) => {
      const fileName = String(material && material.fileName || "").trim();
      const fileSize = Number(material && material.fileSize || 0);
      const fileId = String(material && material.fileId || "");
      const cloudPath = String(material && material.cloudPath || "");
      const tempFilePath = String(material && material.tempFilePath || "");
      if (!fileName) throw new Error(`第 ${index + 1} 份文件名无效`);
      if (!fileId && !tempFilePath) throw new Error(`第 ${index + 1} 份材料无效`);
      if (!Number.isFinite(fileSize) || fileSize < 0 || fileSize > 20 * 1024 * 1024) {
        throw new Error("单份材料大小不能超过20MB");
      }
      return { fileName, fileSize, fileId, cloudPath, tempFilePath };
    });
    const submittedAt = now();
    const needsReview = task.completionRule === "review";
    const completion = upsertTaskCompletion(state, task, user, {
      status: needsReview ? "pending_review" : "completed",
      materials,
      note: String(payload && payload.note || "").trim(),
      submittedAt,
      completedAt: needsReview ? "" : submittedAt,
      reviewComment: "",
      reviewedAt: "",
      reviewedBy: "",
    });
    if (!needsReview) {
      revalueTaskCompletionPoints(state, task, completion, user.id);
    }
    return completion;
  });
}

function reviewTaskSubmission(taskId, targetUserId, action, comment, actorUserId) {
  return mutate((state) => {
    const actor = requireKnownUser(state, actorUserId);
    const task = state.tasks.find((item) => item.id === taskId);
    if (!task || !canManageTask(state, actor, task)) {
      throw new Error("你无权审核该任务");
    }
    if (task.status === "withdrawn") throw new Error("任务已撤销，不能继续审核");
    if (task.completionRule !== "review") throw new Error("该任务不需要审核");
    const completion = state.taskCompletions.find(
      (item) => item.taskId === taskId && item.userId === targetUserId,
    );
    if (!completion || completion.status !== "pending_review") {
      throw new Error("当前没有待审核的任务材料");
    }
    if (!["approve", "reject"].includes(action)) throw new Error("审核操作无效");
    const reviewComment = String(comment || "").trim();
    if (action === "reject" && !reviewComment) throw new Error("驳回时请填写修改意见");
    const reviewedAt = now();
    Object.assign(completion, {
      status: action === "approve" ? "completed" : "rejected",
      completedAt: action === "approve" ? reviewedAt : "",
      reviewComment,
      reviewedAt,
      reviewedBy: actor.id,
      updatedAt: reviewedAt,
    });
    completion.reviewHistory = completion.reviewHistory || [];
    completion.reviewHistory.push({
      action,
      comment: reviewComment,
      reviewedAt,
      reviewedBy: actor.id,
    });
    if (action === "approve") {
      revalueTaskCompletionPoints(state, task, completion, actor.id);
    }
    return completion;
  });
}

function listTaskSubmissions(taskId) {
  const state = readRaw();
  return state.taskCompletions
    .filter((completion) => completion.taskId === taskId)
    .map((completion) => {
      const user = findUser(state, completion.userId);
      return Object.assign({}, clone(completion), {
        userName: user ? user.nickname : "未知成员",
        userAvatarUrl: user ? user.avatarUrl || "" : "",
      });
    })
    .sort((a, b) => String(b.updatedAt || b.submittedAt || b.completedAt || "")
      .localeCompare(String(a.updatedAt || a.submittedAt || a.completedAt || "")));
}

function toggleTaskCompletion(taskId, userId) {
  return mutate((state) => {
    const user = requireKnownUser(state, userId);
    const task = state.tasks.find((item) => item.id === taskId);
    if (!task || !canAccessTask(state, user, task)) {
      throw new Error("任务不存在或你无权访问");
    }
    requireActiveTask(task);
    if ((task.completionRule || "read") !== "read") {
      throw new Error("请进入任务详情按要求完成");
    }
    const index = state.taskCompletions.findIndex(
      (item) => item.taskId === taskId && item.userId === userId,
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
      return false;
    }
    const completedAt = now();
    const completion = {
      id: createId("task-completion"),
      taskId,
      userId,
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
    return true;
  });
}

function getTask(taskId) {
  const task = readRaw().tasks.find((item) => item.id === taskId);
  return clone(task || null);
}

function getLeaderboard() {
  const state = readRaw();
  return state.users
    .map((user) => decorateUser(state, user))
    .sort((a, b) => b.points - a.points || a.nickname.localeCompare(b.nickname, "zh-CN"))
    .map((user, index) => Object.assign({}, user, { rank: index + 1 }));
}

function adjustUserPoints(userId, amount, reason, actorUserId) {
  return mutate((state) => {
    const actor = requireAdminUser(state, actorUserId);
    const target = findUser(state, String(userId || ""));
    if (!target) throw new Error("成员不存在");
    const normalizedAmount = Number(amount || 0);
    if (
      !Number.isInteger(normalizedAmount) ||
      normalizedAmount === 0 ||
      Math.abs(normalizedAmount) > 10000
    ) {
      throw new Error("单次积分调整需为 -10000 到 10000 之间的非零整数");
    }
    const normalizedReason = String(reason || "").trim();
    if (!normalizedReason) throw new Error("请输入积分调整原因");
    if (normalizedReason.length > 500) throw new Error("积分调整原因不能超过500个字符");
    const entry = appendPointLedger(state, {
      userId: target.id,
      amount: normalizedAmount,
      sourceType: "manual_adjustment",
      source: normalizedAmount > 0 ? "管理员奖励" : "管理员扣分",
      detail: normalizedReason,
      approvedBy: actor.id,
    });
    return {
      userId: target.id,
      ledgerId: entry.id,
      amount: normalizedAmount,
      points: scoreForUser(state, target.id),
    };
  });
}

function getPointDetails(userId) {
  const state = readRaw();
  return state.pointLedger
    .map((entry, index) => ({ entry, index }))
    .filter((item) => item.entry.userId === userId)
    .sort((a, b) =>
      String(b.entry.createdAt || "").localeCompare(
        String(a.entry.createdAt || ""),
      ) || b.index - a.index,
    )
    .map((item) => item.entry);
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
  reviewStage,
  forceProjectStage,
  saveTask,
  changeTaskStatus,
  deleteTask,
  getTask,
  getTaskCompletion,
  listTasks,
  confirmTaskRead,
  submitTask,
  reviewTaskSubmission,
  listTaskSubmissions,
  toggleTaskCompletion,
  getLeaderboard,
  adjustUserPoints,
  getPointDetails,
  getPendingReviewCount,
  uploadAvatar,
  resolveAvatarUrl,
  resolveAvatarUrls,
  getCachedAvatarUrl,
  refreshAvatarUrl,
  resetLocalData,
  __getState: readRaw,
};
