const store = require("../../services/backend");
const { requireUser } = require("../../utils/auth");
const {
  roleLabel,
  competitionStatus,
  stageStatusLabel,
  stageStatusTone,
} = require("../../utils/presenters");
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

Page({
  data: {
    user: null,
    avatarText: "",
    roleText: "",
    isAdmin: false,
    tasks: [],
    competitions: [],
    projects: [],
  },

  async onShow() {
    const user = await requireUser();
    if (!user) return;
    const tasks = store.listTasks(user.id).map((task) =>
      Object.assign({}, task, {
        stateText: task.completed ? "已完成" : "待完成",
        stateTone: task.completed ? "success" : "primary",
      }),
    );
    const participantCounts = store.getCompetitionParticipantCounts();
    const competitions = store.listCompetitions().slice(0, 3).map((competition) => {
      const status = competitionStatus(competition);
      return Object.assign({}, competition, {
        statusLabel: status.label,
        statusTone: status.tone,
        participantCount: participantCounts[competition.id] || 0,
      });
    });
    const projects = store
      .listProjectContexts(user.id, false)
      .slice(0, 3)
      .map(presentProject);

    this.setData({
      user,
      avatarText: user.nickname.slice(0, 1),
      roleText: roleLabel(user.role),
      isAdmin: isAdminRole(user.role),
      tasks,
      competitions,
      projects,
    });
  },

  async toggleTask(event) {
    const user = this.data.user;
    if (!user) return;
    try {
      await store.toggleTaskCompletion(event.currentTarget.dataset.id, user.id);
      await this.onShow();
    } catch (error) {
      wx.showToast({ title: error.message, icon: "none" });
    }
  },

  openTaskForm() {
    wx.navigateTo({ url: "/pages/task-form/index" });
  },

  openCompetition(event) {
    wx.navigateTo({
      url: "/pages/competition-detail/index?id=" + event.currentTarget.dataset.id,
    });
  },

  openProject(event) {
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
});
