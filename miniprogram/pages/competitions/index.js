const store = require("../../services/backend");
const { requireUser } = require("../../utils/auth");
const { competitionStatus, participationLabel } = require("../../utils/presenters");
const { isAdminRole } = require("../../config/auth");

Page({
  data: {
    user: null,
    isAdmin: false,
    competitions: [],
  },

  async onShow() {
    const user = await requireUser();
    if (!user) return;
    const participantCounts = store.getCompetitionParticipantCounts();
    const competitions = store.listCompetitions().map((competition) => {
      const status = competitionStatus(competition);
      const project = store.getUserProjectForCompetition(competition.id, user.id);
      return Object.assign({}, competition, {
        statusLabel: status.label,
        statusTone: status.tone,
        participationText: participationLabel(competition.participationMode),
        participantCount: participantCounts[competition.id] || 0,
        joined: Boolean(project),
        joinedText: project
          ? project.mode === "team"
            ? "已组队参与"
            : "已个人参与"
          : "",
      });
    });
    this.setData({
      user,
      isAdmin: isAdminRole(user.role),
      competitions,
    });
  },

  createCompetition() {
    wx.navigateTo({ url: "/pages/competition-form/index" });
  },

  openCompetition(event) {
    wx.navigateTo({
      url: "/pages/competition-detail/index?id=" + event.currentTarget.dataset.id,
    });
  },
});
