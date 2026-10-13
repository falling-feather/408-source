const store = require("../../services/backend");
const { getViewer, requireUser } = require("../../utils/auth");
const {
  roleLabel,
  competitionStatus,
  stageStatusLabel,
  stageStatusTone,
} = require("../../utils/presenters");
const { isAdminRole } = require("../../config/auth");
const { getCurrentLocation } = require("../../utils/location");
const { updateNoticeBadge } = require("../../utils/notice-badge");

function presentProject(context) {
  const project = context.project;
  const competition = context.competition;
  const activeDefinition = competition && project.activeStageId
    ? competition.stages.find((stage) => stage.id === project.activeStageId)
    : null;
  const activeState = project.activeStageId
    ? project.stageStates.find((stage) => stage.stageId === project.activeStageId)
    : null;
  return Object.assign({}, project, {
    competitionTitle: competition ? competition.title : "未知比赛",
    activeStageName: activeDefinition ? activeDefinition.name : "全部节点已完成",
    activeStatusLabel: activeState
      ? stageStatusLabel(activeState.status)
      : "已完成",
    activeStatusTone: activeState
      ? stageStatusTone(activeState.status)
      : "success",
    modeLabel: project.mode === "team"
      ? "组队参与 · " + project.memberIds.length + "人"
      : "个人参与",
  });
}

function formatMinutes(minutes) {
  const value = Math.max(0, Number(minutes || 0));
  const hours = Math.floor(value / 60);
  const rest = value % 60;
  return hours ? `${hours}小时${rest}分` : `${rest}分`;
}

function presentTask(task) {
  const statuses = {
    completed: { text: "已完成", tone: "success" },
    pending_review: { text: "待审核", tone: "warning" },
    rejected: { text: "需修改", tone: "danger" },
    pending: { text: "待完成", tone: "primary" },
  };
  const lifecycleStatuses = {
    closed: { text: "已关闭", tone: "muted" },
    withdrawn: { text: "已撤销", tone: "danger" },
  };
  const rules = {
    read: "阅读确认",
    submission: "提交材料",
    review: "审核完成",
    auto: "自动完成",
  };
  const status = lifecycleStatuses[task.status] ||
    statuses[task.completionStatus] || statuses.pending;
  return Object.assign({}, task, {
    stateText: status.text,
    stateTone: status.tone,
    scopeText: task.scope === "group" ? "小组任务" : "全局任务",
    ruleText: rules[task.completionRule] || rules.read,
  });
}

