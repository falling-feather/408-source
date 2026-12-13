const test = require("node:test");
const assert = require("node:assert/strict");
const domain = require("../cloudfunctions/labApi/domain");
const { createLabApi } = require("./lab-api-harness.cjs");
const catalog = require("../cloudfunctions/labApi/pets-catalog.json");

function quoted(action, payload) {
  if (Object.hasOwn(payload, "terms")) return payload;
  if (action === "drawPet") {
    const poolId = payload.poolId || catalog.draw.defaultPoolId;
    return { ...payload, poolId, terms: { poolId, currency: payload.currency,
      cost: catalog.draw.costs[payload.currency], catalogVersion: catalog.version } };
  }
  const care = action === "careForPet" && catalog.actions.find(item => item.id === payload.action);
  return care ? { ...payload, terms: { currency: care.currency, cost: care.cost, experience: care.experience } } : payload;
}

function fixture() {
  const state = domain.createInitialState();
  const mutate = (openid, action, payload = {}) => domain.dispatchMutation(state, openid, "", action, quoted(action, payload)).result;
  mutate("admin", "login", { nickname: domain.SUPER_ADMIN_NICKNAME });
  const userId = mutate("student", "login", { nickname: "宠物测试成员" }).userId;
  mutate("admin", "setUserStatus", { targetUserId: userId, status: "active" });
  mutate("admin", "adjustUserPoints", { userId, amount: 100, reason: "测试积分" });
  state.attendanceRecords.push({ id: "settled", userId, date: "2026-08-28", status: "completed",
    checkInAt: "2026-08-28T01:00:00Z", checkOutAt: "2026-08-28T07:00:00Z" });
  domain.ensureState(state);
  return { state, mutate, userId };
}

test("宠物初始化为新增字段，历史积分、打卡和材料保持原值", () => {
  const { state, userId } = fixture();
  const records = JSON.stringify(state.attendanceRecords);
  const points = JSON.stringify(state.pointLedger);
  const petState = domain.getPetState(state, "student");
  assert.deepEqual(petState.wallet.available, { points: 100, minutes: 360 });
  assert.equal(petState.pets.length, 0);
  assert.equal(petState.profile.starterClaimed, false);
  assert.equal(JSON.stringify(state.attendanceRecords), records);
  assert.equal(JSON.stringify(state.pointLedger), points);
  assert.equal(domain.createSnapshot(state, "student").users.find(u => u.id === userId).points, 100);
});

test("初始伙伴只能领取一次，展示只能选择自己的宠物", () => {
  const { state, mutate, userId } = fixture();
  const result = mutate("student", "claimStarterPet");
  assert.equal(state.pets[0].speciesId, "cloudcat");
  assert.equal(state.pets[0].userId, userId);
  assert.throws(() => mutate("student", "claimStarterPet"), e => e.code === "STARTER_ALREADY_CLAIMED");
  mutate("student", "setPetDisplay", { petId: result.petId, enabled: false });
  assert.equal(domain.createSnapshot(state, "admin").users.find(u => u.id === userId).displayPet, null);
  mutate("student", "setPetDisplay", { petId: result.petId, enabled: true });
  assert.equal(domain.createSnapshot(state, "admin").users.find(u => u.id === userId).displayPet.speciesId, "cloudcat");
  assert.throws(() => mutate("admin", "setPetDisplay", { petId: result.petId, enabled: true }), e => e.code === "FORBIDDEN");
});

test("积分抽奖和喂养只减少可用余额，不改历史流水", () => {
  const { state, mutate } = fixture();
  const { petId } = mutate("student", "claimStarterPet");
  const before = JSON.stringify(state.pointLedger);
  mutate("student", "drawPet", { currency: "points", price: 0 });
  mutate("student", "careForPet", { petId, action: "feed", experience: 999999 });
  const petState = domain.getPetState(state, "student");
  assert.equal(petState.wallet.available.points, 85);
  assert.equal(petState.wallet.historical.points, 100);
  assert.equal(petState.pets.find(p => p.id === petId).experience, 15);
  assert.equal(JSON.stringify(state.pointLedger), before);
  assert.equal(state.petTransactions.length, 2);
});

test("已结算分钟可以消费，进行中时间不能消费且重叠规则不重复入账", () => {
  const { state, mutate, userId } = fixture();
  const { petId } = mutate("student", "claimStarterPet");
  state.attendanceRecords.push({ ...state.attendanceRecords[0], id: "same-interval" });
  state.attendanceRecords.push({ id: "active", userId, date: "2026-08-29", status: "active",
    checkInAt: "2026-08-29T01:00:00Z", scheduledEndAt: Date.parse("2099-08-29T04:00:00Z") });
  assert.equal(domain.getPetState(state, "student").wallet.available.minutes, 360);
  mutate("student", "drawPet", { currency: "minutes" });
  mutate("student", "careForPet", { petId, action: "train" });
  const petState = domain.getPetState(state, "student");
  assert.equal(petState.wallet.available.minutes, 0);
  assert.equal(petState.wallet.historical.minutes, 360);
  assert.equal(state.attendanceRecords.length, 3);
});

