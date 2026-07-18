const store = require("../../services/backend");
const { requireUser } = require("../../utils/auth");
const { roleLabel, formatDateTime } = require("../../utils/presenters");

Page({
  data: {
    targetUser: null,
    avatarText: "",
    roleText: "",
    details: [],
  },

  async onLoad(options) {
    const currentUser = await requireUser();
    if (!currentUser) return;
    const userId = options.userId || currentUser.id;
    const targetUser = store.getUser(userId);
    if (!targetUser) {
      wx.showToast({ title: "成员不存在", icon: "none" });
      return;
    }
    const details = store.getPointDetails(userId).map((item) =>
      Object.assign({}, item, {
        timeText: formatDateTime(item.createdAt),
        amountText: `${Number(item.amount || 0) > 0 ? "+" : ""}${Number(item.amount || 0)}`,
        amountTone: Number(item.amount || 0) >= 0 ? "positive" : "negative",
      }),
    );
    this.setData({
      targetUser,
      avatarText: targetUser.nickname.slice(0, 1),
      roleText: roleLabel(targetUser.role),
      details,
    });
    wx.setNavigationBarTitle({ title: "积分明细" });
  },
});
