const store = require("../../services/backend");
const { requireUser } = require("../../utils/auth");
const { roleLabel } = require("../../utils/presenters");

Page({
  data: {
    user: null,
    leaderboard: [],
  },

  async onShow() {
    const user = await requireUser();
    if (!user) return;
    const leaderboard = store.getLeaderboard().map((item) =>
      Object.assign({}, item, {
        avatarText: item.nickname.slice(0, 1),
        roleText: roleLabel(item.role),
        current: item.id === user.id,
      }),
    );
    this.setData({ user, leaderboard });
  },

  openDetails(event) {
    wx.navigateTo({
      url: "/pages/points-detail/index?userId=" + event.currentTarget.dataset.id,
    });
  },
});
