const test = require("node:test");
const assert = require("node:assert/strict");
const domain = require("../cloudfunctions/labApi/domain");
const { createLabApi } = require("./lab-api-harness.cjs");

let api;
let confirmModal = true;
let definition;
const storage = {};
const calls = [];
global.Page = (value) => { definition = value; };
global.wx = {
  getStorageSync: (key) => storage[key], setStorageSync: (key, value) => { storage[key] = value; },
  removeStorageSync: (key) => { delete storage[key]; },
  showToast: (data) => calls.push({ kind: "toast", ...data }),
  showModal: ({ success }) => success({ confirm: confirmModal }),
  navigateBack: () => calls.push({ kind: "back" }), setNavigationBarTitle() {},
  cloud: {
    init() {},
    callFunction({ data, success }) {
      calls.push({ kind: "action", action: data.action });
      api.invoke("admin", data.action, data.payload, data.requestId)
        .then((result) => success({ result: { ok: true, data: result } }))
        .catch((error) => success({ result: { ok: false, error: { code: error.code, message: error.message } } }));
    },
  },
};
const store = require("../miniprogram/services/backend");

function loadPage(name) {
  const filename = require.resolve(`../miniprogram/pages/${name}/index`);
  delete require.cache[filename];
  require(filename);
  return Object.assign({}, definition, { data: structuredClone(definition.data),
    setData(values) { Object.assign(this.data, values); } });
}

async function fixture() {
  const state = domain.createInitialState();
  const mutate = (id, action, data) => domain.dispatchMutation(state, id, "", action, data).result;
  mutate("admin", "login", { nickname: domain.SUPER_ADMIN_NICKNAME });
  const memberId = mutate("member", "login", { nickname: "页面成员" }).userId;
  mutate("admin", "setUserStatus", { targetUserId: memberId, status: "active" });
  domain.findUserByOpenid(state, "member").avatarUrl = `cloud://env/lab-avatars/${memberId}/avatar.jpg`;
  api = createLabApi(state);
  store.logout();
  await store.sync({ force: true });
  calls.length = 0;
  confirmModal = true;
  return { state, mutate, memberId };
}

test("异常页面核对当天记录后补记并将结果移到已处理列表", async () => {
  const { state, memberId } = await fixture();
  state.attendanceAnomalies.push({ id: "a", userId: memberId, sessionId: "s", date: "2026-08-28",
    checkInAt: "2026-08-28T01:00:00Z", scheduledStartAt: Date.parse("2026-08-28T01:00:00Z"),
    scheduledEndAt: Date.parse("2026-08-28T04:00:00Z"), ruleName: "实验室", slotName: "上午" });
  api = createLabApi(state);
  const page = loadPage("attendance-anomalies");
  page.onLoad({});
  await page.onShow();
  assert.equal(page.data.total, 1);
  await page.openAnomaly({ currentTarget: { dataset: { id: "a" } } });
  assert.equal(page.data.history.records.length, 0);
  page.setData({ startTime: "09:00", endTime: "11:00", resolution: "本人确认11点离开", decision: "count" });
  await page.submitResolution();
  assert.equal(api.state.attendanceAnomalies[0].resolutionAction, "count");
  assert.equal(page.data.total, 0);
  assert.equal(page.data.selected, null);
  await page.selectStatus({ currentTarget: { dataset: { status: "resolved" } } });
  assert.equal(page.data.total, 1);
  assert.equal(page.data.entries[0].creditedMinutes, 120);
});

test("异常详情加载失败时禁止补记，取消确认不产生写入", async () => {
  const { state, memberId } = await fixture();
  state.attendanceAnomalies.push({ id: "a", userId: memberId, date: "2026-08-28", checkInAt: "2026-08-28T01:00:00Z" });
  api = createLabApi(state);
  const page = loadPage("attendance-anomalies");
  page.onLoad({});
  await page.onShow();
  await page.openAnomaly({ currentTarget: { dataset: { id: "a" } } });
  page.setData({ history: null, historyError: "加载失败", decision: "count", startTime: "09:00", endTime: "11:00", resolution: "核对" });
  await page.submitResolution();
  assert.equal(calls.some((item) => item.action === "resolveAttendanceAnomaly"), false);
  page.setData({ history: { records: [], adjustments: [] }, historyError: "", decision: "cancel" });
  confirmModal = false;
  await page.submitResolution();
  assert.equal(calls.some((item) => item.action === "resolveAttendanceAnomaly"), false);
});

