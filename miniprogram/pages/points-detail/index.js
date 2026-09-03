const store = require("../../services/backend");
const { requireUser } = require("../../utils/auth");
const { roleLabel, formatDateTime } = require("../../utils/presenters");

const PAGE_SIZE = 100;

function presentEntries(entries) {
  return (entries || []).map((item) => Object.assign({}, item, {
    timeText: formatDateTime(item.createdAt),
    amountText: `${Number(item.amount || 0) > 0 ? "+" : ""}${Number(item.amount || 0)}`,
    amountTone: Number(item.amount || 0) >= 0 ? "positive" : "negative",
  }));
}

Page({
  data: {
    targetUser: null,
    avatarText: "",
    roleText: "",
    details: [],
    total: 0,
    hasMore: false,
    loadingMore: false,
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
    let page = { entries: [], total: 0 };
    try {
      page = await store.fetchPointDetailsPage(userId, {
        offset: 0,
        limit: PAGE_SIZE,
      });
    } catch (error) {
      wx.showToast({ title: error.message || "积分明细加载失败", icon: "none" });
    }
    const details = presentEntries(page.entries);
    this.setData({
      targetUser,
      avatarText: targetUser.nickname.slice(0, 1),
      roleText: roleLabel(targetUser.role),
      details,
      total: Number(page.total || details.length),
      hasMore: details.length < Number(page.total || details.length),
    });
    wx.setNavigationBarTitle({ title: "积分明细" });
  },

  async loadMore() {
    if (this.data.loadingMore || !this.data.hasMore || !this.data.targetUser) return;
    this.setData({ loadingMore: true });
    try {
      const page = await store.fetchPointDetailsPage(this.data.targetUser.id, {
        offset: this.data.details.length,
        limit: PAGE_SIZE,
      });
      const details = this.data.details.concat(presentEntries(page.entries));
      this.setData({
        details,
        total: Number(page.total || details.length),
        hasMore: details.length < Number(page.total || details.length),
      });
    } catch (error) {
      wx.showToast({ title: error.message || "积分明细加载失败", icon: "none" });
    } finally {
      this.setData({ loadingMore: false });
    }
  },
});
