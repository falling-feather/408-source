const store = require("../../services/backend");
const { requireUser } = require("../../utils/auth");
const { roleLabel } = require("../../utils/presenters");
const { ROLES, isAdminRole } = require("../../config/auth");

Page({
  data: {
    user: null,
    avatarText: "",
    roleText: "",
    isAdmin: false,
    isSuperAdmin: false,
    projectCount: 0,
    completedProjectCount: 0,
    authStatusText: "",
    authStatusTone: "muted",
  },

  async onShow() {
    const user = await requireUser();
    if (!user) return;
    const projects = store.listProjectsForUser(user.id);
    this.setData({
      user,
      avatarText: user.nickname.slice(0, 1),
      roleText: roleLabel(user.role),
      isAdmin: isAdminRole(user.role),
      isSuperAdmin: user.role === ROLES.SUPER_ADMIN,
      projectCount: projects.length,
      completedProjectCount: projects.filter((project) => project.status === "completed").length,
      authStatusText:
        user.authSource === "wechat_cloud"
          ? "微信OpenID已绑定"
          : "本地验收身份",
      authStatusTone:
        user.authSource === "wechat_cloud" ? "success" : "warning",
    });
  },

  openPoints() {
    wx.navigateTo({
      url: "/pages/points-detail/index?userId=" + this.data.user.id,
    });
  },

  openProjects() {
    wx.switchTab({ url: "/pages/projects/index" });
  },

  openCompetitionForm() {
    wx.navigateTo({ url: "/pages/competition-form/index" });
  },

  openTaskForm() {
    wx.navigateTo({ url: "/pages/task-form/index" });
  },

  openMemberAdmin() {
    wx.navigateTo({ url: "/pages/admin-members/index" });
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
});