test("余额不足、未知动作和未审核身份不能养成或抽奖", () => {
  const { state, mutate, userId } = fixture();
  const { petId } = mutate("student", "claimStarterPet");
  mutate("admin", "adjustUserPoints", { userId, amount: -100, reason: "积分核对" });
  for (const payload of [{ currency: "points" }, { currency: "cash" }]) {
    assert.throws(() => mutate("student", "drawPet", payload), e => ["INSUFFICIENT_PET_BALANCE", "INVALID_CURRENCY"].includes(e.code));
  }
  assert.throws(() => mutate("student", "careForPet", { petId, action: "free-upgrade" }), e => e.code === "INVALID_PET_ACTION");
  assert.equal(state.petTransactions.length, 0);
  mutate("pending", "login", { nickname: "待审核宠物成员" });
  assert.throws(() => mutate("pending", "claimStarterPet"), e => e.code === "MEMBERSHIP_PENDING");
  assert.throws(() => domain.getPetState(state, "pending"), e => e.code === "MEMBERSHIP_PENDING");
});

test("管理员纠错后出现余额缺口时不抹掉消费，继续获得积分可偿还缺口", () => {
  const { state, mutate, userId } = fixture();
  mutate("student", "drawPet", { currency: "points" });
  mutate("admin", "adjustUserPoints", { userId, amount: -95, reason: "历史积分纠错" });
  let wallet = domain.getPetState(state, "student").wallet;
  assert.equal(wallet.historical.points, 5);
  assert.equal(wallet.available.points, 0);
  assert.equal(wallet.debt.points, 7);
  assert.equal(state.petTransactions.length, 1);
  mutate("admin", "adjustUserPoints", { userId, amount: 20, reason: "后续贡献" });
  wallet = domain.getPetState(state, "student").wallet;
  assert.equal(wallet.available.points, 13);
  assert.equal(wallet.debt.points, 0);
});

test("私人钱包和收藏不出现在访客或其他成员快照中", () => {
  const { state, mutate } = fixture();
  mutate("student", "claimStarterPet");
  const guest = domain.getSession(state, "guest").snapshot;
  assert.equal(guest.petWallet, undefined);
  assert.equal(guest.pets, undefined);
  const other = domain.createSnapshot(state, "admin");
  assert.equal(other.petWallet.available.points, 0);
  assert.equal(other.pets, undefined);
  assert.ok(other.users.some(user => user.displayPet));
});

test("宠物扣款经过实际云入口且同一请求重试不二次收费", async () => {
  const { state } = fixture();
  const api = createLabApi(state);
  await api.invoke("student", "claimStarterPet", {}, "starter");
  const payload = quoted("drawPet", { currency: "points" });
  await api.invoke("student", "drawPet", payload, "draw-once");
  const duplicate = await api.invoke("student", "drawPet", payload, "draw-once");
  assert.equal(duplicate.result.duplicate, true);
  assert.equal(api.state.petTransactions.length, 1);
  assert.equal((await api.invoke("student", "getPetState")).wallet.available.points, 88);
});

test("旧价格、旧经验和缺失确认条款不会扣款或改变宠物", () => {
  const { state, mutate } = fixture();
  const { petId } = mutate("student", "claimStarterPet");
  const before = JSON.stringify([state.pets, state.petTransactions, state.pointLedger, state.attendanceRecords]);
  for (const [action, payload] of [
    ["drawPet", { currency: "points", terms: { currency: "points", cost: 20 } }],
    ["drawPet", { currency: "minutes", terms: { currency: "minutes", cost: 120 } }],
    ["drawPet", { currency: "points", terms: null }],
    ["careForPet", { petId, action: "feed", terms: { currency: "points", cost: 5, experience: 15 } }],
    ["careForPet", { petId, action: "train", terms: { currency: "minutes", cost: 30, experience: 12 } }],
    ["careForPet", { petId, action: "fragment", terms: { currency: "fragments", cost: 1, experience: 40 } }],
    ["careForPet", { petId, action: "feed", terms: { currency: "minutes", cost: 3, experience: 15 } }],
  ]) {
    assert.throws(() => mutate("student", action, payload), error => error.code === "PET_RULES_CHANGED");
    assert.equal(JSON.stringify([state.pets, state.petTransactions, state.pointLedger, state.attendanceRecords]), before);
  }
});

test("新喂养和碎片收益不会重算旧消费或旧经验", () => {
  const { state, mutate, userId } = fixture();
  const { petId } = mutate("student", "claimStarterPet");
  state.pets[0].experience = 67;
  state.pets[0].fragments = 2;
  state.petTransactions.push(
    { id: "old-feed", userId, petId, currency: "points", amount: 5, purpose: "feed" },
    { id: "old-train", userId, petId, currency: "minutes", amount: 30, purpose: "train" },
    { id: "old-fragment", userId, petId, currency: "fragments", amount: 1, purpose: "fragment" },
  );
  const old = structuredClone(state.petTransactions);
  mutate("student", "careForPet", { petId, action: "feed" });
  mutate("student", "careForPet", { petId, action: "train" });
  mutate("student", "careForPet", { petId, action: "fragment" });
  const petState = domain.getPetState(state, "student");
  assert.deepEqual(state.petTransactions.slice(0, 3), old);
  assert.deepEqual(state.petTransactions.map(entry => entry.amount), [5, 30, 1, 3, 120, 1]);
  assert.deepEqual(petState.wallet.available, { points: 92, minutes: 210 });
  assert.deepEqual(petState.wallet.historical, { points: 100, minutes: 360 });
  assert.equal(petState.pets[0].experience, 114);
  assert.equal(petState.pets[0].fragments, 1);
});
