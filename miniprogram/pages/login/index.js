const store = require("../../services/backend");
const runtime = require("../../config/runtime");
const PENDING_TEAM_INVITE_KEY = "lab-pending-team-invite-v1";

Page({
  data: {
    nickname: "",
    busy: false,
    needsProfile: false,
    showLocalLogin: false,
    pendingIdentity: null,
    localLoginEnabled: runtime.auth.localLoginEnabled,
    modeNote: runtime.cloud.enabled
      ? "微信身份由业务云函数上下文直接绑定唯一OpenID。"
      : "当前使用本机身份模拟；启用微信云开发后切换为OpenID绑定。",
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
      await store.sync({ force: true });
      const existingUser = store.getCurrentUser();
      if (existingUser) {
        this.enterWorkspace();
        return;
      }
      this.setData({
        pendingIdentity: { source: "wechat_cloud_context" },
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
      await store.login(this.data.nickname);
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

  continueBrowsing() {
    this.setData({
      showLocalLogin: false,
      needsProfile: false,
      pendingIdentity: null,
      nickname: "",
    });
    const pages = typeof getCurrentPages === "function" ? getCurrentPages() : [];
    const goHome = () => wx.switchTab({ url: "/pages/index/index" });
    if (pages.length > 1) {
      wx.navigateBack({ delta: 1, fail: goHome });
      return;
    }
    goHome();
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
    const pending = wx.getStorageSync
      ? wx.getStorageSync(PENDING_TEAM_INVITE_KEY)
      : null;
    if (pending && pending.competitionId && pending.token &&
        Number(pending.expiresAt || 0) > Date.now()) {
      wx.reLaunch({
        url: `/pages/competition-detail/index?id=${pending.competitionId}&invite=${pending.token}`,
      });
      return;
    }
    if (pending && wx.removeStorageSync) wx.removeStorageSync(PENDING_TEAM_INVITE_KEY);
    wx.switchTab({ url: "/pages/index/index" });
  },
});
