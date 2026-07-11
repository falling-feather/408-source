const store = require("../../services/backend");
const { requireUser } = require("../../utils/auth");
const {
  participationLabel,
  stageStatusLabel,
  stageStatusTone,
} = require("../../utils/presenters");
const { isAdminRole } = require("../../config/auth");

Page({
  data: {
    competitionId: "",
    competition: null,
    user: null,
    isAdmin: false,
    project: null,
    participants: [],
    stages: [],
    teamCode: "",
    allowIndividual: false,
    allowTeam: false,
    participationText: "",
  },

  onLoad(options) {
    this.setData({ competitionId: options.id || "" });
  },

  async onShow() {
    const user = await requireUser();
    if (!user) return;
    const competition = store.getCompetition(this.data.competitionId);
    if (!competition) {
      wx.showToast({ title: "比赛不存在", icon: "none" });
      return;
    }
    const project = store.getUserProjectForCompetition(competition.id, user.id);
    const participants = store.listCompetitionParticipants(competition.id).map((item) =>
      Object.assign({}, item, {
        avatarText: item.nickname.slice(0, 1),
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

    this.setData({
      competition,
      user,
      isAdmin: isAdminRole(user.role),
      project,
      participants,
      stages,
      allowIndividual: competition.participationMode !== "team",
      allowTeam: competition.participationMode !== "individual",
      participationText: participationLabel(competition.participationMode),
    });
    wx.setNavigationBarTitle({ title: "比赛详情" });
  },

  editCompetition() {
    wx.navigateTo({
      url: "/pages/competition-form/index?id=" + this.data.competitionId,
    });
  },

  joinIndividually() {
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

  createTeam() {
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

  onTeamCodeInput(event) {
    this.setData({ teamCode: event.detail.value.toUpperCase() });
  },

  async joinTeam() {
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

  openProject() {
    if (!this.data.project) return;
    wx.navigateTo({
      url: "/pages/project-detail/index?id=" + this.data.project.id,
    });
  },
});
