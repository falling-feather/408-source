const runtime = require("../config/runtime");

const PREVIEW_ID_KEY = "lab-collaboration-local-wechat-identity";

let cloudInitialized = false;

function runWxLogin() {
  return new Promise((resolve, reject) => {
    wx.login({
      timeout: 6000,
      success(result) {
        if (result.code) {
          resolve(result.code);
          return;
        }
        reject(new Error("未能获取微信登录凭证"));
      },
      fail() {
        reject(new Error("微信登录失败，请稍后重试"));
      },
    });
  });
}

function ensureCloud() {
  if (!runtime.auth.cloudEnabled || !wx.cloud) return false;
  if (cloudInitialized) return true;
  const options = { traceUser: true };
  if (runtime.auth.cloudEnvId) options.env = runtime.auth.cloudEnvId;
  wx.cloud.init(options);
  cloudInitialized = true;
  return true;
}

function callLoginFunction(code) {
  return new Promise((resolve, reject) => {
    wx.cloud.callFunction({
      name: runtime.auth.loginFunctionName,
      data: { code },
      success(response) {
        const result = response.result || {};
        if (!result.openid) {
          reject(new Error("登录云函数未返回OpenID"));
          return;
        }
        resolve({
          identityKey: "openid:" + result.openid,
          openid: result.openid,
          unionid: result.unionid || "",
          source: "wechat_cloud",
        });
      },
      fail() {
        reject(new Error("微信身份服务暂时不可用"));
      },
    });
  });
}

function withTimeout(promise, timeoutMs) {
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      setTimeout(() => reject(new Error("微信身份服务响应超时")), timeoutMs);
    }),
  ]);
}

function getLocalPreviewIdentity() {
  let identityKey = wx.getStorageSync(PREVIEW_ID_KEY);
  if (!identityKey) {
    identityKey =
      "preview:" +
      Date.now().toString(36) +
      ":" +
      Math.random().toString(36).slice(2, 10);
    wx.setStorageSync(PREVIEW_ID_KEY, identityKey);
  }
  return {
    identityKey,
    openid: "",
    unionid: "",
    source: "local_preview",
  };
}

async function authorizeIdentity() {
  const code = await runWxLogin();
  if (ensureCloud()) {
    try {
      return await withTimeout(
        callLoginFunction(code),
        runtime.auth.cloudTimeoutMs,
      );
    } catch (error) {
      if (!runtime.auth.allowLocalPreviewFallback) throw error;
    }
  }
  if (!runtime.auth.allowLocalPreviewFallback) {
    throw new Error("微信身份服务尚未配置");
  }
  return getLocalPreviewIdentity();
}

function isCloudAuthEnabled() {
  return Boolean(runtime.auth.cloudEnabled);
}

module.exports = {
  authorizeIdentity,
  isCloudAuthEnabled,
};
