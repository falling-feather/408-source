const test = require("node:test");
const assert = require("node:assert/strict");

const storage = {};
let storageReads = 0;
let storageWrites = 0;
global.wx = {
  getStorageSync(key) {
    storageReads += 1;
    return storage[key] || null;
  },
  setStorageSync(key, value) {
    storageWrites += 1;
    storage[key] = JSON.parse(JSON.stringify(value));
  },
};

const store = require("../miniprogram/services/store");
const { SUPER_ADMIN_NICKNAME, ROLES } = require("../miniprogram/config/auth");

test("管理员、组队、节点审核、积分和任务形成完整本地流程", () => {
  store.resetLocalData();

  const admin = store.login(SUPER_ADMIN_NICKNAME);
  assert.equal(admin.role, ROLES.SUPER_ADMIN);

  const competition = store.saveCompetition(
    {
      title: "流程测试竞赛",
      description: "验证完整流程",
      level: "B",
      startDate: "2026-07-01",
      endDate: "2026-12-31",
      participationMode: "both",
      totalPoints: 3,
      stages: [
        { id: "test-application", name: "申报书提交", weight: 1 },
        { id: "test-result", name: "项目成果", weight: 2 },
      ],
    },
    admin.id,
  );

  const task = store.saveTask(
    { title: "完成测试任务", description: "", dueDate: "2026-12-31" },
    admin.id,
  );

  store.logout();
  const alice = store.login("成员甲");
  const project = store.createCompetitionTeam(competition.id, alice.id);
  assert.equal(project.memberIds.length, 1);
  assert.equal(project.stageStates[0].status, "pending");
  assert.equal(project.stageStates[1].status, "locked");

  store.logout();
  const bob = store.login("成员乙");
  const joined = store.joinCompetitionTeam(
    competition.id,
    bob.id,
    project.teamCode.toLowerCase(),
  );
  assert.equal(joined.memberIds.length, 2);
  assert.equal(store.listCompetitionParticipants(competition.id).length, 2);

  store.submitStage(project.id, "test-application", alice.id, {
    note: "第一版申报材料",
  });
  assert.equal(store.getProject(project.id).stageStates[0].status, "submitted");
  assert.throws(
    () =>
      store.submitStage(project.id, "test-result", bob.id, {
        note: "越过审核提交",
      }),
    /尚未解锁/,
  );

  store.login(SUPER_ADMIN_NICKNAME);
  store.reviewStage(
    project.id,
    "test-application",
    admin.id,
    "reject",
    "请补充负责人信息",
  );
  assert.equal(store.getProject(project.id).stageStates[0].status, "rejected");

  store.login("成员甲");
  store.submitStage(project.id, "test-application", alice.id, {
    note: "已补充负责人信息",
  });

  store.login(SUPER_ADMIN_NICKNAME);
  store.reviewStage(
    project.id,
    "test-application",
    admin.id,
    "approve",
    "材料完整",
  );
  const approvedProject = store.getProject(project.id);
  assert.equal(approvedProject.stageStates[0].status, "approved");
  assert.equal(approvedProject.stageStates[1].status, "pending");
  assert.equal(store.getUser(alice.id).points, 1);
  assert.equal(store.getUser(bob.id).points, 1);
  assert.equal(store.getPointDetails(alice.id).length, 1);

  assert.throws(
    () =>
      store.saveCompetition(
        {
          id: competition.id,
          title: competition.title,
          description: competition.description,
          level: competition.level,
          startDate: competition.startDate,
          endDate: competition.endDate,
          participationMode: competition.participationMode,
          totalPoints: 2,
          stages: [{ id: "test-result", name: "项目成果", weight: 2 }],
        },
        admin.id,
      ),
    /不能删除/,
  );

  store.setUserRole(bob.id, ROLES.ADMIN, admin.id);
  assert.equal(store.getUser(bob.id).role, ROLES.ADMIN);
  store.saveTask(
    { title: "管理员任务", description: "", dueDate: "2026-12-31" },
    bob.id,
  );

  assert.equal(store.toggleTaskCompletion(task.id, alice.id), true);
  assert.equal(
    store.listTasks(alice.id).find((item) => item.id === task.id).completed,
    true,
  );
  assert.equal(store.getLeaderboard()[0].points, 1);
});

test("最高管理员身份会在每次读取时自动恢复且不能被移除", () => {
  store.resetLocalData();
  const admin = store.login(SUPER_ADMIN_NICKNAME);
  assert.equal(admin.role, ROLES.SUPER_ADMIN);
  assert.throws(
    () => store.setUserRole(admin.id, ROLES.MEMBER, admin.id),
    /不可移除/,
  );
  assert.equal(store.getUser(admin.id).role, ROLES.SUPER_ADMIN);
});

test("一般成员可以个人参赛但不能调用管理员发布能力", () => {
  store.resetLocalData();
  const member = store.login("个人参赛成员");
  const seededCompetition = store.getCompetition("competition-math-2026");
  const project = store.joinCompetitionIndividually(
    seededCompetition.id,
    member.id,
  );
  assert.equal(project.mode, "individual");
  assert.equal(project.memberIds.length, 1);
  assert.throws(
    () =>
      store.saveTask(
        { title: "越权任务", description: "", dueDate: "2026-12-31" },
        member.id,
      ),
    /仅管理员/,
  );
});

test("微信身份首次绑定后使用同一身份稳定登录", () => {
  store.resetLocalData();
  const identity = {
    identityKey: "openid:test-super-admin",
    source: "wechat_cloud",
  };
  const firstLogin = store.loginWithIdentity(identity, SUPER_ADMIN_NICKNAME);
  assert.equal(firstLogin.role, ROLES.SUPER_ADMIN);
  assert.equal(firstLogin.authSource, "wechat_cloud");

  store.logout();
  assert.throws(
    () => store.login(SUPER_ADMIN_NICKNAME),
    /微信快捷登录/,
  );
  const secondLogin = store.loginWithIdentity(identity, "");
  assert.equal(secondLogin.id, firstLogin.id);
  assert.equal(secondLogin.role, ROLES.SUPER_ADMIN);

  assert.throws(
    () =>
      store.loginWithIdentity(
        { identityKey: "openid:another-user", source: "wechat_cloud" },
        SUPER_ADMIN_NICKNAME,
      ),
    /已与其他微信身份绑定/,
  );
});

test("只读查询复用内存快照且不会重复写入本地存储", () => {
  store.resetLocalData();
  const writesBeforeReads = storageWrites;
  const readsBeforeQueries = storageReads;
  store.getCurrentUser();
  store.listUsers();
  store.listCompetitions();
  store.getLeaderboard();
  store.getCompetitionParticipantCounts();
  assert.equal(storageWrites, writesBeforeReads);
  assert.equal(storageReads, readsBeforeQueries);
});
