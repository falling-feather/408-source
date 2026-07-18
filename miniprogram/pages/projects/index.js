const store = require("../../services/backend");
const { getViewer, requireUser } = require("../../utils/auth");
const { stageStatusLabel, stageStatusTone } = require("../../utils/presenters");
const { isAdminRole } = require("../../config/auth");

function presentProject(context) {
  const project = context.project;
  const competition = context.competition;
  const activeDefinition = competition && project.activeStageId
    ? competition.stages.find((stage) => stage.id === project.activeStageId)
    : null;
  const activeState = project.activeStageId
    ? project.stageStates.find((stage) => stage.stageId === project.activeStageId)
    : null;
  const memberNames = context.members
    .map((user) => user.nickname)
    .join("、");
  return Object.assign({}, project, {
    competitionTitle: competition ? competition.title : "未知比赛",
    level: competition ? competition.level : "-",
    memberNames,
    modeLabel: project.mode === "team"
      ? "组队参与 · " + project.memberIds.length + "人"
      : "个人参与",
    activeStageName: activeDefinition ? activeDefinition.name : "全部节点已完成",
    statusLabel: activeState ? stageStatusLabel(activeState.status) : "已完成",
    statusTone: activeState ? stageStatusTone(activeState.status) : "success",
  });
}

Page({
  data: {
    user: null,
    isAdmin: false,
    pendingCount: 0,
    projects: [],
  },

  async onShow() {
    const user = await getViewer();
    const isAdmin = Boolean(user && isAdminRole(user.role));
    const source = user ? store.listProjectContexts(user.id, isAdmin) : [];
    this.setData({
      user,
      isAdmin,
      pendingCount: isAdmin ? store.getPendingReviewCount() : 0,
      projects: source.map(presentProject),
    });
  },

  async openProject(event) {
    if (!await requireUser()) return;
    wx.navigateTo({
      url: "/pages/project-detail/index?id=" + event.currentTarget.dataset.id,
    });
  },
});
