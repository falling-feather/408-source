const test = require("node:test");
const assert = require("node:assert/strict");
const domain = require("../cloudfunctions/labApi/domain");
const { createLabApi } = require("./lab-api-harness.cjs");
let api, definition;
const storage = {};
global.Page = value => { definition = value; };
global.wx = {
  getStorageSync: key => storage[key], setStorageSync: (key, value) => { storage[key] = value; },
  removeStorageSync: key => { delete storage[key]; }, showToast() {}, setNavigationBarTitle() {},
  showModal: ({ success }) => { if (success) success({ confirm: true }); },
  cloud: { init() {}, callFunction({ data, success }) {
    api.invoke("student", data.action, data.payload, data.requestId)
      .then(result => success({ result: { ok: true, data: result } }))
      .catch(error => success({ result: { ok: false, error: { code: error.code, message: error.message } } }));
  } },
};
const store = require("../miniprogram/services/backend");

test("宠物页面显示并结算新的抽奖、喂养、训练和碎片数值", async t => {
  t.mock.method(require("node:crypto"), "randomInt", () => 0);
  const state = domain.createInitialState();
  const mutate = (openid, action, payload) => domain.dispatchMutation(state, openid, "", action, payload).result;
  mutate("admin", "login", { nickname: domain.SUPER_ADMIN_NICKNAME });
  const userId = mutate("student", "login", { nickname: "页面宠物成员" }).userId;
  mutate("admin", "setUserStatus", { targetUserId: userId, status: "active" });
  mutate("admin", "adjustUserPoints", { userId, amount: 100, reason: "测试" });
  state.attendanceRecords.push({ id: "page-settled", userId, date: "2026-08-28", status: "completed",
    checkInAt: "2026-08-28T01:00:00Z", checkOutAt: "2026-08-28T07:00:00Z" });
  api = createLabApi(state);
  store.logout();
  await store.sync({ force: true });
  require("../miniprogram/pages/pets/index");
  const page = Object.assign({}, definition, { data: structuredClone(definition.data), setData(values) { Object.assign(this.data, values); } });
  page.onLoad({});
  await page.onShow();
  assert.equal(page.data.petState.wallet.available.points, 100);
  assert.equal(page.data.drawCost, 12);
  assert.deepEqual(page.data.actions.map(action => [action.costText, action.experience]), [["3 积分", 15], ["120 分钟", 12], ["1 碎片", 20]]);
  await page.claimStarter();
  assert.equal(page.data.petState.pets.length, 1);
  const petId = page.data.selectedPet.id;
  await page.carePet({ currentTarget: { dataset: { action: "feed" } } });
  assert.equal(page.data.petState.wallet.available.points, 97);
  assert.equal(page.data.selectedPet.experience, 15);
  await page.drawPet();
  assert.equal(page.data.petState.wallet.available.points, 85);
  assert.ok(page.data.drawResult.speciesId);
  page.selectCurrency({ currentTarget: { dataset: { currency: "minutes" } } });
  assert.equal(page.data.drawCost, 240);
  await page.drawPet();
  assert.equal(page.data.petState.wallet.available.minutes, 120);
  await page.carePet({ currentTarget: { dataset: { action: "train" } } });
  assert.equal(page.data.petState.wallet.available.minutes, 0);
  await page.carePet({ currentTarget: { dataset: { action: "fragment" } } });
  assert.equal(page.data.selectedPet.experience, 47);
  assert.equal(page.data.selectedPet.fragments, 1);
  assert.equal(page.data.petState.wallet.historical.minutes, 360);
  page.setData({ selectedPetId: petId });
  await page.saveDisplay(false);
  assert.equal(store.getCurrentUser().displayPet, null);
  await page.saveDisplay(true);
  assert.equal(store.getCurrentUser().displayPet.speciesId, "cloudcat");
  assert.equal(page.data.petState.wallet.historical.points, 100);
  assert.equal(page.data.busy, false);
  page.onHide();
});

test("卡池选择同步概率、抽奖确认、实际消费和消费记录", async t => {
  t.mock.method(require("node:crypto"), "randomInt", () => 23);
  const page = Object.assign({}, definition, { data: structuredClone(definition.data), setData(values) { Object.assign(this.data, values); } });
  await page.load();
  assert.equal(page.data.selectedPoolId, "starter");
  assert.equal(page.data.species.length, 3);
  page.selectPool({ detail: { value: "1" } });
  assert.equal(page.data.selectedPoolId, "shenru");
  assert.equal(page.data.selectedPool.name, "神入池");
  assert.equal(page.data.species.length, 7);
  assert.equal(page.data.species.find(species => species.id === "bellybuddy").probability, "1%");
  assert.equal(page.data.species.find(species => species.id === "yellowbuddy").name, "柠团龙");
  assert.equal(page.data.species.find(species => species.id === "yellowbuddy").probability, "4%");
  assert.equal(page.data.species.find(species => species.id === "crystalfae").probability, "19%");
  assert.equal(page.data.species.some(species => species.id === "cricketbard"), false);
  const balance = page.data.petState.wallet.available.points;
  const originalModal = wx.showModal;
  let content;
  wx.showModal = options => { content = options.content; options.success({ confirm: true }); };
  try { await page.drawPet(); } finally { wx.showModal = originalModal; }
  assert.match(content, /神入池/);
  assert.equal(page.data.drawResult.speciesId, "bellybuddy");
  assert.equal(page.data.drawResult.name, "兜肚龙");
  assert.equal(page.data.drawResult.poolId, "shenru");
  assert.equal(page.data.selectedPoolId, "shenru");
  assert.equal(page.data.petState.wallet.available.points, balance - 12);
  await page.refreshHistory();
  assert.equal(page.data.history[0].label, "神入池 · 宠物抽奖");
  page.selectPool({ detail: { value: "2" } });
  assert.equal(page.data.species.length, 6);
  assert.equal(page.data.species.find(species => species.id === "cricketbard").probability, "5%");
  assert.equal(page.data.species.some(species => species.id === "crystalfae"), false);
  assert.equal(page.data.drawResult, null);
  page.onHide();
});

