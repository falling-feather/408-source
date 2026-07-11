const store = require("../../services/backend");
const { requireUser } = require("../../utils/auth");
const {
  stageStatusLabel,
  stageStatusTone,
  formatDateTime,
} = require("../../utils/presenters");
const { isAdminRole } = require("../../config/auth");

Page({
  data: {
    projectId: "",
    project: null,
    competition: null,
    members: [],
    stages: [],
    user: null,
    isAdmin: false,
    earnedPoints: 0,
    progressText: "",
    ready: false,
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
    this.setData({
      project,
      competition,
      members,
      stages,
      user,
      isAdmin,
      earnedPoints,
      progressText: completedCount + "/" + stages.length + " 节点完成",
      ready: true,
    });
    wx.setNavigationBarTitle({ title: "项目进度" });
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
