const test = require("node:test");
const assert = require("node:assert/strict");
const domain = require("../cloudfunctions/labApi/domain");
const { createLabApi } = require("./lab-api-harness.cjs");

function fixture() {
  const state = domain.createInitialState();
  const members = {};
  for (const [openid, nickname] of [["admin", domain.SUPER_ADMIN_NICKNAME], ["alice", "成员甲"], ["bob", "成员乙"], ["pending", "待审核"]]) {
    domain.dispatchMutation(state, openid, "", "login", { nickname });
    const user = domain.findUserByOpenid(state, openid);
    if (openid !== "pending") user.status = "active";
    user.avatarUrl = `cloud://env/lab-avatars/${user.id}/avatar.jpg`;
    members[openid] = user;
  }
  return { api: createLabApi(state), members };
}

test("头像下载经云端授权，普通成员可查看其他成员头像而访客被拒绝", async () => {
  const { api, members } = fixture();
  const response = await api.invoke("alice", "getAvatarUrls", { fileIds: [members.bob.avatarUrl] });
  assert.match(response.urls[members.bob.avatarUrl], /^https:/);
  assert.equal(api.calls.filter((call) => call.kind === "sign").length, 1);
  await assert.rejects(api.invoke("guest", "getAvatarUrls", { fileIds: [members.bob.avatarUrl] }), (e) => e.code === "PROFILE_REQUIRED");
});

test("受限成员只能获取本人头像，头像接口不能签名材料或其他不可见文件", async () => {
  const { api, members } = fixture();
  assert.ok((await api.invoke("pending", "getAvatarUrls", { fileIds: [members.pending.avatarUrl] })).urls[members.pending.avatarUrl]);
  for (const identity of ["alice", "pending"]) {
    const file = identity === "alice" ? members.pending.avatarUrl : members.alice.avatarUrl;
    await assert.rejects(api.invoke(identity, "getAvatarUrls", { fileIds: [file] }), (e) => e.code === "FORBIDDEN");
    await assert.rejects(api.invoke(identity, "getAvatarUrls", { fileIds: ["cloud://env/lab-submissions/private.pdf"] }), (e) => e.code === "FORBIDDEN");
  }
  await assert.rejects(api.invoke("admin", "getAvatarUrls", { fileIds: Array(51).fill(members.alice.avatarUrl) }), (e) => e.code === "VALIDATION_ERROR");
  assert.ok((await api.invoke("admin", "getAvatarUrls", { fileIds: [members.pending.avatarUrl] })).urls[members.pending.avatarUrl]);
});

test("头像客户端批量取图、单图刷新都走云函数且使用已有缓存", async () => {
  const { api, members } = fixture();
  const actions = [];
  const storage = {};
  global.wx = {
    getStorageSync: (key) => storage[key],
    setStorageSync: (key, value) => { storage[key] = value; },
    cloud: {
      init() {},
      getTempFileURL() { throw new Error("不应由客户端直接获取私有头像链接"); },
      callFunction({ data, success }) {
        actions.push(data.action);
        api.invoke("alice", data.action, data.payload, data.requestId)
          .then((result) => success({ result: { ok: true, data: result } }));
      },
    },
  };
  const store = require("../miniprogram/services/cloud-store");
  const urls = await store.resolveAvatarUrls([members.alice, members.bob]);
  assert.match(urls[members.bob.id], /^https:/);
  assert.equal(actions.filter((action) => action === "getAvatarUrls").length, 1);
  const cached = await store.resolveAvatarUrl(members.bob.avatarUrl, members.bob.updatedAt);
  assert.equal(cached, urls[members.bob.id]);
  await store.refreshAvatarUrl(members.bob.avatarUrl, members.bob.updatedAt);
  assert.equal(actions.filter((action) => action === "getAvatarUrls").length, 2);
});
