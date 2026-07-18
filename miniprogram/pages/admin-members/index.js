const store = require("../../services/backend");
const { requireUser } = require("../../utils/auth");
const { roleLabel } = require("../../utils/presenters");
const { ROLES, isAdminRole } = require("../../config/auth");

Page({
  data: {
    user: null,
    members: [],
    groups: [],
    isSuperAdmin: false,
  },

  async onShow() {
    const user = await requireUser();
    if (!user) return;
    if (!isAdminRole(user.role)) {
      wx.showToast({ title: "仅管理员可访问", icon: "none" });
      wx.navigateBack();
      return;
    }
    const isSuperAdmin = user.role === ROLES.SUPER_ADMIN;
    const members = store.listUsers().map((member) =>
      Object.assign({}, member, {
        avatarText: member.nickname.slice(0, 1),
        roleText: roleLabel(member.role),
        canEditRole: isSuperAdmin && member.role !== ROLES.SUPER_ADMIN,
        actionText: member.role === ROLES.ADMIN ? "移除管理员" : "设为管理员",
        nextRole: member.role === ROLES.ADMIN ? ROLES.MEMBER : ROLES.ADMIN,
      }),
    );
    this.setData({
      user,
      members,
      groups: store.listGroups(),
      isSuperAdmin,
    });
  },

  changeRole(event) {
    const targetId = event.currentTarget.dataset.id;
    const nextRole = event.currentTarget.dataset.role;
    const target = this.data.members.find((member) => member.id === targetId);
    if (!target) return;
    wx.showModal({
      title: "调整成员身份",
      content:
        "确认将“" + target.nickname + "”" +
        (nextRole === ROLES.ADMIN ? "设为管理员？" : "调整为一般成员？"),
      success: async (result) => {
        if (!result.confirm) return;
        try {
          await store.setUserRole(targetId, nextRole, this.data.user.id);
          wx.showToast({ title: "身份已更新", icon: "success" });
          await this.onShow();
        } catch (error) {
          wx.showToast({ title: error.message, icon: "none" });
        }
      },
    });
  },

  assignGroup(event) {
    const target = this.data.members.find(
      (member) => member.id === event.currentTarget.dataset.id,
    );
    if (!target) return;
    const groups = this.data.groups;
    if (!groups.length) {
      wx.showToast({ title: "请先创建小组", icon: "none" });
      return;
    }
    const labels = ["移出所有小组"].concat(groups.map((group) => group.name));
    wx.showActionSheet({
      itemList: labels,
      success: async (result) => {
        const group = result.tapIndex === 0 ? null : groups[result.tapIndex - 1];
        try {
          await store.assignGroupMember(
            group ? group.id : "",
            target.id,
            this.data.user.id,
          );
          wx.showToast({ title: "小组已调整", icon: "success" });
          await this.onShow();
        } catch (error) {
          wx.showToast({ title: error.message, icon: "none" });
        }
      },
    });
  },

  openGroups() {
    wx.navigateTo({ url: "/pages/groups/index" });
  },
});
