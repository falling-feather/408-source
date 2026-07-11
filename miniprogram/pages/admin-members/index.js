const store = require("../../services/backend");
const { requireUser } = require("../../utils/auth");
const { roleLabel } = require("../../utils/presenters");
const { ROLES } = require("../../config/auth");

Page({
  data: {
    user: null,
    members: [],
  },

  async onShow() {
    const user = await requireUser();
    if (!user) return;
    if (user.role !== ROLES.SUPER_ADMIN) {
      wx.showToast({ title: "仅最高管理员可访问", icon: "none" });
      wx.navigateBack();
      return;
    }
    const members = store.listUsers().map((member) =>
      Object.assign({}, member, {
        avatarText: member.nickname.slice(0, 1),
        roleText: roleLabel(member.role),
        canEdit: member.role !== ROLES.SUPER_ADMIN,
        actionText: member.role === ROLES.ADMIN ? "移除管理员" : "设为管理员",
        nextRole: member.role === ROLES.ADMIN ? ROLES.MEMBER : ROLES.ADMIN,
      }),
    );
    this.setData({ user, members });
  },

  changeRole(event) {
    const targetId = event.currentTarget.dataset.id;
    const nextRole = event.currentTarget.dataset.role;
    const target = this.data.members.find((member) => member.id === targetId);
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
});
