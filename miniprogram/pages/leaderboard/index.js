const store = require("../../services/backend");
const { getViewer, requireUser } = require("../../utils/auth");
const { roleLabel } = require("../../utils/presenters");
const { isAdminRole } = require("../../config/auth");

function formatMinutes(minutes) {
  const value = Math.max(0, Number(minutes || 0));
  const hours = Math.floor(value / 60);
  const rest = value % 60;
  return hours ? `${hours}小时${rest}分` : `${rest}分`;
}

Page({
  data: {
    user: null,
    leaderboard: [],
    mode: "points",
    groupMetric: "points",
    groups: [],
    selectedGroupId: "",
    selectedGroupName: "我的小组",
    isAdmin: false,
    scoreLabel: "积分",
    description: "积分来自比赛节点、工作任务与管理员调整",
  },

  async onShow() {
    const user = await getViewer();
    const groups = store.listGroups();
    const ownGroup = user && store.getUserGroup(user.id);
    const isAdmin = Boolean(user && isAdminRole(user.role));
    const selectedGroupId = isAdmin
      ? (this.data.selectedGroupId || (groups[0] && groups[0].id) || "")
      : (ownGroup && ownGroup.id) || "";
    const selectedGroup = groups.find((group) => group.id === selectedGroupId);
    this.setData({
      user,
      groups,
      isAdmin,
      selectedGroupId,
      selectedGroupName: selectedGroup ? selectedGroup.name : "未加入小组",
    });
    await this.renderLeaderboard();
  },

  async renderLeaderboard() {
    const mode = this.data.mode;
    const metric = mode === "group" ? this.data.groupMetric : mode;
    let source = metric === "attendance"
      ? store.getAttendanceLeaderboard()
      : store.getLeaderboard();
    if (mode === "group") {
      const selected = this.data.groups.find(
        (group) => group.id === this.data.selectedGroupId,
      );
      const memberIds = selected ? selected.memberIds || [] : [];
      source = source.filter((item) => memberIds.includes(item.id));
    }
    const leaderboard = source.map((item, index) => Object.assign({}, item, {
      rank: index + 1,
      avatarText: item.nickname.slice(0, 1),
      avatarDisplayUrl: "",
      roleText: roleLabel(item.role),
      current: this.data.user && item.id === this.data.user.id,
      scoreText: metric === "attendance"
        ? formatMinutes(item.attendanceMinutes)
        : String(item.points || 0),
    }));
    this.setData({
      leaderboard,
      scoreLabel: metric === "attendance" ? "累计时长" : "积分",
      description: mode === "group"
        ? `${this.data.selectedGroupName}内的${metric === "attendance" ? "打卡时长" : "综合积分"}排名`
        : metric === "attendance"
          ? "按累计有效打卡时长排序，精确到分钟"
          : "积分来自比赛节点、工作任务与管理员调整",
    });
    const avatarUrls = await store.resolveAvatarUrls(source);
    if (this.data.mode !== mode ||
        (mode === "group" && this.data.groupMetric !== metric)) return;
    this.setData({
      leaderboard: leaderboard.map((item) => Object.assign({}, item, {
        avatarDisplayUrl: avatarUrls[item.id] || "",
      })),
    });
  },

  async selectMode(event) {
    if (!this.data.user) {
      await requireUser();
      return;
    }
    this.setData({ mode: event.currentTarget.dataset.mode });
    await this.renderLeaderboard();
  },

  async selectGroupMetric(event) {
    this.setData({ groupMetric: event.currentTarget.dataset.metric });
    await this.renderLeaderboard();
  },

  async onGroupChange(event) {
    const index = Number(event.detail.value || 0);
    const group = this.data.groups[index];
    if (!group) return;
    this.setData({
      selectedGroupId: group.id,
      selectedGroupName: group.name,
    });
    await this.renderLeaderboard();
  },

  async openDetails(event) {
    if (!await requireUser()) return;
    if (this.data.mode !== "points" &&
        !(this.data.mode === "group" && this.data.groupMetric === "points")) {
      wx.showToast({ title: "打卡榜暂无积分明细", icon: "none" });
      return;
    }
    wx.navigateTo({
      url: "/pages/points-detail/index?userId=" + event.currentTarget.dataset.id,
    });
  },
});
