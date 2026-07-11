const CLOUD_ENV_ID = "cloud1-d9g97gx2f979c12d3";

module.exports = {
  cloud: {
    enabled: true,
    envId: CLOUD_ENV_ID,
    apiFunctionName: "labApi",
    timeoutMs: 12000,
  },
  auth: {
    cloudEnabled: true,
    cloudEnvId: CLOUD_ENV_ID,
    loginFunctionName: "wechatLogin",
    cloudTimeoutMs: 4500,
    allowLocalPreviewFallback: false,
    localLoginEnabled: false,
  },
};
