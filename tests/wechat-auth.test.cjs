const test = require("node:test");
const assert = require("node:assert/strict");

const storage = {};
global.wx = {
  login(options) {
    options.success({ code: "temporary-login-code" });
  },
  getStorageSync(key) {
    return storage[key] || "";
  },
  setStorageSync(key, value) {
    storage[key] = value;
  },
  cloud: {
    init() {},
    callFunction(options) {
      options.success({
        result: {
          openid: "openid-test-user",
          unionid: "",
        },
      });
    },
  },
};

const wechatAuth = require("../miniprogram/services/wechat-auth");

test("微信登录通过云函数映射为稳定的OpenID身份", async () => {
  const first = await wechatAuth.authorizeIdentity();
  const second = await wechatAuth.authorizeIdentity();
  assert.equal(first.source, "wechat_cloud");
  assert.equal(first.identityKey, second.identityKey);
  assert.equal(first.identityKey, "openid:openid-test-user");
  assert.equal(first.openid, "openid-test-user");
});