test("项目页解散确认可取消，确认后通过真实云入口移除队伍", async () => {
  const { state, mutate } = await fixture();
  const competitionId = mutate("admin", "saveCompetition", { title: "页面竞赛", startDate: "2026-01-01",
    endDate: "2099-12-31", participationMode: "team", totalPoints: 1,
    stages: [{ id: "first", name: "首节点", weight: 1 }] }).competitionId;
  const projectId = mutate("member", "createCompetitionTeam", { competitionId }).projectId;
  api = createLabApi(state);
  await store.sync({ force: true });
  const page = loadPage("project-detail");
  page.onLoad({ id: projectId });
  await page.onShow();
  await page.openDissolution();
  assert.equal(page.data.dissolutionImpact.members.length, 1);
  confirmModal = false;
  await page.confirmDissolution();
  assert.equal(api.state.projects.length, 1);
  confirmModal = true;
  await page.confirmDissolution();
  assert.equal(api.state.projects.length, 0);
  assert.equal(store.listAllProjects().length, 0);
  assert.equal(page.data.dissolvingTeam, false);
});

test("人员管理和小组成员列表实际加载其他成员的头像", async () => {
  const { state, memberId, mutate } = await fixture();
  const groupId = mutate("admin", "createGroup", { name: "页面组" }).groupId;
  mutate("admin", "assignGroupMember", { groupId, userId: memberId });
  api = createLabApi(state);
  await store.sync({ force: true });
  for (const name of ["admin-members", "group-detail"]) {
    const page = loadPage(name);
    if (page.onLoad) page.onLoad({ id: groupId });
    await page.onShow();
    assert.match(page.data.members.find((item) => item.id === memberId).avatarDisplayUrl, /^https:/);
  }
});

test("任务提交与积分管理展示头像，图片反复失败时回退而不循环请求", async () => {
  const { state, memberId, mutate } = await fixture();
  const taskId = mutate("admin", "saveTask", { title: "头像任务", scope: "global",
    dueDate: "2099-12-31", completionRule: "read", points: 0 }).taskId;
  mutate("member", "confirmTaskRead", { taskId });
  api = createLabApi(state);
  await store.sync({ force: true });
  const taskPage = loadPage("task-detail");
  taskPage.onLoad({ id: taskId });
  await taskPage.onShow();
  assert.match(taskPage.data.submissions.find((item) => item.userId === memberId).avatarDisplayUrl, /^https:/);
  const pointsPage = loadPage("points-admin");
  await pointsPage.onShow();
  const index = pointsPage.data.members.findIndex((item) => item.id === memberId);
  await pointsPage.onMemberChange({ detail: { value: index } });
  assert.match(pointsPage.data.selectedMember.avatarDisplayUrl, /^https:/);
  const before = calls.filter((item) => item.action === "getAvatarUrls").length;
  await pointsPage.onMemberAvatarError();
  await pointsPage.onMemberAvatarError();
  assert.equal(calls.filter((item) => item.action === "getAvatarUrls").length, before + 1);
  assert.equal(pointsPage.data.selectedMember.avatarDisplayUrl, "");
});

test("通过云函数的同一请求重试不会重复补记或解散", async () => {
  const { state, memberId, mutate } = await fixture();
  state.attendanceAnomalies.push({ id: "a", userId: memberId, date: "2026-08-28", checkInAt: "2026-08-28T01:00:00Z" });
  const competitionId = mutate("admin", "saveCompetition", { title: "幂等队伍", startDate: "2026-01-01",
    endDate: "2099-12-31", participationMode: "team", totalPoints: 1,
    stages: [{ id: "first", name: "首节点", weight: 1 }] }).competitionId;
  const projectId = mutate("member", "createCompetitionTeam", { competitionId }).projectId;
  api = createLabApi(state);
  const payload = { anomalyId: "a", decision: "count", checkOutAt: "2026-08-28T03:00:00Z", resolution: "核验" };
  await api.invoke("admin", "resolveAttendanceAnomaly", payload, "count-retry");
  const duplicate = await api.invoke("admin", "resolveAttendanceAnomaly", payload, "count-retry");
  assert.equal(duplicate.result.duplicate, true);
  assert.equal(api.state.attendanceRecords.length, 1);
  const confirmationToken = (await api.invoke("admin", "getTeamDissolutionImpact", { projectId })).confirmationToken;
  await api.invoke("admin", "dissolveTeam", { projectId, confirmed: true, confirmationToken }, "dissolve-retry");
  const dissolved = await api.invoke("admin", "dissolveTeam", { projectId, confirmed: true, confirmationToken }, "dissolve-retry");
  assert.equal(dissolved.result.duplicate, true);
  assert.equal(api.state.auditLogs.filter((item) => item.action === "dissolve_team").length, 1);
});
