const store = require("../../services/backend");
const { requireUser } = require("../../utils/auth");
const { isAdminRole } = require("../../config/auth");

function selectableUsers(users, selectedUserIds) {
  const selected = new Set(selectedUserIds || []);
  return (users || [])
    .filter((item) => !item.status || item.status === "active")
    .map((item) => Object.assign({}, item, { selected: selected.has(item.id) }));
}

Page({
  data: {
    noticeId: "",
    title: "",
    content: "",
    priorities: [
      { value: "normal", label: "普通" },
      { value: "important", label: "重要" },
      { value: "urgent", label: "紧急" },
    ],
    priorityIndex: 0,
    scopes: [],
    scopeIndex: 0,
    groups: [],
    groupIndex: 0,
    activeUsers: [],
    selectedUserIds: [],
    expireDate: "",
    isPublished: false,
    saving: false,
  },

  async onLoad(options) {
    const user = await requireUser();
    if (!user || (!isAdminRole(user.role) && !user.isGroupLeader)) {
      wx.showToast({ title: "仅管理员或小组长可发布通知", icon: "none" });
      wx.navigateBack();
      return;
    }
    const allGroups = store.listGroups();
    const groups = isAdminRole(user.role)
      ? allGroups
      : allGroups.filter((group) => group.leaderId === user.id);
    const scopes = isAdminRole(user.role)
      ? [
        { value: "global", label: "全体成员" },
        { value: "group", label: "指定小组" },
        { value: "users", label: "指定成员" },
      ]
      : [{ value: "group", label: "我的小组" }];
    const notice = options.id ? store.getNotice(options.id) : null;
    const selectedUserIds = notice && Array.isArray(notice.targetUserIds)
      ? notice.targetUserIds.slice()
      : [];
    const scopeIndex = notice
      ? Math.max(0, scopes.findIndex((scope) => scope.value === notice.scope))
      : 0;
    const groupIndex = notice
      ? Math.max(0, groups.findIndex((group) => group.id === notice.groupId))
      : 0;
    this.setData({
      noticeId: notice ? notice.id : "",
      title: notice ? notice.title : "",
      content: notice ? notice.content : "",
      priorities: this.data.priorities,
      priorityIndex: notice
        ? Math.max(0, this.data.priorities.findIndex((item) => item.value === notice.priority))
        : 0,
      scopes,
      scopeIndex,
      groups,
      groupIndex,
      activeUsers: selectableUsers(store.listUsers(), selectedUserIds),
      selectedUserIds,
      expireDate: notice && notice.expireAt ? notice.expireAt.slice(0, 10) : "",
      isPublished: Boolean(notice && notice.status === "published"),
    });
    wx.setNavigationBarTitle({ title: notice ? "编辑通知" : "发布通知" });
  },

  onInput(event) { this.setData({ [event.currentTarget.dataset.field]: event.detail.value }); },
  onPriorityChange(event) { this.setData({ priorityIndex: Number(event.detail.value) }); },
  onScopeChange(event) { this.setData({ scopeIndex: Number(event.detail.value) }); },
  onGroupChange(event) { this.setData({ groupIndex: Number(event.detail.value) }); },
  onTargetUsersChange(event) {
    const selectedUserIds = Array.isArray(event.detail.value)
      ? event.detail.value.map(String)
      : [];
    this.setData({
      selectedUserIds,
      activeUsers: selectableUsers(this.data.activeUsers, selectedUserIds),
    });
  },
  onExpireDateChange(event) { this.setData({ expireDate: event.detail.value }); },
  clearExpireDate() { this.setData({ expireDate: "" }); },

  saveDraft() { this.save(false); },
  publish() { this.save(true); },

  async save(publish) {
    if (this.data.saving) return;
    const user = await requireUser();
    if (!user) return;
    const scope = this.data.scopes[this.data.scopeIndex];
    const group = this.data.groups[this.data.groupIndex];
    if (scope && scope.value === "group" && !group) {
      wx.showToast({ title: "请先创建或选择小组", icon: "none" });
      return;
    }
    if (scope && scope.value === "users" && !this.data.selectedUserIds.length) {
      wx.showToast({ title: "请至少选择一名接收成员", icon: "none" });
      return;
    }
    this.setData({ saving: true });
    try {
      await store.saveNotice({
        id: this.data.noticeId,
        title: this.data.title,
        content: this.data.content,
        scope: scope ? scope.value : "global",
        groupId: scope && scope.value === "group" ? group.id : "",
        targetUserIds: scope && scope.value === "users"
          ? this.data.selectedUserIds.slice()
          : [],
        priority: this.data.priorities[this.data.priorityIndex].value,
        expireAt: this.data.expireDate ? `${this.data.expireDate}T23:59:59+08:00` : "",
        publish,
        attachments: [],
      });
      wx.showToast({ title: publish ? "通知已发布" : "草稿已保存", icon: "success" });
      setTimeout(() => wx.navigateBack(), 400);
    } catch (error) {
      wx.showToast({ title: error.message, icon: "none" });
    } finally {
      this.setData({ saving: false });
    }
  },
});
