const store = require("../../services/backend");
const { requireAdmin } = require("../../utils/auth");

function dateAfter(days) {
  return new Date(Date.now() + (8 * 60 * 60 + Number(days || 0) * 86400) * 1000)
    .toISOString()
    .slice(0, 10);
}

function localStageId() {
  return "stage-local-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6);
}

Page({
  data: {
    competitionId: "",
    title: "",
    description: "",
    levels: ["A", "B", "C"],
    levelIndex: 1,
    modes: [
      { value: "both", label: "个人或组队参与" },
      { value: "individual", label: "仅个人参与" },
      { value: "team", label: "仅组队参与" },
    ],
    modeIndex: 0,
    stagePolicies: [
      { value: "material_required", label: "必须提交线上材料" },
      { value: "material_or_offline", label: "材料或申请线下完成" },
      { value: "offline_approval", label: "仅申请管理员确认" },
      { value: "admin_direct", label: "仅管理员直接调度" },
    ],
    startDate: dateAfter(0),
    endDate: dateAfter(90),
    totalPoints: "5",
    stageTotal: 5,
    stages: [
      { id: "default-stage-application", name: "申报书提交", weight: "1", policyIndex: 1, instructions: "" },
      { id: "default-stage-progress", name: "项目进行", weight: "1", policyIndex: 1, instructions: "" },
      { id: "default-stage-ppt", name: "PPT制作", weight: "1", policyIndex: 1, instructions: "" },
      { id: "default-stage-result", name: "项目成果", weight: "2", policyIndex: 1, instructions: "" },
    ],
    saving: false,
  },

  async onLoad(options) {
    const admin = await requireAdmin();
    if (!admin) return;
    const competitionId = options.id || "";
    if (!competitionId) {
      wx.setNavigationBarTitle({ title: "发布比赛" });
      return;
    }
    const competition = store.getCompetition(competitionId);
    if (!competition) {
      wx.showToast({ title: "比赛不存在", icon: "none" });
      return;
    }
    const levelIndex = this.data.levels.indexOf(competition.level);
    const modeIndex = this.data.modes.findIndex(
      (mode) => mode.value === competition.participationMode,
    );
    this.setData({
      competitionId,
      title: competition.title,
      description: competition.description,
      levelIndex: levelIndex >= 0 ? levelIndex : 0,
      modeIndex: modeIndex >= 0 ? modeIndex : 0,
      startDate: competition.startDate,
      endDate: competition.endDate,
      totalPoints: String(competition.totalPoints),
      stages: competition.stages.map((stage) => ({
        id: stage.id,
        name: stage.name,
        weight: String(stage.weight),
        policyIndex: Math.max(0, this.data.stagePolicies.findIndex(
          (policy) => policy.value === stage.submissionPolicy,
        )),
        instructions: stage.instructions || "",
      })),
      stageTotal: competition.stages.reduce(
        (sum, stage) => sum + Number(stage.weight || 0),
        0,
      ),
    });
    wx.setNavigationBarTitle({ title: "编辑比赛" });
  },

  onTextInput(event) {
    const field = event.currentTarget.dataset.field;
    this.setData({ [field]: event.detail.value });
  },

  onLevelChange(event) {
    this.setData({ levelIndex: Number(event.detail.value) });
  },

  onModeChange(event) {
    this.setData({ modeIndex: Number(event.detail.value) });
  },

  onStartDateChange(event) {
    this.setData({ startDate: event.detail.value });
  },

  onEndDateChange(event) {
    this.setData({ endDate: event.detail.value });
  },

  onStageInput(event) {
    const index = Number(event.currentTarget.dataset.index);
    const field = event.currentTarget.dataset.field;
    this.setData(
      { ["stages[" + index + "]." + field]: event.detail.value },
      () => this.updateStageTotal(),
    );
  },

  onStagePolicyChange(event) {
    const index = Number(event.currentTarget.dataset.index);
    this.setData({ ["stages[" + index + "].policyIndex"]: Number(event.detail.value) });
  },

  updateStageTotal() {
    const stageTotal = Number(
      this.data.stages
        .reduce((sum, stage) => sum + Number(stage.weight || 0), 0)
        .toFixed(4),
    );
    this.setData({ stageTotal });
  },

  addStage() {
    const stages = this.data.stages.concat({
      id: localStageId(),
      name: "",
      weight: "1",
      policyIndex: 1,
      instructions: "",
    });
    this.setData({ stages }, () => this.updateStageTotal());
  },

  removeStage(event) {
    if (this.data.stages.length <= 1) {
      wx.showToast({ title: "至少保留一个节点", icon: "none" });
      return;
    }
    const index = Number(event.currentTarget.dataset.index);
    const stages = this.data.stages.slice();
    stages.splice(index, 1);
    this.setData({ stages }, () => this.updateStageTotal());
  },

  async saveCompetition() {
    if (this.data.saving) return;
    const admin = await requireAdmin();
    if (!admin) return;
    this.setData({ saving: true });
    try {
      await store.saveCompetition(
        {
          id: this.data.competitionId,
          title: this.data.title,
          description: this.data.description,
          level: this.data.levels[this.data.levelIndex],
          participationMode: this.data.modes[this.data.modeIndex].value,
          startDate: this.data.startDate,
          endDate: this.data.endDate,
          totalPoints: this.data.totalPoints,
          stages: this.data.stages.map((stage) => Object.assign({}, stage, {
            submissionPolicy: this.data.stagePolicies[Number(stage.policyIndex || 0)].value,
          })),
        },
        admin.id,
      );
      wx.showToast({ title: "比赛已发布", icon: "success" });
      setTimeout(() => wx.navigateBack(), 500);
    } catch (error) {
      wx.showToast({ title: error.message, icon: "none" });
    } finally {
      this.setData({ saving: false });
    }
  },
});
