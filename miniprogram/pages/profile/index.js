const store = require("../../services/backend");
const { getViewer, requireUser, requireAdmin } = require("../../utils/auth");
const { roleLabel } = require("../../utils/presenters");
const { ROLES, isAdminRole } = require("../../config/auth");
const appMeta = require("../../config/app-meta");
const { updateNoticeBadge } = require("../../utils/notice-badge");

function formatRuntime(startAt) {
  const elapsedSeconds = Math.max(0, Math.floor((Date.now() - startAt) / 1000));
  const days = Math.floor(elapsedSeconds / 86400);
  const hours = Math.floor((elapsedSeconds % 86400) / 3600);
  const minutes = Math.floor((elapsedSeconds % 3600) / 60);
  const seconds = elapsedSeconds % 60;
  return `${days}天${hours}时${minutes}分${seconds}秒`;
}

Page({
  data: {
    user: null,
    avatarText: "",
    avatarDisplayUrl: "",
    draftAvatarDisplayUrl: "",
    avatarTempPath: "",
    draftNickname: "",
    showProfileEditor: false,
    savingProfile: false,
    issuingAndroidCode: false,
    canIssueAndroidCode: store.isCloudBackend && typeof store.createAndroidWechatCode === "function",
    roleText: "",
    isAdmin: false,
    isGroupLeader: false,
    isSuperAdmin: false,
    projectCount: 0,
    completedProjectCount: 0,
    authStatusText: "",
    authStatusTone: "muted",
    appVersion: appMeta.version,
    runtimeText: formatRuntime(new Date(appMeta.runningSince).getTime()),
    unreadNoticeCount: 0,
    petWallet: null,
  },

  async onShow() {
    this.startRuntimeClock();
    const user = await getViewer();
    if (user) await this.renderProfile(user);
    else {
      this.setData({ user: null, unreadNoticeCount: 0 });
      updateNoticeBadge(0);
    }
  },

  onHide() {
    this.stopRuntimeClock();
  },

  onUnload() {
    this.stopRuntimeClock();
  },

  startRuntimeClock() {
    this.stopRuntimeClock();
    const startAt = new Date(appMeta.runningSince).getTime();
    const refresh = () => this.setData({ runtimeText: formatRuntime(startAt) });
    refresh();
    this.runtimeTimer = setInterval(refresh, 1000);
  },

  stopRuntimeClock() {
    if (!this.runtimeTimer) return;
    clearInterval(this.runtimeTimer);
    this.runtimeTimer = null;
  },

  async renderProfile(user) {
    const projects = store.listProjectsForUser(user.id);
    const cachedAvatarUrl = store.getCachedAvatarUrl
      ? store.getCachedAvatarUrl(user.avatarUrl, user.updatedAt)
      : "";
    const unreadNoticeCount = store.getUnreadNoticeCount
      ? store.getUnreadNoticeCount()
      : 0;
    this.setData({
      user,
      avatarText: user.nickname.slice(0, 1),
      avatarDisplayUrl: this.data.avatarTempPath || cachedAvatarUrl || (
        this.data.user && this.data.user.id === user.id
          ? this.data.avatarDisplayUrl
          : ""
      ),
      avatarTempPath: "",
      draftNickname: user.nickname,
      roleText: roleLabel(user.role),
      isAdmin: isAdminRole(user.role),
      isGroupLeader: Boolean(user.isGroupLeader),
      isSuperAdmin: user.role === ROLES.SUPER_ADMIN,
      projectCount: projects.length,
      completedProjectCount: projects.filter((project) => project.status === "completed").length,
      authStatusText:
        user.authSource === "wechat_cloud"
          ? "微信OpenID已绑定"
          : "本地验收身份",
      authStatusTone:
        user.authSource === "wechat_cloud" ? "success" : "warning",
      unreadNoticeCount,
      petWallet: store.getPetWallet ? store.getPetWallet() : null,
    });
    updateNoticeBadge(unreadNoticeCount);
    if (user.avatarUrl && !this.data.avatarTempPath) {
      const avatarDisplayUrl = await store.resolveAvatarUrl(user.avatarUrl, user.updatedAt);
      if (this.data.user && this.data.user.id === user.id && !this.data.avatarTempPath) {
        this.setData({ avatarDisplayUrl });
      }
    }
  },

  async createAndroidCode() {
    if (!this.data.canIssueAndroidCode || this.data.issuingAndroidCode) return;
    this.setData({ issuingAndroidCode: true });
    try {
      const result = await store.createAndroidWechatCode();
      if (!result || !result.code) throw new Error("授权码生成失败");
      wx.showModal({
        title: "安卓 App 登录码",
        content: result.code + "\n\n在安卓 App 的「微信小程序授权」中粘贴。5 分钟内有效，仅可使用一次。",
        confirmText: "复制",
        cancelText: "关闭",
        success: ({ confirm }) => {
          if (confirm) wx.setClipboardData({ data: result.code });
        },
      });
    } catch (error) {
      wx.showToast({ title: error.message || "授权码生成失败", icon: "none" });
    } finally {
      this.setData({ issuingAndroidCode: false });
    }
  },

  async onAvatarError() {
    const user = this.data.user;
    if (!user || !user.avatarUrl || !store.refreshAvatarUrl) return;
    const avatarDisplayUrl = await store.refreshAvatarUrl(user.avatarUrl, user.updatedAt);
    if (this.data.user && this.data.user.id === user.id && avatarDisplayUrl) {
      this.setData({ avatarDisplayUrl });
    }
  },

  async onDraftAvatarError() {
    if (this.data.avatarTempPath) return;
    const user = this.data.user;
    if (!user || !user.avatarUrl || !store.refreshAvatarUrl) return;
    const draftAvatarDisplayUrl = await store.refreshAvatarUrl(
      user.avatarUrl,
      user.updatedAt,
    );
    if (draftAvatarDisplayUrl) this.setData({ draftAvatarDisplayUrl });
  },

  onNicknameInput(event) {
    this.setData({ draftNickname: event.detail.value });
  },

  openProfileEditor() {
    if (!this.data.user) return;
    this.setData({
      showProfileEditor: true,
      draftNickname: this.data.user.nickname,
      draftAvatarDisplayUrl: this.data.avatarDisplayUrl,
      avatarTempPath: "",
    });
  },

  closeProfileEditor() {
    if (this.data.savingProfile) return;
    this.setData({
      showProfileEditor: false,
      draftNickname: this.data.user ? this.data.user.nickname : "",
      draftAvatarDisplayUrl: "",
      avatarTempPath: "",
    });
  },

  noop() {},

  onChooseAvatar(event) {
    const avatarTempPath = String(event.detail && event.detail.avatarUrl || "");
    if (!avatarTempPath) return;
    this.setData({ avatarTempPath, draftAvatarDisplayUrl: avatarTempPath });
  },

  async saveProfile() {
    const currentUser = await requireUser();
    if (this.data.savingProfile || !currentUser) return;
    const nickname = String(this.data.draftNickname || "").trim();
    if (!nickname) {
      wx.showToast({ title: "请输入昵称", icon: "none" });
      return;
    }
    this.setData({ savingProfile: true });
    try {
      let avatarUrl = this.data.user.avatarUrl || "";
      if (this.data.avatarTempPath) {
        const uploaded = await store.uploadAvatar(this.data.avatarTempPath);
        avatarUrl = uploaded.fileId;
      }
      const user = await store.updateProfile({ nickname, avatarUrl });
      await this.renderProfile(user);
      this.setData({
        showProfileEditor: false,
        draftAvatarDisplayUrl: "",
      });
      wx.showToast({ title: "资料已保存", icon: "success" });
    } catch (error) {
      wx.showToast({ title: error.message || "资料保存失败", icon: "none" });
    } finally {
      this.setData({ savingProfile: false });
    }
  },

  async openPoints() {
    if (!await requireUser()) return;
    wx.navigateTo({
      url: "/pages/points-detail/index?userId=" + this.data.user.id,
    });
  },

  async openNotices() {
    if (!await requireUser()) return;
    wx.navigateTo({ url: "/pages/notices/index" });
  },

  async openAttendance() {
    if (!await requireUser()) return;
    wx.navigateTo({ url: "/pages/attendance/index" });
  },

  openProjects() {
    wx.switchTab({ url: "/pages/projects/index" });
  },

  async openCompetitionForm() {
    if (!await requireUser()) return;
    wx.navigateTo({ url: "/pages/competition-form/index" });
  },

  async openTaskForm() {
    if (!await requireUser()) return;
    wx.navigateTo({ url: "/pages/task-form/index" });
  },

  async openMemberAdmin() {
    if (!await requireUser()) return;
    wx.navigateTo({ url: "/pages/admin-members/index" });
  },

  async openPointsAdmin() {
    if (!await requireUser()) return;
    wx.navigateTo({ url: "/pages/points-admin/index" });
  },

  async openGroups() {
    if (!await requireUser()) return;
    wx.navigateTo({ url: "/pages/groups/index" });
  },

  logout() {
    wx.showModal({
      title: "退出登录",
      content: "退出后可使用其他昵称继续测试不同身份。",
      success: (result) => {
        if (!result.confirm) return;
        store.logout();
        wx.reLaunch({ url: "/pages/login/index" });
      },
    });
  },

  async openPets() {
    if (!await requireUser()) return;
    wx.navigateTo({ url: "/pages/pets/index" });
  },

  async openAttendanceRules() {
    if (!await requireUser()) return;
    wx.navigateTo({ url: "/pages/attendance-rules/index" });
  },

  async openAuditLogs() {
    if (!await requireUser()) return;
    wx.navigateTo({ url: "/pages/audit-logs/index" });
  },

  async openAttendanceAnomalies() {
    if (!await requireAdmin()) return;
    wx.navigateTo({ url: "/pages/attendance-anomalies/index" });
  },

  async openSystemHealth() {
    if (!await requireUser()) return;
    wx.navigateTo({ url: "/pages/system-health/index" });
  },

  goLogin() {
    wx.navigateTo({ url: "/pages/login/index" });
  },
});