test("抽奖确认期间阻止重复弹窗、切换卡池和货币，取消后可重新操作", async () => {
  const page = Object.assign({}, definition, { data: structuredClone(definition.data), setData(values) { Object.assign(this.data, values); } });
  await page.load();
  const originalModal = wx.showModal;
  const modals = [];
  wx.showModal = options => modals.push(options);
  let pending;
  try {
    pending = [page.drawPet(), page.drawPet()];
    assert.equal(modals.length, 1);
    page.selectCurrency({ currentTarget: { dataset: { currency: "minutes" } } });
    assert.equal(page.data.drawCurrency, "points");
    page.selectPool({ detail: { value: "1" } });
    assert.equal(page.data.selectedPoolId, "starter");
  } finally {
    modals.forEach(modal => modal.success({ confirm: false }));
    await Promise.all(pending || []);
    wx.showModal = originalModal;
  }
  assert.equal(page.data.confirmingDraw, false);
  page.selectCurrency({ currentTarget: { dataset: { currency: "minutes" } } });
  assert.equal(page.data.drawCurrency, "minutes");
});

test("确认期间卡池目录更新会拒绝消费并刷新当前卡池", async () => {
  const catalog = require("../cloudfunctions/labApi/pets-catalog.json");
  const page = Object.assign({}, definition, { data: structuredClone(definition.data), setData(values) { Object.assign(this.data, values); } });
  await page.load();
  page.selectPool({ detail: { value: "1" } });
  const balance = page.data.petState.wallet.available.points;
  const version = catalog.version;
  const originalModal = wx.showModal;
  wx.showModal = options => { catalog.version += 1; options.success({ confirm: true }); };
  try {
    await page.drawPet();
    assert.equal(page.data.drawResult, null);
    assert.equal(page.data.petState.wallet.available.points, balance);
    assert.equal(page.data.petState.catalog.version, version + 1);
    assert.equal(page.data.selectedPoolId, "shenru");
  } finally { catalog.version = version; wx.showModal = originalModal; page.onHide(); }
});

test("初始伙伴按云端目录选择，不依赖形象排列顺序", async () => {
  const catalog = require("../cloudfunctions/labApi/pets-catalog.json");
  const originalStarter = catalog.starterSpeciesId;
  try {
    catalog.starterSpeciesId = "leafowl";
    const page = Object.assign({}, definition, { data: structuredClone(definition.data), setData(values) { Object.assign(this.data, values); } });
    await page.load();
    assert.equal(page.data.starterSpecies.id, "leafowl");
    assert.equal(page.data.starterSpecies.name, "叶叶鸮");
  } finally { catalog.starterSpeciesId = originalStarter; }
});

test("身份失效时清除私有页面数据，迟到的旧请求不能恢复钱包或消费记录", async () => {
  const page = Object.assign({}, definition, { data: structuredClone(definition.data), setData(values) { Object.assign(this.data, values); } });
  await page.onShow();
  assert.ok(page.data.petState);
  page.setData({ history: [{ id: "旧消费记录" }] });
  const userId = store.getCurrentUser().id;
  const originalCall = wx.cloud.callFunction;
  const releases = [];
  wx.cloud.callFunction = options => {
    if (["getPetState", "getPetTransactions"].includes(options.data.action)) {
      api.invoke("student", options.data.action, options.data.payload, options.data.requestId)
        .then(result => releases.push(() => options.success({ result: { ok: true, data: result } })));
    } else originalCall(options);
  };
  let pending;
  try {
    pending = [page.load(), page.loadHistory()];
    while (releases.length < 2) await new Promise(resolve => setImmediate(resolve));
    await api.invoke("admin", "setUserStatus", { targetUserId: userId, status: "suspended" });
    await store.sync({ force: true });
    await page.onShow();
    assert.equal(Boolean(page.data.petState), false);
    assert.equal(Boolean(page.data.selectedPet), false);
    assert.deepEqual(page.data.history, []);
    releases.forEach(release => release());
    releases.length = 0;
    await Promise.all(pending);
    assert.equal(Boolean(page.data.petState), false);
    assert.deepEqual(page.data.history, []);
  } finally {
    releases.forEach(release => release());
    await Promise.all(pending || []);
    wx.cloud.callFunction = originalCall;
    await api.invoke("admin", "setUserStatus", { targetUserId: userId, status: "active" });
    await store.sync({ force: true });
  }
});

test("页面重新核验后，旧的抽奖确认不能发起消费", async () => {
  const page = Object.assign({}, definition, { data: structuredClone(definition.data), setData(values) { Object.assign(this.data, values); } });
  await page.onShow();
  const originalModal = wx.showModal;
  let release;
  wx.showModal = options => { release = () => options.success({ confirm: true }); };
  const balance = page.data.petState.wallet.available.points;
  const draw = page.drawPet();
  try {
    await page.onShow();
    release();
    release = null;
    await draw;
    assert.equal(page.data.petState.wallet.available.points, balance);
  } finally {
    if (release) release();
    await draw;
    wx.showModal = originalModal;
  }
});
