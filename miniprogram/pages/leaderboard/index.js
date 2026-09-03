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

function chinaDateKey() {
  const shifted = new Date(Date.now() + 8 * 60 * 60 * 1000);
  return shifted.toISOString().slice(0, 10);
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
    attendancePeriod: "week",
    reportRangeText: "本周",
    attendanceAnchorDate: chinaDateKey(),
    exporting: false,
    loading: false,
    error: "",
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
    const revision = Number(this.renderRevision || 0) + 1;
    this.renderRevision = revision;
    this.setData({ loading: true, error: "" });
    const mode = this.data.mode;
    const metric = mode === "group" ? this.data.groupMetric : mode;
    try {
      let source;
      let reportRangeText = this.data.reportRangeText;
      if (metric === "attendance" && store.getAttendanceReport) {
        const report = await store.getAttendanceReport({
          period: this.data.attendancePeriod,
          anchorDate: this.data.attendanceAnchorDate,
          groupId: mode === "group" ? this.data.selectedGroupId : "",
        });
        source = report.rows.map((row) => Object.assign({}, row.user, {
          attendanceMinutes: row.totalMinutes,
          activeDays: row.activeDays,
        }));
        reportRangeText = this.data.attendancePeriod === "total"
          ? `累计至 ${report.endDate}`
          : `${report.startDate} 至 ${report.endDate}`;
      } else {
        source = metric === "attendance"
          ? store.getAttendanceLeaderboard()
          : store.getLeaderboard();
      }
      if (mode === "group" && metric !== "attendance") {
        const selected = this.data.groups.find(
          (group) => group.id === this.data.selectedGroupId,
        );
        const memberIds = selected ? selected.memberIds || [] : [];
        source = source.filter((item) => memberIds.includes(item.id));
      }
      if (revision !== this.renderRevision) return;
      const leaderboard = source.map((item, index) => Object.assign({}, item, {
        rank: index + 1,
        avatarText: item.nickname.slice(0, 1),
        avatarDisplayUrl: store.getCachedAvatarUrl
          ? store.getCachedAvatarUrl(item.avatarUrl, item.updatedAt)
          : "",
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
          ? `${this.data.selectedGroupName}内的${metric === "attendance" ? `${reportRangeText}打卡时长` : "综合积分"}排名`
          : metric === "attendance"
            ? `按${reportRangeText}有效打卡时长排序，精确到分钟`
            : "积分来自比赛节点、工作任务与管理员调整",
        reportRangeText,
      });
      const avatarUrls = await store.resolveAvatarUrls(source);
      if (revision !== this.renderRevision) return;
      this.setData({
        leaderboard: leaderboard.map((item) => Object.assign({}, item, {
          avatarDisplayUrl: avatarUrls[item.id] || item.avatarDisplayUrl || "",
        })),
      });
    } catch (error) {
      if (revision !== this.renderRevision) return;
      const message = error && error.message || "排行榜加载失败";
      this.setData({ error: message });
      wx.showToast({ title: message, icon: "none" });
    } finally {
      if (revision === this.renderRevision) this.setData({ loading: false });
    }
  },

  async onAvatarError(event) {
    const userId = event.currentTarget.dataset.id;
    const user = store.getUser(userId);
    if (!user || !user.avatarUrl || !store.refreshAvatarUrl) return;
    const avatarDisplayUrl = await store.refreshAvatarUrl(user.avatarUrl, user.updatedAt);
    if (!avatarDisplayUrl) return;
    this.setData({
      leaderboard: this.data.leaderboard.map((item) =>
        item.id === userId ? Object.assign({}, item, { avatarDisplayUrl }) : item,
      ),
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

  async selectAttendancePeriod(event) {
    this.setData({ attendancePeriod: event.currentTarget.dataset.period });
    await this.renderLeaderboard();
  },

  async onAttendanceAnchorChange(event) {
    this.setData({ attendanceAnchorDate: event.detail.value });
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
      if (!this.data.isAdmin && event.currentTarget.dataset.id !== this.data.user.id) {
        wx.showToast({ title: "仅管理员可查看其他成员的打卡明细", icon: "none" });
        return;
      }
      wx.navigateTo({
        url: "/pages/attendance/index?userId=" + event.currentTarget.dataset.id,
      });
      return;
    }
    wx.navigateTo({
      url: "/pages/points-detail/index?userId=" + event.currentTarget.dataset.id,
    });
  },

  async exportAttendance() {
    if (this.data.exporting || !this.data.isAdmin || !store.exportAttendanceExcel) return;
    this.setData({ exporting: true });
    wx.showLoading({ title: "生成Excel中" });
    try {
      const result = await store.exportAttendanceExcel({
        period: this.data.attendancePeriod,
        anchorDate: this.data.attendanceAnchorDate,
        groupId: this.data.mode === "group" ? this.data.selectedGroupId : "",
      });
      const filePath = await new Promise((resolve, reject) => {
        wx.downloadFile({
          url: result.url,
          success(response) {
            if (response.statusCode === 200 && response.tempFilePath) resolve(response.tempFilePath);
            else reject(new Error("Excel下载失败"));
          },
          fail: () => reject(new Error("Excel下载失败")),
        });
      });
      wx.hideLoading();
      wx.openDocument({
        filePath,
        fileType: "xlsx",
        showMenu: true,
        fail: () => wx.showToast({ title: "文件已生成，请稍后重试打开", icon: "none" }),
      });
    } catch (error) {
      wx.hideLoading();
      wx.showToast({ title: error.message, icon: "none" });
    } finally {
      this.setData({ exporting: false });
    }
  },
});