Page({
  data: {
    user: null,
    avatarText: "",
    avatarDisplayUrl: "",
    roleText: "",
    isAdmin: false,
    tasks: [],
    competitions: [],
    projects: [],
    teamInvitations: [],
    notices: [],
    unreadNoticeCount: 0,
    attendance: null,
    petWallet: null,
    attendanceButtonText: "上班打卡",
    attendanceButtonDisabled: false,
    attendanceBusy: false,
    attendanceSummaryText: "登录后可按位置和时段完成打卡",
  },

  async onShow() {
    const user = await getViewer();
    const canViewParticipation = Boolean(
      user && (!user.status || user.status === "active"),
    );
    const cachedAvatarUrl = user && store.getCachedAvatarUrl
      ? store.getCachedAvatarUrl(user.avatarUrl, user.updatedAt)
      : "";
    const tasks = store.listTasks(user ? user.id : "").map(presentTask);
    const participantCounts = store.getCompetitionParticipantCounts();
    const competitions = store.listCompetitions().slice(0, 3).map((competition) => {
      const status = competitionStatus(competition);
      return Object.assign({}, competition, {
        statusLabel: status.label,
        statusTone: status.tone,
        participantCount: participantCounts[competition.id] || 0,
        participantSummary: canViewParticipation
          ? `${participantCounts[competition.id] || 0}人参与`
          : "参与情况登录后可见",
      });
    });
    const projects = store
      .listProjectContexts(user ? user.id : "", false)
      .slice(0, 3)
      .map(presentProject);
    const teamInvitations = user
      ? store.listTeamInvitations("", user.id)
        .filter((invitation) =>
          invitation.kind === "direct" &&
          invitation.invitedUserId === user.id &&
          invitation.status === "pending" &&
          new Date(invitation.expiresAt).getTime() > Date.now(),
        )
        .map((invitation) => {
          const inviter = store.getUser(invitation.inviterId);
          const competition = store.getCompetition(invitation.competitionId);
          return Object.assign({}, invitation, {
            inviterName: inviter ? inviter.nickname : "项目组长",
            competitionTitle: competition ? competition.title : "比赛项目",
          });
        })
      : [];

    const attendance = user ? store.getAttendanceStatus() : null;
    const notices = user && store.listNotices
      ? store.listNotices()
        .filter((notice) => notice.status === "published")
        .slice(0, 3)
      : [];
    const unreadNoticeCount = user && store.getUnreadNoticeCount
      ? store.getUnreadNoticeCount()
      : 0;
    this.setData({
      user,
      avatarText: user ? user.nickname.slice(0, 1) : "访",
      avatarDisplayUrl: cachedAvatarUrl || (
        this.data.user && user && this.data.user.id === user.id
          ? this.data.avatarDisplayUrl
          : ""
      ),
      roleText: user ? roleLabel(user.role) : "访客浏览模式",
      isAdmin: Boolean(user && isAdminRole(user.role)),
      tasks,
      competitions,
      projects,
      teamInvitations,
      notices,
      unreadNoticeCount,
      attendance,
      petWallet: user && store.getPetWallet ? store.getPetWallet() : null,
      attendanceButtonText: attendance && attendance.active
        ? "下班"
        : attendance && attendance.canClockIn === false
          ? "当前不可打卡"
          : "上班打卡",
      attendanceButtonDisabled: Boolean(
        this.data.attendanceBusy ||
        (attendance && !attendance.active && attendance.canClockIn === false),
      ),
      attendanceSummaryText: attendance
        ? attendance.active
          ? attendance.inGracePeriod
            ? `已进入签退弹性期，请在弹性时间结束前下班，否则本次记录将被清除`
            : `正在打卡：${attendance.activeRuleNames.join("、")} · 今日第 ${Math.max(1, attendance.todaySessionCount)} 次`
          : attendance.autoEnded
            ? `本时段已于规则结束时间自动停止，今日累计 ${formatMinutes(attendance.todayMinutes)}`
            : `今日累计 ${formatMinutes(attendance.todayMinutes)} · 已打卡 ${attendance.todaySessionCount || 0} 次`
        : "登录后可按位置和时段完成打卡",
    });
    updateNoticeBadge(unreadNoticeCount);
    if (user && user.avatarUrl) {
      const avatarDisplayUrl = await store.resolveAvatarUrl(user.avatarUrl, user.updatedAt);
      if (this.data.user && this.data.user.id === user.id) {
        this.setData({ avatarDisplayUrl });
      }
    }
  },

  async onAvatarError() {
    const user = this.data.user;
    if (!user || !user.avatarUrl || !store.refreshAvatarUrl) return;
    const avatarDisplayUrl = await store.refreshAvatarUrl(user.avatarUrl, user.updatedAt);
    if (this.data.user && this.data.user.id === user.id && avatarDisplayUrl) {
      this.setData({ avatarDisplayUrl });
    }
  },

  openTask(event) {
    wx.navigateTo({
      url: "/pages/task-detail/index?id=" + event.currentTarget.dataset.id,
    });
  },

  async openTaskForm() {
    if (!await requireUser()) return;
    wx.navigateTo({ url: "/pages/task-form/index" });
  },

  openCompetition(event) {
    wx.navigateTo({
      url: "/pages/competition-detail/index?id=" + event.currentTarget.dataset.id,
    });
  },

  async openProject(event) {
    if (!await requireUser()) return;
    wx.navigateTo({
      url: "/pages/project-detail/index?id=" + event.currentTarget.dataset.id,
    });
  },

  openCompetitions() {
    wx.switchTab({ url: "/pages/competitions/index" });
  },

  openProjects() {
    wx.switchTab({ url: "/pages/projects/index" });
  },

  async handleAttendance() {
    if (this.data.attendanceBusy) return;
    this.setData({ attendanceBusy: true, attendanceButtonDisabled: true });
    const user = await requireUser();
    if (!user) {
      this.setData({ attendanceBusy: false, attendanceButtonDisabled: false });
      return;
    }
    try {
      if (this.data.attendance && this.data.attendance.active) {
        const result = await store.clockOut();
        wx.showToast({
          title: `已下班，今日 ${formatMinutes(result.todayMinutes)}`,
          icon: "none",
        });
      } else {
        if (this.data.attendance && this.data.attendance.canClockIn === false) {
          wx.showToast({ title: "当前不在任何可打卡时段内", icon: "none" });
          return;
        }
        const needsLocation = Boolean(
          this.data.attendance && this.data.attendance.checkInLocationRequired,
        );
        wx.showLoading({ title: needsLocation ? "定位中" : "打卡中" });
        const location = needsLocation ? await getCurrentLocation() : {};
        await store.clockIn({
          latitude: location.latitude,
          longitude: location.longitude,
          accuracy: location.accuracy,
        });
        wx.showToast({ title: "上班打卡成功", icon: "success" });
      }
      await this.onShow();
    } catch (error) {
      const message = String(error && error.errMsg || error && error.message || "打卡失败");
      wx.showToast({
        title: /auth deny|authorize|permission|位置权限/i.test(message)
          ? "请授权当前位置后再打卡"
          : message,
        icon: "none",
      });
    } finally {
      wx.hideLoading();
      const attendance = this.data.attendance;
      this.setData({
        attendanceBusy: false,
        attendanceButtonDisabled: Boolean(
          attendance && !attendance.active && attendance.canClockIn === false,
        ),
      });
    }
  },

  openLogin() {
    wx.navigateTo({ url: "/pages/login/index" });
  },

  async openPets() {
    if (!await requireUser()) return;
    wx.navigateTo({ url: "/pages/pets/index" });
  },

  async openNotices() {
    if (!await requireUser()) return;
    wx.navigateTo({ url: "/pages/notices/index" });
  },
});
