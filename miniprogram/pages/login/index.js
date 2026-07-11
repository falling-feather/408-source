const store = require("../../services/backend");
const wechatAuth = require("../../services/wechat-auth");
const runtime = require("../../config/runtime");

Page({
  data: {
    nickname: "",
    busy: false,
    needsProfile: false,
    showLocalLogin: false,
    pendingIdentity: null,
    localLoginEnabled: runtime.auth.localLoginEnabled,
    modeNote: wechatAuth.isCloudAuthEnabled()
      ? "微信身份通过云函数与唯一OpenID绑定。"
      : "当前使用本机身份模拟；部署登录云函数后切换为OpenID绑定。",
  },

  async onShow() {
    try {
      await store.sync();
      if (store.getCurrentUser()) {
        wx.switchTab({ url: "/pages/index/index" });
      }
    } catch (error) {
      console.warn("登录态恢复失败", error);
    }
  },

  onNicknameInput(event) {
    this.setData({ nickname: event.detail.value });
  },

  async startWechatLogin() {
    if (this.data.busy) return;
    this.setData({ busy: true, needsProfile: false });
    try {
      const identity = await wechatAuth.authorizeIdentity();
      const existingUser = await store.findIdentityUser(identity);
      if (existingUser) {
        await store.loginWithIdentity(identity, existingUser.nickname);
        this.enterWorkspace();
        return;
      }
      this.setData({
        pendingIdentity: identity,
        needsProfile: true,
        showLocalLogin: false,
        nickname: "",
      });
    } catch (error) {
      wx.showToast({ title: error.message, icon: "none" });
    } finally {
      this.setData({ busy: false });
    }
  },

  async completeWechatBinding() {
    if (!this.data.pendingIdentity) return;
    if (this.data.busy) return;
    this.setData({ busy: true });
    try {
      await store.loginWithIdentity(
        this.data.pendingIdentity,
        this.data.nickname,
      );
      this.enterWorkspace();
    } catch (error) {
      wx.showToast({ title: error.message, icon: "none" });
    } finally {
      this.setData({ busy: false });
    }
  },

  toggleLocalLogin() {
    this.setData({
      showLocalLogin: !this.data.showLocalLogin,
      needsProfile: false,
      pendingIdentity: null,
      nickname: "",
    });
  },

  backToWechatLogin() {
    this.setData({
      showLocalLogin: false,
      needsProfile: false,
      pendingIdentity: null,
      nickname: "",
    });
  },

  async enterLocalWorkspace() {
    try {
      await store.login(this.data.nickname);
      this.enterWorkspace();
    } catch (error) {
      wx.showToast({ title: error.message, icon: "none" });
    }
  },

  enterWorkspace() {
    wx.switchTab({ url: "/pages/index/index" });
  },
});
