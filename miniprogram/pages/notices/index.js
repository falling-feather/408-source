const store = require("../../services/backend");
const { getViewer, requireUser } = require("../../utils/auth");
const { isAdminRole } = require("../../config/auth");
const { formatDateTime } = require("../../utils/presenters");
const { updateNoticeBadge } = require("../../utils/notice-badge");
const { noticeTemplateId } = require("../../config/messages");

function presentNotice(notice) {
  const priorities = {
    normal: { label: "通知", tone: "primary" },
    important: { label: "重要", tone: "warning" },
    urgent: { label: "紧急", tone: "danger" },
  };
  const statusLabels = { draft: "草稿", published: "已发布", revoked: "已撤回" };
  const priority = priorities[notice.priority] || priorities.normal;
  return Object.assign({}, notice, {
    priorityLabel: priority.label,
    priorityTone: priority.tone,
    statusLabel: statusLabels[notice.status] || notice.status,
    publishText: formatDateTime(notice.publishAt || notice.createdAt),
    unread: notice.status === "published" && !notice.readAt,
  });
}

Page({
  data: {
    user: null,
    notices: [],
    filteredNotices: [],
    unreadOnly: false,
    unreadCount: 0,
    canPublish: false,
    canSubscribe: Boolean(noticeTemplateId),
    selectedNotice: null,
  },

  onLoad(options) {
    this.pendingNoticeId = String(options && options.noticeId || "");
  },

  async onShow() {
    // 先呈现内存/磁盘缓存，再后台核对云端未读状态，避免每次进入都白屏等待。
    this.refreshFromCache(store.getCurrentUser());
    const user = await getViewer({ force: true });
    this.refreshFromCache(user);
    if (this.pendingNoticeId) {
      const noticeId = this.pendingNoticeId;
      this.pendingNoticeId = "";
      this.openNotice({ currentTarget: { dataset: { id: noticeId } } });
    }
  },

  refreshFromCache(user, selectedNoticeId) {
    const notices = store.listNotices().map(presentNotice);
    const unreadCount = store.getUnreadNoticeCount ? store.getUnreadNoticeCount() : 0;
    const targetNoticeId = selectedNoticeId ||
      (this.data.selectedNotice && this.data.selectedNotice.id) || "";
    const selectedNotice = targetNoticeId
      ? notices.find((notice) => notice.id === targetNoticeId) || null
      : null;
    this.setData({
      user,
      notices,
      filteredNotices: this.data.unreadOnly
        ? notices.filter((notice) => notice.unread)
        : notices,
      unreadCount,
      canPublish: Boolean(user && (isAdminRole(user.role) || user.isGroupLeader)),
      selectedNotice,
    });
    updateNoticeBadge(unreadCount);
  },

  async subscribeNoticeMessages() {
    if (!await requireUser()) return;
    if (!noticeTemplateId) {
      wx.showToast({ title: "通知提醒模板尚未配置", icon: "none" });
      return;
    }
    wx.requestSubscribeMessage({
      tmplIds: [noticeTemplateId],
      success(result) {
        if (result[noticeTemplateId] === "accept") {
          wx.showToast({ title: "已开启下次微信提醒", icon: "success" });
          return;
        }
        wx.showToast({ title: "未开启提醒，站内通知仍可查看", icon: "none" });
      },
      fail(error) {
        const message = String(error && error.errMsg || "");
        wx.showToast({
          title: message.includes("main switch")
            ? "请在小程序设置中开启订阅消息"
            : "提醒授权失败，请稍后重试",
          icon: "none",
        });
      },
    });
  },

  showAll() {
    this.setData({ unreadOnly: false }, () => this.applyFilter());
  },

  showUnread() {
    this.setData({ unreadOnly: true }, () => this.applyFilter());
  },

  applyFilter() {
    this.setData({
      filteredNotices: this.data.unreadOnly
        ? this.data.notices.filter((notice) => notice.unread)
        : this.data.notices,
    });
  },

  async openNotice(event) {
    const notice = this.data.notices.find(
      (item) => item.id === event.currentTarget.dataset.id,
    );
    if (!notice) return;
    this.setData({ selectedNotice: notice });
    if (notice.unread) {
      try {
        await store.markNoticeRead(notice.id);
        this.refreshFromCache(this.data.user, notice.id);
      } catch (error) {
        wx.showToast({ title: error.message, icon: "none" });
      }
    }
  },

  closeDetail() {
    this.setData({ selectedNotice: null });
  },

  noop() {},

  async openForm(event) {
    if (!await requireUser()) return;
    const id = event && event.currentTarget.dataset.id;
    wx.navigateTo({ url: "/pages/notice-form/index" + (id ? `?id=${id}` : "") });
  },

  async revokeSelected() {
    const notice = this.data.selectedNotice;
    if (!notice || !notice.manageable) return;
    wx.showModal({
      title: "撤回通知",
      content: "撤回后成员将不再看到这条通知，但发布和阅读记录会保留。确认继续吗？",
      confirmColor: "#d92d20",
      success: async (result) => {
        if (!result.confirm) return;
        try {
          await store.revokeNotice(notice.id);
          this.closeDetail();
          this.refreshFromCache(this.data.user);
          wx.showToast({ title: "通知已撤回", icon: "success" });
        } catch (error) {
          wx.showToast({ title: error.message, icon: "none" });
        }
      },
    });
  },
});
