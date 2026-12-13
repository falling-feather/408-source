const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const domain = require("../cloudfunctions/labApi/domain");
const pets = require("../cloudfunctions/labApi/pets");
const catalog = require("../cloudfunctions/labApi/pets-catalog.json");
const { createLabApi } = require("./lab-api-harness.cjs");

const expectedPools = {
  starter: { cloudcat: 50, emberfox: 35, leafowl: 15 },
  shenru: { tealbuddy: 19, yellowbuddy: 4, bellybuddy: 1, branchling: 19, crystalfae: 19, azuresquirrel: 19, plumskunk: 19 },
  spirits: { pearldragon: 19, leafmonkey: 19, cricketbard: 5, crimsonwyvern: 19, whitecrane: 19, coinchest: 19 },
};

function quote(poolId, currency = "points") {
  return { poolId, currency, terms: { poolId, currency, cost: catalog.draw.costs[currency], catalogVersion: catalog.version } };
}

function fixture() {
  const state = domain.createInitialState();
  const mutate = (openid, action, payload = {}) => domain.dispatchMutation(state, openid, "", action, payload).result;
  mutate("admin", "login", { nickname: domain.SUPER_ADMIN_NICKNAME });
  const userId = mutate("student", "login", { nickname: "卡池测试成员" }).userId;
  mutate("admin", "setUserStatus", { targetUserId: userId, status: "active" });
  mutate("admin", "adjustUserPoints", { userId, amount: 5000, reason: "卡池测试" });
  state.attendanceRecords.push({ id: "pool-settled", userId, date: "2026-10-20", status: "completed",
    checkInAt: "2026-10-20T01:00:00Z", checkOutAt: "2026-10-20T07:00:00Z" });
  domain.ensureState(state);
  return { state, userId, mutate };
}

test("三卡池覆盖十六种宠物，互换后概率准确且三只伙伴已改名", () => {
  assert.equal(catalog.version, 2);
  assert.equal(catalog.draw.defaultPoolId, "starter");
  assert.deepEqual(catalog.draw.pools.map(pool => pool.name), ["新手池", "神入池", "精灵池"]);
  const ids = [];
  for (const pool of catalog.draw.pools) {
    assert.deepEqual(Object.fromEntries(pool.entries.map(entry => [entry.speciesId, entry.weight])), expectedPools[pool.id]);
    assert.equal(pool.entries.reduce((sum, entry) => sum + entry.weight, 0), 100);
    ids.push(...pool.entries.map(entry => entry.speciesId));
  }
  assert.equal(new Set(ids).size, 16);
  assert.equal(ids.length, 16);
  assert.deepEqual(new Set(catalog.species.map(species => species.id)), new Set(ids));
  assert.deepEqual(["tealbuddy", "yellowbuddy", "bellybuddy"].map(id => catalog.species.find(species => species.id === id).name),
    ["青眠兽", "柠团龙", "兜肚龙"]);
});

test("枚举每张整数签核验卡池概率，池间不会串抽", () => {
  for (const pool of catalog.draw.pools) {
    const counts = {};
    for (let ticket = 0; ticket < 100; ticket += 1) {
      const speciesId = pets.pickSpecies(pool, ticket);
      counts[speciesId] = (counts[speciesId] || 0) + 1;
    }
    assert.deepEqual(counts, expectedPools[pool.id]);
  }
});

test("选池经过真实领域结算并记录卡池，两种货币均保持历史累计", t => {
  let ticket = 23;
  t.mock.method(crypto, "randomInt", total => { assert.equal(total, 100); return ticket; });
  const { state, mutate } = fixture();
  const originalFacts = JSON.stringify([state.pointLedger, state.attendanceRecords]);
  let result = mutate("student", "drawPet", quote("shenru"));
  assert.equal(result.speciesId, "bellybuddy");
  assert.equal(result.poolId, "shenru");
  ticket = 38;
  result = mutate("student", "drawPet", quote("spirits", "minutes"));
  assert.equal(result.speciesId, "cricketbard");
  assert.equal(result.poolId, "spirits");
  assert.deepEqual(state.petTransactions.map(entry => [entry.poolId, entry.poolName, entry.catalogVersion, entry.currency, entry.amount]),
    [["shenru", "神入池", 2, "points", 12], ["spirits", "精灵池", 2, "minutes", 240]]);
  assert.deepEqual(domain.getPetState(state, "student").wallet.available, { points: 4988, minutes: 120 });
  assert.ok(JSON.stringify([state.pointLedger, state.attendanceRecords]) === originalFacts, "抽奖不得改写历史积分或打卡事实");
});

test("部分缺失、伪造、过期卡池确认一律拒绝，不能扣款或赠送宠物", () => {
  const { state, mutate } = fixture();
  const payloads = [
    { currency: "points", terms: { currency: "points", cost: 12, catalogVersion: catalog.version } },
    quote("unknown"),
    { ...quote("shenru"), terms: { ...quote("shenru").terms, poolId: "starter" } },
    { ...quote("shenru"), terms: { ...quote("shenru").terms, catalogVersion: 1 } },
    { ...quote("shenru"), terms: { poolId: "shenru", currency: "points", cost: 12 } },
  ];
  const before = JSON.stringify(state);
  for (const payload of payloads) {
    assert.throws(() => mutate("student", "drawPet", payload), error => error.code === "PET_RULES_CHANGED");
    assert.ok(JSON.stringify(state) === before, "非法确认不得改变状态");
  }
});

