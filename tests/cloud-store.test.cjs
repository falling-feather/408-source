const test = require("node:test");
const assert = require("node:assert/strict");

const storage = {};
const calls = [];
let snapshot = {
  schemaVersion: 4,
  version: 1,
  currentUserId: "user-admin",
  users: [
    {
      id: "user-admin",
      nickname: "落入白川的羽",
      role: "super_admin",
      points: 0,
      joinedAt: "2026-07-12T00:00:00.000Z",
    },
  ],
  competitions: [],
  projects: [],
  participations: [],
  tasks: [],
  taskCompletions: [],
  pointLedger: [],
};

global.wx = {
  getStorageSync(key) {
    return storage[key] || null;
  },
  setStorageSync(key, value) {
    storage[key] = JSON.parse(JSON.stringify(value));
  },
  removeStorageSync(key) {
    delete storage[key];
  },
  cloud: {
    init(options) {
      calls.push({ kind: "init", options });
    },
    callFunction(options) {
      calls.push({ kind: "call", action: options.data.action });
      if (options.data.action === "session") {
        options.success({ result: { ok: true, data: { snapshot } } });
        return;
      }
      if (options.data.action === "saveCompetition") {
        const competition = Object.assign(
          { id: "competition-cloud", updatedAt: "2026-07-12T01:00:00.000Z" },
          options.data.payload,
        );
        snapshot = Object.assign({}, snapshot, {
          version: snapshot.version + 1,
          competitions: [competition],
        });
        options.success({
          result: {
            ok: true,
            data: {
              result: { competitionId: competition.id },
              snapshot,
            },
          },
        });
        return;
      }
      options.success({
        result: {
          ok: false,
          error: { code: "UNKNOWN_ACTION", message: "未知操作" },
        },
      });
    },
  },
};

const store = require("../miniprogram/services/cloud-store");

test("云端会话同步到本地只读快照", async () => {
  await store.init();
  const user = await store.sync();
  await store.sync();

  assert.equal(user.id, "user-admin");
  assert.equal(store.getCurrentUser().role, "super_admin");
  assert.deepEqual(store.listGroups(), []);
  assert.equal(store.getUserGroup("user-admin"), null);
  assert.deepEqual(store.listGroupApplications("user-admin", true), []);
  assert.equal(storage[store.CACHE_KEY].version, 1);
  assert.equal(calls.filter((item) => item.kind === "init").length, 1);
  assert.equal(calls.filter((item) => item.action === "session").length, 1);
});

test("云端写操作以服务端返回快照替换本地状态", async () => {
  const competition = await store.saveCompetition({
    title: "云端竞赛",
    level: "B",
    startDate: "2026-07-12",
    endDate: "2026-12-31",
    participationMode: "both",
    totalPoints: 1,
    stages: [{ id: "stage-1", name: "申报书提交", weight: 1 }],
  });

  assert.equal(competition.id, "competition-cloud");
  assert.equal(store.listCompetitions().length, 1);
  assert.equal(storage[store.CACHE_KEY].version, 2);
  assert.equal(
    calls.filter((item) => item.action === "saveCompetition").length,
    1,
  );
});
