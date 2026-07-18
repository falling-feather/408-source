const store = require("../../services/backend");
const { requireUser } = require("../../utils/auth");
const { isAdminRole } = require("../../config/auth");

function applicationText(application) {
  if (!application) return "";
  if (application.status === "pending") return "申请待审核";
  if (application.status === "approved") return "申请已通过";
  return "申请未通过";
}

Page({
  data: {
    user: null,
    isAdmin: false,
    currentGroup: null,
    groups: [],
    applications: [],
    pendingApplicationCount: 0,
  },

  async onShow() {
    const user = await requireUser();
    if (!user) return;
    const currentGroup = store.getUserGroup(user.id);
    const applications = store.listGroupApplications(user.id, isAdminRole(user.role));
    const groups = store.listGroups().map((group) => {
      const application = applications.find(
        (item) => item.groupId === group.id && item.applicantId === user.id,
      );
      return Object.assign({}, group, {
        isCurrent: Boolean(currentGroup && currentGroup.id === group.id),
        applicationStatusText: applicationText(application),
        canApply: !currentGroup && !application,
      });
    });
    this.setData({
      user,
      isAdmin: isAdminRole(user.role),
      currentGroup,
      groups,
      applications,
      pendingApplicationCount: applications.filter(
        (item) => item.status === "pending",
      ).length,
    });
  },

  openGroup(event) {
    wx.navigateTo({
      url: "/pages/group-detail/index?id=" + event.currentTarget.dataset.id,
    });
  },

  createGroup() {
    wx.navigateTo({ url: "/pages/group-form/index" });
  },

  async applyToGroup(event) {
    const groupId = event.currentTarget.dataset.id;
    const group = this.data.groups.find((item) => item.id === groupId);
    if (!group) return;
    wx.showModal({
      title: "申请加入小组",
      content: "确认申请加入“" + group.name + "”吗？管理员审核后生效。",
      success: async (result) => {
        if (!result.confirm) return;
        try {
          await store.applyToGroup(groupId, this.data.user.id);
          wx.showToast({ title: "申请已提交", icon: "success" });
          await this.onShow();
        } catch (error) {
          wx.showToast({ title: error.message, icon: "none" });
        }
      },
    });
  },
});
