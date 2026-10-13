const store = require("../../services/backend");
const { requireUser, requireAdmin } = require("../../utils/auth");
const {
  stageStatusLabel,
  stageStatusTone,
  formatDateTime,
} = require("../../utils/presenters");
const { isAdminRole, ROLES } = require("../../config/auth");

Page({
  data: {
    projectId: "",
    project: null,
    competition: null,
    members: [],
    stages: [],
    user: null,
    isAdmin: false,
    isSuperAdmin: false,
    forceStageOptions: [],
    forceStageIndex: 0,
    forcingStage: false,
    eligibleMembers: [],
    eligibleMemberIndex: 0,
    updatingMembers: false,
    earnedPoints: 0,
    progressText: "",
    ready: false,
    dissolutionImpact: null,
    dissolvingTeam: false,
  },

  onLoad(options) {
    this.setData({ projectId: options.id || "" });
  },

  async onShow() {
    const user = await requireUser();
    if (!user) return;
    const context = store.getProjectContext(this.data.projectId);
    if (!context) {
      wx.showToast({ title: "项目不存在", icon: "none" });
      return;
    }
    const project = context.project;
    const isAdmin = isAdminRole(user.role);
    if (!isAdmin && !project.memberIds.includes(user.id)) {
      wx.showToast({ title: "无权查看该项目", icon: "none" });
      wx.navigateBack();
      return;
    }
    const competition = context.competition;
    const members = context.members
      .map((member) => Object.assign({}, member, {
        avatarText: member.nickname.slice(0, 1),
        avatarDisplayUrl: store.getCachedAvatarUrl
          ? store.getCachedAvatarUrl(member.avatarUrl, member.updatedAt)
          : "",
      }));
    const stages = competition.stages.map((stage, index) => {
      const stageState = project.stageStates.find(
        (item) => item.stageId === stage.id,
      );
      return Object.assign({}, stage, stageState, {
        order: index + 1,
        showLine: index < competition.stages.length - 1,
        statusLabel: stageStatusLabel(stageState.status),
        statusTone: stageStatusTone(stageState.status),
        submittedText: stageState.material
          ? formatDateTime(stageState.material.submittedAt)
          : "",
      });
    });
    const completedCount = stages.filter((stage) => stage.status === "approved").length;
    const earnedPoints = stages
      .filter((stage) => stage.status === "approved")
      .reduce((sum, stage) => sum + Number(stage.weight), 0);
    const eligibleMembers = isAdmin
      ? store.listUsers().filter((member) =>
          (!member.status || member.status === "active") &&
          !project.memberIds.includes(member.id) &&
          !store.getUserProjectForCompetition(competition.id, member.id),
        )
      : [];
    this.setData({
      project,
      competition,
      members,
      stages,
      user,
      isAdmin,
      isSuperAdmin: user.role === ROLES.SUPER_ADMIN,
      forceStageOptions: competition.stages
        .map((stage) => ({ id: stage.id, name: `跳转到：${stage.name}` }))
        .concat([{ id: "__completed__", name: "直接设为：全部节点完成" }]),
      forceStageIndex: Math.max(
        0,
        competition.stages.findIndex((stage) => stage.id === project.activeStageId),
      ),
      eligibleMembers,
      eligibleMemberIndex: Math.min(
        this.data.eligibleMemberIndex,
        Math.max(0, eligibleMembers.length - 1),
      ),
      earnedPoints,
      progressText: completedCount + "/" + stages.length + " 节点完成",
      ready: true,
    });
    const avatarUrls = await store.resolveAvatarUrls(context.members);
    if (!this.data.project || this.data.project.id !== project.id) return;
    this.setData({
      members: members.map((member) => Object.assign({}, member, {
        avatarDisplayUrl: avatarUrls[member.id] || member.avatarDisplayUrl || "",
      })),
    });
    wx.setNavigationBarTitle({ title: "项目进度" });
  },

  async openDissolution() {
    if (this.data.dissolvingTeam || !await requireAdmin()) return;
    this.setData({ dissolvingTeam: true });
    try {
      const dissolutionImpact = await store.getTeamDissolutionImpact(this.data.projectId);
      this.setData({ dissolutionImpact });
    } catch (error) {
      wx.showToast({ title: error.message, icon: "none" });
    } finally {
      this.setData({ dissolvingTeam: false });
    }
  },

  cancelDissolution() { if (!this.data.dissolvingTeam) this.setData({ dissolutionImpact: null }); },

  async confirmDissolution() {
    if (this.data.dissolvingTeam || !this.data.dissolutionImpact || !await requireAdmin()) return;
    this.setData({ dissolvingTeam: true });
    try {
      const impact = this.data.dissolutionImpact;
      const confirmed = await new Promise((resolve) => wx.showModal({
        title: "确认解散竞赛队伍",
        content: `将移除${impact.members.length}名成员的参赛关系，撤销本队${impact.totalPointsRemoved}分，并删除本项目材料。解散无法撤销。`,
        confirmText: "确认解散", confirmColor: "#d92d20",
        success: (result) => resolve(result.confirm), fail: () => resolve(false),
      }));
      if (!confirmed) return;
      await store.dissolveTeam(this.data.projectId, impact.confirmationToken);
      this.setData({ dissolutionImpact: null, ready: false, project: null });
      wx.showToast({ title: "队伍已解散", icon: "success" });
      wx.navigateBack();
    } catch (error) {
      if (error.code === "IMPACT_CHANGED") this.setData({ dissolutionImpact: null });
      wx.showToast({ title: error.message, icon: "none" });
    } finally {
      this.setData({ dissolvingTeam: false });
    }
  },

  copyTeamCode() {
    if (!this.data.project || !this.data.project.teamCode) return;
    wx.setClipboardData({
      data: this.data.project.teamCode,
      success() {
        wx.showToast({ title: "组队码已复制", icon: "success" });
      },
    });
  },

  onForceStageChange(event) {
    this.setData({ forceStageIndex: Number(event.detail.value || 0) });
  },

  forceProjectStage() {
    const option = this.data.forceStageOptions[this.data.forceStageIndex];
    if (!option || this.data.forcingStage) return;
    wx.showModal({
      title: "确认强制调度",
      content: `项目将${option.name}。此前节点会直接完成，相关积分会按当前成员重新计算。该操作会写入审计日志。`,
      confirmText: "确认调整",
      confirmColor: "#d92d20",
      success: async (result) => {
        if (!result.confirm) return;
        this.setData({ forcingStage: true });
        try {
          await store.forceProjectStage(
            this.data.projectId,
            option.id,
            this.data.user.id,
          );
          wx.showToast({ title: "项目节点已调整", icon: "success" });
          await this.onShow();
        } catch (error) {
          wx.showToast({ title: error.message, icon: "none" });
        } finally {
          this.setData({ forcingStage: false });
        }
      },
    });
  },

  onEligibleMemberChange(event) {
    this.setData({ eligibleMemberIndex: Number(event.detail.value || 0) });
  },

  async addProjectMember() {
    if (this.data.updatingMembers) return;
    const target = this.data.eligibleMembers[this.data.eligibleMemberIndex];
    if (!target) {
      wx.showToast({ title: "暂无可加入成员", icon: "none" });
      return;
    }
    this.setData({ updatingMembers: true });
    try {
      await store.updateProjectMembers(
        this.data.projectId,
        this.data.project.memberIds.concat(target.id),
        this.data.project.leaderId,
      );
      wx.showToast({ title: "成员已加入项目", icon: "success" });
      await this.onShow();
    } catch (error) {
      wx.showToast({ title: error.message, icon: "none" });
    } finally {
      this.setData({ updatingMembers: false });
    }
  },

  removeProjectMember(event) {
    if (this.data.updatingMembers) return;
    const target = this.data.members.find((member) =>
      member.id === event.currentTarget.dataset.id);
    if (!target) return;
    if (this.data.members.length <= 1) {
      wx.showToast({ title: "项目至少保留一名成员", icon: "none" });
      return;
    }
    wx.showModal({
      title: "移出项目成员",
      content: `确认将“${target.nickname}”移出项目？其通过该项目获得的积分会一并清除。`,
      confirmColor: "#d92d20",
      success: async (result) => {
        if (!result.confirm) return;
        this.setData({ updatingMembers: true });
        try {
          await store.updateProjectMembers(
            this.data.projectId,
            this.data.project.memberIds.filter((userId) => userId !== target.id),
            this.data.project.leaderId === target.id ? "" : this.data.project.leaderId,
          );
          wx.showToast({ title: "成员已移出", icon: "success" });
          await this.onShow();
        } catch (error) {
          wx.showToast({ title: error.message, icon: "none" });
        } finally {
          this.setData({ updatingMembers: false });
        }
      },
    });
  },

  async onMemberAvatarError(event) {
    const userId = event.currentTarget.dataset.id;
    const member = store.getUser(userId);
    if (!member || !member.avatarUrl || !store.refreshAvatarUrl) return;
    const avatarDisplayUrl = await store.refreshAvatarUrl(
      member.avatarUrl,
      member.updatedAt,
    );
    if (!avatarDisplayUrl) return;
    this.setData({
      members: this.data.members.map((item) =>
        item.id === userId ? Object.assign({}, item, { avatarDisplayUrl }) : item,
      ),
    });
  },

  openStage(event) {
    wx.navigateTo({
      url:
        "/pages/stage-detail/index?projectId=" +
        this.data.projectId +
        "&stageId=" +
        event.currentTarget.dataset.id,
    });
  },
});
