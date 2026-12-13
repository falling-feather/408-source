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

function useCompetitionDay(t) {
  // 在两场测试比赛的共同赛期内执行，避免日历变化影响参赛权限断言。
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-10-01T12:00:00+08:00") });
}

test("管理员、组队、节点审核、积分和任务形成完整本地流程", (t) => {
  useCompetitionDay(t);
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
    fileName: "application.pdf",
    tempFilePath: "wxfile://application.pdf",
    note: "第一版申报材料",
  });
  assert.equal(store.getProject(project.id).stageStates[0].status, "submitted");
  store.setUserRole(bob.id, ROLES.ADMIN, admin.id);
  assert.equal(store.getUser(bob.id).role, ROLES.ADMIN);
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
    fileName: "application-updated.pdf",
    tempFilePath: "wxfile://application-updated.pdf",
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
        bob.id,
      ),
    /不能删除/,
  );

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

test("本地节点提交要求文件且拒绝只有名称或说明的材料", () => {
  store.resetLocalData();
  const admin = store.login(SUPER_ADMIN_NICKNAME);
  const competition = store.saveCompetition({
    title: "本地材料校验",
    startDate: "2026-01-01",
    endDate: "2099-12-31",
    participationMode: "individual",
    totalPoints: 1,
    stages: [{ id: "file-stage", name: "提交材料", weight: 1 }],
  }, admin.id);
  const member = store.login("材料校验成员");
  const project = store.joinCompetitionIndividually(competition.id, member.id);
  for (const material of [{ note: "只有说明" }, { fileName: "result.pdf" }]) {
    assert.throws(() => store.submitStage(project.id, "file-stage", member.id, material), /材料文件/);
    assert.equal(store.getProject(project.id).stageStates[0].status, "pending");
  }
  store.submitStage(project.id, "file-stage", member.id, {
    fileName: "result.pdf",
    tempFilePath: "wxfile://result.pdf",
    note: "材料说明",
  });
  assert.equal(store.getProject(project.id).stageStates[0].status, "submitted");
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

test("一般成员可以个人参赛但不能调用管理员发布能力", (t) => {
  useCompetitionDay(t);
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

test("小组申请、管理员调配、组长任务与比赛删除可在本地验收环境运行", () => {
  store.resetLocalData();
  const admin = store.login(SUPER_ADMIN_NICKNAME);
  const group = store.createGroup({ name: "本地小组", description: "验收" }, admin.id);

  store.logout();
  const leader = store.login("本地组长");
  store.applyToGroup(group.id, leader.id);
  const application = store.listGroupApplications(admin.id, true)[0];

  store.login(SUPER_ADMIN_NICKNAME);
  store.reviewGroupApplication(application.id, "approve", admin.id);
  store.setGroupLeader(group.id, leader.id, admin.id);

  store.logout();
  const reloadedLeader = store.login("本地组长");
  const task = store.saveTask({
    title: "小组任务",
    description: "仅本组可见",
    dueDate: "2026-12-31",
    scope: "group",
    groupId: group.id,
  }, reloadedLeader.id);
  assert.equal(store.listTasks(reloadedLeader.id)[0].id, task.id);
  assert.throws(
    () => store.saveTask({
      title: "组长越权计分任务",
      dueDate: "2026-12-31",
      scope: "group",
      groupId: group.id,
      points: 10,
    }, reloadedLeader.id),
    /仅管理员可以设置或修改任务分值/,
  );

  store.logout();
  const outsider = store.login("未分组本地成员");
  assert.equal(store.listTasks(outsider.id).length, 0);
  assert.throws(
    () => store.saveTask({
      title: "越权",
      dueDate: "2026-12-31",
      scope: "group",
      groupId: group.id,
    }, outsider.id),
    /仅该小组组长或管理员/,
  );

  store.login(SUPER_ADMIN_NICKNAME);
  const competition = store.saveCompetition({
    title: "本地可删除比赛",
    level: "C",
    startDate: "2026-07-01",
    endDate: "2026-12-31",
    participationMode: "individual",
    totalPoints: 1,
    stages: [{ id: "only", name: "提交", weight: 1 }],
  }, admin.id);
  assert.equal(store.deleteCompetition(competition.id, admin.id).competitionId, competition.id);
  assert.equal(store.getCompetition(competition.id), null);
});

test("本地任务详情支持自动完成、材料提交和审核状态", () => {
  store.resetLocalData();
  const admin = store.login(SUPER_ADMIN_NICKNAME);
  const reviewTask = store.saveTask({
    title: "审核型任务",
    dueDate: "2099-12-31",
    completionRule: "review",
    submissionRequirements: "提交数据文件",
  }, admin.id);
  const automaticTask = store.saveTask({
    title: "自动任务",
    dueDate: "2099-12-31",
    completionRule: "auto",
    autoCompleteAt: "2020-01-01T00:00:00.000Z",
  }, admin.id);

  store.logout();
  const member = store.login("本地任务成员");
  assert.equal(
    store.listTasks(member.id).find((item) => item.id === automaticTask.id).completed,
    true,
  );
  store.submitTask(reviewTask.id, {
    materials: [{
      fileName: "数据.zip",
      fileSize: 1024,
      tempFilePath: "wxfile://task-data.zip",
    }],
    note: "请审核",
  }, member.id);
  assert.equal(store.getTaskCompletion(reviewTask.id, member.id).status, "pending_review");

  store.login(SUPER_ADMIN_NICKNAME);
  assert.equal(store.listTaskSubmissions(reviewTask.id)[0].userName, "本地任务成员");
  store.reviewTaskSubmission(
    reviewTask.id,
    member.id,
    "approve",
    "通过",
    admin.id,
  );
  assert.equal(store.getTaskCompletion(reviewTask.id, member.id).status, "completed");
});

test("本地任务积分、分值重估和管理员奖扣使用统一流水", () => {
  store.resetLocalData();
  const admin = store.login(SUPER_ADMIN_NICKNAME);
  const task = store.saveTask({
    title: "本地计分任务",
    dueDate: "2099-12-31",
    completionRule: "read",
    points: 5,
  }, admin.id);

  store.logout();
  const member = store.login("本地积分成员");
  store.confirmTaskRead(task.id, member.id);
  assert.equal(store.getUser(member.id).points, 5);

  store.login(SUPER_ADMIN_NICKNAME);
  store.saveTask({
    id: task.id,
    title: task.title,
    dueDate: task.dueDate,
    completionRule: "read",
    points: 2,
  }, admin.id);
  assert.equal(store.getUser(member.id).points, 2);
  store.adjustUserPoints(member.id, 4, "协助完成公共事务", admin.id);
  store.adjustUserPoints(member.id, -1, "积分记录纠错", admin.id);
  assert.equal(store.getUser(member.id).points, 5);
  assert.deepEqual(
    store.getPointDetails(member.id)
      .filter((entry) => entry.sourceType === "manual_adjustment")
      .map((entry) => entry.amount),
    [-1, 4],
  );
  assert.throws(
    () => store.adjustUserPoints(member.id, 1, "越权", member.id),
    /仅管理员/,
  );
});

test("本地任务关闭后只读，撤销后隐藏并冲销任务积分", () => {
  store.resetLocalData();
  const admin = store.login(SUPER_ADMIN_NICKNAME);
  const task = store.saveTask({
    title: "本地生命周期任务",
    dueDate: "2099-12-31",
    completionRule: "read",
    points: 5,
  }, admin.id);

  store.logout();
  const member = store.login("本地生命周期成员");
  store.confirmTaskRead(task.id, member.id);
  assert.equal(store.getUser(member.id).points, 5);
  assert.throws(
    () => store.deleteTask(task.id, admin.id),
    /请先撤销任务/,
  );
  assert.throws(
    () => store.changeTaskStatus(task.id, "closed", member.id),
    /无权管理/,
  );

  let result = store.changeTaskStatus(task.id, "closed", admin.id);
  assert.equal(result.status, "closed");
  assert.equal(store.listTasks(member.id)[0].status, "closed");
  assert.equal(store.getUser(member.id).points, 5);
  assert.throws(
    () => store.confirmTaskRead(task.id, member.id),
    /任务已关闭/,
  );

  result = store.changeTaskStatus(task.id, "withdrawn", admin.id);
  assert.equal(result.affectedUserCount, 1);
  assert.equal(result.reversedPoints, 5);
  assert.equal(store.listTasks(member.id).length, 0);
  assert.equal(store.listTasks(admin.id)[0].status, "withdrawn");
  assert.equal(store.getUser(member.id).points, 0);
  assert.equal(store.listTaskSubmissions(task.id).length, 1);

  assert.throws(
    () => store.deleteTask(task.id, member.id),
    /仅管理员/,
  );
  result = store.deleteTask(task.id, admin.id);
  assert.equal(result.affectedUserCount, 1);
  assert.equal(result.completionRecordCount, 1);
  assert.equal(result.pointLedgerRecordCount, 2);
  assert.equal(store.getTask(task.id), null);
  assert.equal(store.listTaskSubmissions(task.id).length, 0);
  assert.equal(
    store.__getState().pointLedger.some((entry) => entry.taskId === task.id),
    false,
  );
});

test("本地组队邀请、分享加入、退队和最高管理员强制节点与云端规则一致", () => {
  store.resetLocalData();
  const admin = store.login(SUPER_ADMIN_NICKNAME);
  const competition = store.saveCompetition({
    title: "本地V0.6竞赛",
    level: "A",
    startDate: "2026-07-01",
    endDate: "2099-12-31",
    participationMode: "both",
    totalPoints: 3,
    stages: [
      { id: "local-a", name: "节点A", weight: 1 },
      { id: "local-b", name: "节点B", weight: 2 },
    ],
  }, admin.id);

  store.logout();
  const leader = store.login("本地赛事组长");
  store.joinCompetitionIndividually(competition.id, leader.id);
  const team = store.convertIndividualToTeam(competition.id, leader.id);
  store.logout();
  const invitee = store.login("本地受邀成员");
  store.login("本地赛事组长");
  const direct = store.createDirectTeamInvite(team.id, invitee.id, leader.id);
  store.login("本地受邀成员");
  store.acceptTeamInvite({ invitationId: direct.id }, invitee.id);
  assert.equal(store.getProject(team.id).memberIds.length, 2);

  store.login("本地赛事组长");
  const share = store.createTeamShareInvite(team.id, leader.id);
  store.logout();
  const shared = store.login("本地分享成员");
  store.acceptTeamInvite({ token: share.token }, shared.id);
  assert.equal(store.getProject(team.id).memberIds.length, 3);

  store.login(SUPER_ADMIN_NICKNAME);
  store.forceProjectStage(team.id, "local-b", admin.id);
  assert.deepEqual(
    store.getProject(team.id).stageStates.map((stage) => stage.status),
    ["approved", "pending"],
  );
  assert.equal(store.getUser(invitee.id).points, 1);
  store.saveCompetition({
    id: competition.id,
    title: competition.title,
    description: competition.description,
    level: competition.level,
    startDate: competition.startDate,
    endDate: competition.endDate,
    participationMode: competition.participationMode,
    totalPoints: 3,
    stages: [
      { id: "local-a", name: "节点A（最高管理员调整）", weight: 2 },
      { id: "local-b", name: "节点B", weight: 1 },
    ],
  }, admin.id);
  assert.equal(store.getUser(invitee.id).points, 2);
  store.login("本地受邀成员");
  store.leaveCompetitionTeam(team.id, invitee.id);
  assert.equal(store.getUser(invitee.id).points, 0);
});
