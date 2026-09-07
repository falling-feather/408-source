const store = require("../../services/backend");
const { getViewer, requireUser } = require("../../utils/auth");
const {
  formatDateTime,
  participationLabel,
  stageStatusLabel,
  stageStatusTone,
} = require("../../utils/presenters");
const { isAdminRole } = require("../../config/auth");
const messageConfig = require("../../config/messages");
const PENDING_TEAM_INVITE_KEY = "lab-pending-team-invite-v1";

Page({
  data: {
    competitionId: "",
    competition: null,
    user: null,
    isGuest: true,
    isAdmin: false,
    project: null,
    participants: [],
    stages: [],
    teamCode: "",
    incomingInviteToken: "",
    incomingInvitations: [],
    eligibleMembers: [],
    inviteeIndex: 0,
    isTeamLeader: false,
    invitingMember: false,
    creatingShareInvite: false,
    shareInviteToken: "",
    shareInviteExpiresText: "",
    teamInviteTemplateReady: Boolean(messageConfig.teamInviteTemplateId),
    allowIndividual: false,
    allowTeam: false,
    participationText: "",
    participantCountText: "登录后可见",
    deleteImpact: null,
    showDeleteDialog: false,
    showDeleteDetails: false,
    deleting: false,
  },

  onLoad(options) {
    if (options.invite && options.id && wx.setStorageSync) {
      wx.setStorageSync(PENDING_TEAM_INVITE_KEY, {
        competitionId: options.id,
        token: options.invite,
        expiresAt: Date.now() + 30 * 60 * 1000,
      });
    }
    this.setData({
      competitionId: options.id || "",
      incomingInviteToken: options.invite || "",
    });
  },

  async onShow() {
    const user = await getViewer();
    const activeViewer = Boolean(
      user && (!user.status || user.status === "active"),
    );
    if (user && (!user.status || user.status === "active") &&
        this.data.incomingInviteToken && !this.processingSharedInvite) {
      this.processingSharedInvite = true;
      try {
        await store.acceptTeamInvite({ token: this.data.incomingInviteToken }, user.id);
        if (wx.removeStorageSync) wx.removeStorageSync(PENDING_TEAM_INVITE_KEY);
        wx.showToast({ title: "已通过邀请加入队伍", icon: "success" });
      } catch (error) {
        wx.showModal({
          title: "无法加入队伍",
          content: error.message || "邀请可能已失效",
          showCancel: false,
        });
      } finally {
        this.setData({ incomingInviteToken: "" });
        this.processingSharedInvite = false;
      }
    }
    const competition = store.getCompetition(this.data.competitionId);
    if (!competition) {
      wx.showToast({ title: "比赛不存在", icon: "none" });
      return;
    }
    const project = user && store.getUserProjectForCompetition(competition.id, user.id);
    const participants = store.listCompetitionParticipants(competition.id).map((item) =>
      Object.assign({}, item, {
        avatarText: item.nickname.slice(0, 1),
        avatarDisplayUrl: store.getCachedAvatarUrl
          ? store.getCachedAvatarUrl(item.avatarUrl, item.updatedAt)
          : "",
        summary: item.mode === "team" ? "队伍" + item.teamSize + "人" : "个人参与",
      }),
    );
    const stages = competition.stages.map((stage, index) => {
      const stageState = project
        ? project.stageStates.find((item) => item.stageId === stage.id)
        : null;
      return Object.assign({}, stage, {
        order: index + 1,
        statusLabel: stageState ? stageStatusLabel(stageState.status) : "",
        statusTone: stageState ? stageStatusTone(stageState.status) : "muted",
      });
    });

    const participantIds = new Set(participants.map((item) => item.id));
    const incomingInvitations = user
      ? store.listTeamInvitations(competition.id, user.id)
        .filter((invitation) =>
          invitation.kind === "direct" &&
          invitation.invitedUserId === user.id &&
          invitation.status === "pending" &&
          new Date(invitation.expiresAt).getTime() > Date.now(),
        )
        .map((invitation) => {
          const inviter = store.getUser(invitation.inviterId);
          return Object.assign({}, invitation, {
            inviterName: inviter ? inviter.nickname : "项目组长",
            expiresText: formatDateTime(invitation.expiresAt),
          });
        })
      : [];
    const isTeamLeader = Boolean(
      user && project && project.mode === "team" && project.leaderId === user.id,
    );
    const eligibleMembers = isTeamLeader
      ? store.listUsers().filter((member) =>
          member.id !== user.id && !participantIds.has(member.id),
        )
      : [];

    this.setData({
      competition,
      user,
      isGuest: !activeViewer,
      isAdmin: Boolean(user && isAdminRole(user.role)),
      project,
      participants,
      incomingInvitations,
      eligibleMembers,
      inviteeIndex: Math.min(this.data.inviteeIndex, Math.max(0, eligibleMembers.length - 1)),
      isTeamLeader,
      stages,
      allowIndividual: competition.participationMode !== "team",
      allowTeam: competition.participationMode !== "individual",
      participationText: participationLabel(competition.participationMode),
      participantCountText: activeViewer ? `${participants.length} 人` : "登录后可见",
    });
    const avatarUrls = await store.resolveAvatarUrls(
      participants.map((item) => store.getUser(item.id) || item),
    );
    if (!this.data.competition || this.data.competition.id !== competition.id) return;
    this.setData({
      participants: participants.map((item) => Object.assign({}, item, {
        avatarDisplayUrl: avatarUrls[item.id] || item.avatarDisplayUrl || "",
      })),
    });
    wx.setNavigationBarTitle({ title: "比赛详情" });
  },

  async editCompetition() {
    if (!await requireUser()) return;
    wx.navigateTo({
      url: "/pages/competition-form/index?id=" + this.data.competitionId,
    });
  },

  async openLoginForInvite() {
    await requireUser();
  },

  async deleteCompetition() {
    const competition = this.data.competition;
    if (!competition) return;
    if (!await requireUser()) return;
    try {
      const deleteImpact = await store.getCompetitionDeletionImpact(competition.id);
      this.setData({
        deleteImpact,
        showDeleteDialog: true,
        showDeleteDetails: false,
      });
    } catch (error) {
      wx.showToast({ title: error.message, icon: "none" });
    }
  },

  closeDeleteDialog() {
    if (this.data.deleting) return;
    this.setData({ showDeleteDialog: false, showDeleteDetails: false });
  },

  noop() {},

  viewDeleteImpact() {
    this.setData({ showDeleteDetails: !this.data.showDeleteDetails });
  },

  async confirmDeleteCompetition() {
    if (this.data.deleting || !this.data.competition) return;
    this.setData({ deleting: true });
    try {
      await store.deleteCompetition(this.data.competition.id, true);
      this.setData({ showDeleteDialog: false });
      wx.showToast({ title: "比赛已删除", icon: "success" });
      setTimeout(() => wx.navigateBack(), 450);
    } catch (error) {
      wx.showToast({ title: error.message, icon: "none" });
    } finally {
      this.setData({ deleting: false });
    }
  },

  async joinIndividually() {
    if (!await requireUser()) return;
    wx.showModal({
      title: "确认个人参与",
      content: "参与后将立即创建个人项目并进入第一个节点。",
      success: async (result) => {
        if (!result.confirm) return;
        try {
          const project = await store.joinCompetitionIndividually(
            this.data.competitionId,
            this.data.user.id,
          );
          wx.showToast({ title: "参与成功", icon: "success" });
          this.setData({ project });
          await this.onShow();
        } catch (error) {
          wx.showToast({ title: error.message, icon: "none" });
        }
      },
    });
  },

  async createTeam() {
    if (!await requireUser()) return;
    wx.showModal({
      title: "创建队伍",
      content: "系统将生成一个组队码，其他成员可凭此加入。",
      success: async (result) => {
        if (!result.confirm) return;
        try {
          const project = await store.createCompetitionTeam(
            this.data.competitionId,
            this.data.user.id,
          );
          wx.showModal({
            title: "队伍创建成功",
            content: "组队码：" + project.teamCode,
            showCancel: false,
          });
          await this.onShow();
        } catch (error) {
          wx.showToast({ title: error.message, icon: "none" });
        }
      },
    });
  },

  async convertToTeam() {
    if (!await requireUser()) return;
    wx.showModal({
      title: "转换为多人组队",
      content: "转换后会保留当前项目并生成组队码。多人队伍不能直接改回个人参与，只能先退出队伍后重新申报。",
      success: async (result) => {
        if (!result.confirm) return;
        try {
          await store.convertIndividualToTeam(
            this.data.competitionId,
            this.data.user.id,
          );
          wx.showToast({ title: "已转换为队伍", icon: "success" });
          await this.onShow();
        } catch (error) {
          wx.showToast({ title: error.message, icon: "none" });
        }
      },
    });
  },

  copyTeamCode() {
    const code = this.data.project && this.data.project.teamCode;
    if (!code) return;
    wx.setClipboardData({
      data: code,
      success() {
        wx.showToast({ title: "组队码已复制", icon: "success" });
      },
    });
  },

  onInviteeChange(event) {
    this.setData({ inviteeIndex: Number(event.detail.value || 0) });
  },

  async inviteSelectedMember() {
    if (this.data.invitingMember || !this.data.project) return;
    const target = this.data.eligibleMembers[this.data.inviteeIndex];
    if (!target) return;
    this.setData({ invitingMember: true });
    try {
      const result = await store.createDirectTeamInvite(
        this.data.project.id,
        target.id,
        this.data.user.id,
      );
      const messageSent = Boolean(result && result.messageDelivery && result.messageDelivery.sent);
      wx.showToast({
        title: messageSent ? "邀请已发送并通知" : "站内邀请已发送",
        icon: "none",
      });
      await this.onShow();
    } catch (error) {
      wx.showToast({ title: error.message, icon: "none" });
    } finally {
      this.setData({ invitingMember: false });
    }
  },

  async createShareInvite() {
    if (this.data.creatingShareInvite || !this.data.project) return;
    this.setData({ creatingShareInvite: true });
    try {
      const invitation = await store.createTeamShareInvite(
        this.data.project.id,
        this.data.user.id,
      );
      this.setData({
        shareInviteToken: invitation.token,
        shareInviteExpiresText: formatDateTime(invitation.expiresAt),
      });
      wx.showToast({ title: "分享邀请已生成", icon: "success" });
    } catch (error) {
      wx.showToast({ title: error.message, icon: "none" });
    } finally {
      this.setData({ creatingShareInvite: false });
    }
  },

  onShareAppMessage() {
    const competition = this.data.competition;
    const token = this.data.shareInviteToken;
    return {
      title: token
        ? `${this.data.user.nickname} 邀请你加入「${competition.title}」队伍`
        : `邀请你查看比赛：${competition ? competition.title : "实验室比赛"}`,
      path: `/pages/competition-detail/index?id=${this.data.competitionId}${token ? `&invite=${token}` : ""}`,
    };
  },

  async acceptInvitation(event) {
    try {
      await store.acceptTeamInvite(
        { invitationId: event.currentTarget.dataset.id },
        this.data.user.id,
      );
      wx.showToast({ title: "已加入队伍", icon: "success" });
      await this.onShow();
    } catch (error) {
      wx.showToast({ title: error.message, icon: "none" });
    }
  },

  async declineInvitation(event) {
    try {
      await store.declineTeamInvite(
        event.currentTarget.dataset.id,
        this.data.user.id,
      );
      wx.showToast({ title: "已拒绝邀请", icon: "none" });
      await this.onShow();
    } catch (error) {
      wx.showToast({ title: error.message, icon: "none" });
    }
  },

  async leaveTeam() {
    if (!this.data.project) return;
    wx.showModal({
      title: "退出当前队伍",
      content: "退出后，本项目已产生的个人赛事积分会被清除。你可以重新个人参与或加入其他队伍。",
      confirmText: "确认退出",
      confirmColor: "#d92d20",
      success: async (result) => {
        if (!result.confirm) return;
        try {
          await store.leaveCompetitionTeam(
            this.data.project.id,
            this.data.user.id,
          );
          wx.showToast({ title: "已退出队伍", icon: "success" });
          this.setData({ shareInviteToken: "", shareInviteExpiresText: "" });
          await this.onShow();
        } catch (error) {
          wx.showToast({ title: error.message, icon: "none" });
        }
      },
    });
  },

  subscribeTeamInviteMessages() {
    const templateId = messageConfig.teamInviteTemplateId;
    if (!templateId || !wx.requestSubscribeMessage) return;
    wx.requestSubscribeMessage({
      tmplIds: [templateId],
      success(result) {
        wx.showToast({
          title: result[templateId] === "accept" ? "通知已开启" : "未授权通知",
          icon: "none",
        });
      },
      fail(error) {
        wx.showToast({ title: error.errMsg || "订阅失败", icon: "none" });
      },
    });
  },

  async onParticipantAvatarError(event) {
    const userId = event.currentTarget.dataset.id;
    const participant = this.data.participants.find((item) => item.id === userId);
    const user = store.getUser(userId);
    if (!participant || !user || !user.avatarUrl || !store.refreshAvatarUrl) return;
    const avatarDisplayUrl = await store.refreshAvatarUrl(user.avatarUrl, user.updatedAt);
    if (!avatarDisplayUrl) return;
    this.setData({
      participants: this.data.participants.map((item) =>
        item.id === userId ? Object.assign({}, item, { avatarDisplayUrl }) : item,
      ),
    });
  },

  onTeamCodeInput(event) {
    this.setData({ teamCode: event.detail.value.toUpperCase() });
  },

  async joinTeam() {
    if (!await requireUser()) return;
    try {
      await store.joinCompetitionTeam(
        this.data.competitionId,
        this.data.user.id,
        this.data.teamCode,
      );
      wx.showToast({ title: "已加入队伍", icon: "success" });
      this.setData({ teamCode: "" });
      await this.onShow();
    } catch (error) {
      wx.showToast({ title: error.message, icon: "none" });
    }
  },

  async openProject() {
    if (!await requireUser()) return;
    if (!this.data.project) return;
    wx.navigateTo({
      url: "/pages/project-detail/index?id=" + this.data.project.id,
    });
  },
});