test("旧版目录和抽奖继续使用新手池，新版显式获取三卡池", async t => {
  t.mock.method(crypto, "randomInt", () => 99);
  const { state } = fixture();
  const api = createLabApi(state);
  const legacy = await api.invoke("student", "getPetState", {});
  assert.deepEqual(legacy.catalog.species.map(species => [species.id, species.weight]),
    [["cloudcat", 50], ["emberfox", 35], ["leafowl", 15]]);
  assert.equal(legacy.catalog.draw.pools, undefined);
  const modern = await api.invoke("student", "getPetState", { supportsPools: true });
  assert.equal(modern.catalog.species.length, 16);
  assert.equal(modern.catalog.draw.pools.length, 3);
  const result = await api.invoke("student", "drawPet", {
    currency: "points", terms: { currency: "points", cost: 12 },
  }, "legacy-pool-draw");
  assert.equal(result.result.speciesId, "leafowl");
  assert.equal(result.result.poolId, "starter");
  assert.equal(api.state.petTransactions.length, 1);
  assert.equal(api.state.petTransactions[0].amount, 12);
});

test("旧版收藏视图仅显示可识别形象，既有新宠物与碎片不删除", async t => {
  t.mock.method(crypto, "randomInt", () => 0);
  const { state, mutate } = fixture();
  mutate("student", "claimStarterPet");
  const newer = mutate("student", "drawPet", quote("spirits"));
  mutate("student", "drawPet", quote("spirits"));
  const api = createLabApi(state);
  const legacy = await api.invoke("student", "getPetState", {});
  const modern = await api.invoke("student", "getPetState", { supportsPools: true });
  assert.deepEqual(legacy.pets.map(pet => pet.speciesId), ["cloudcat"]);
  assert.equal(modern.pets.find(pet => pet.id === newer.petId).fragments, 1);
  assert.equal(api.state.pets.length, 2);
});

test("十三只新宠物可抽取、重复转碎片、培养并在其他成员快照展示", t => {
  let ticket = 0;
  t.mock.method(crypto, "randomInt", () => ticket);
  const { state, mutate, userId } = fixture();
  for (const pool of catalog.draw.pools.filter(pool => pool.id !== "starter")) {
    ticket = 0;
    for (const entry of pool.entries) {
      const first = mutate("student", "drawPet", quote(pool.id));
      const duplicate = mutate("student", "drawPet", quote(pool.id));
      assert.equal(first.speciesId, entry.speciesId);
      assert.equal(duplicate.petId, first.petId);
      assert.equal(duplicate.duplicate, true);
      const care = catalog.actions.find(action => action.id === "feed");
      mutate("student", "careForPet", { petId: first.petId, action: care.id,
        terms: { currency: care.currency, cost: care.cost, experience: care.experience } });
      mutate("student", "setPetDisplay", { petId: first.petId, enabled: true });
      const shown = domain.createSnapshot(state, "admin").users.find(user => user.id === userId).displayPet;
      assert.equal(shown.speciesId, entry.speciesId);
      assert.equal(shown.sprite.basePath, `/images/pets/${entry.speciesId}`);
      assert.equal(state.pets.find(pet => pet.id === first.petId).experience, 15);
      assert.equal(state.pets.find(pet => pet.id === first.petId).fragments, 1);
      ticket += entry.weight;
    }
  }
  assert.equal(state.pets.length, 13);
});

test("卡池请求幂等，目录更新后旧回执仍可重放但新请求需重新确认", async t => {
  t.mock.method(crypto, "randomInt", () => 0);
  const { state } = fixture();
  const api = createLabApi(state);
  const payload = quote("spirits");
  const first = await api.invoke("student", "drawPet", payload, "pool-once");
  const version = catalog.version;
  try {
    catalog.version += 1;
    const retry = await api.invoke("student", "drawPet", payload, "pool-once");
    assert.equal(retry.result.transactionId, first.result.transactionId);
    assert.equal(retry.result.poolId, "spirits");
    assert.equal(api.state.petTransactions.length, 1);
    await assert.rejects(api.invoke("student", "drawPet", payload, "pool-new"), error => error.code === "PET_RULES_CHANGED");
    assert.equal(api.state.petTransactions.length, 1);
  } finally { catalog.version = version; }
});

test("十六只本地素材完整且主包控制在 2MiB 内", () => {
  const miniRoot = path.resolve(__dirname, "../miniprogram");
  for (const species of catalog.species) {
    for (const action of ["idle", "happy", "eat", "sleep", "walk", "poster"]) {
      const file = path.join(miniRoot, species.sprite.basePath, `${action}.png`);
      const png = fs.readFileSync(file);
      assert.equal(png.readUInt32BE(16), action === "poster" ? 64 : 512, file);
      assert.equal(png.readUInt32BE(20), 64, file);
    }
  }
  const bytes = directory => fs.readdirSync(directory, { withFileTypes: true }).reduce((total, entry) => {
    const file = path.join(directory, entry.name);
    return total + (entry.isDirectory() ? bytes(file) : fs.statSync(file).size);
  }, 0);
  assert.ok(bytes(miniRoot) < 2 * 1024 * 1024, "本地完整源码与素材必须留在主包预算内");
});
