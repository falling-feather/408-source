const test = require("node:test");
const assert = require("node:assert/strict");

const domain = require("../cloudfunctions/labApi/domain");

function mutate(state, openid, action, payload) {
  return domain.dispatchMutation(
    state,
    openid,
    "",
    action,
    payload || {},
  );
}

function login(state, openid, nickname) {
  return mutate(state, openid, "login", { nickname });
}

test("cloud domain binds the highest administrator to one OpenID", () => {
  let state = domain.createInitialState();
  state = login(state, "openid-admin", domain.SUPER_ADMIN_NICKNAME).state;

  const admin = domain.findUserByOpenid(state, "openid-admin");
  assert.equal(admin.role, domain.ROLES.SUPER_ADMIN);
  assert.equal(state.settings.superAdminOpenid, "openid-admin");

  assert.throws(
    () => login(state, "openid-attacker", domain.SUPER_ADMIN_NICKNAME),
    (error) => error.code === "SUPER_ADMIN_BOUND" || error.code === "NICKNAME_TAKEN",
  );
});

test("competition, team, review and points complete in one state mutation flow", () => {
  let state = domain.createInitialState();
  state = login(state, "openid-admin", domain.SUPER_ADMIN_NICKNAME).state;
  state = login(state, "openid-member", "小明").state;

  let result = mutate(state, "openid-admin", "saveCompetition", {
    title: "数学建模竞赛",
    description: "正式竞赛",
    level: "B",
    startDate: "2099-01-01",
    endDate: "2099-12-31",
    participationMode: "both",
    totalPoints: 5,
    stages: [
      { id: "application", name: "申报书提交", weight: 1 },
      { id: "result", name: "项目成果", weight: 4 },
    ],
  });
  state = result.state;
  const competitionId = result.result.competitionId;

  result = mutate(state, "openid-admin", "createCompetitionTeam", {
    competitionId,
  });
  state = result.state;
  const projectId = result.result.projectId;
  const teamCode = state.projects.find((item) => item.id === projectId).teamCode;

  state = mutate(state, "openid-member", "joinCompetitionTeam", {
    competitionId,
    teamCode,
  }).state;
  state = mutate(state, "openid-member", "submitStage", {
    projectId,
    stageId: "application",
    material: {
      fileName: "application.pdf",
      fileSize: 1024,
      fileId: "cloud://env/submissions/application.pdf",
      cloudPath: "submissions/application.pdf",
      note: "第一版",
    },
  }).state;
  state = mutate(state, "openid-admin", "reviewStage", {
    projectId,
    stageId: "application",
    reviewAction: "approve",
    comment: "通过",
  }).state;

  const admin = domain.findUserByOpenid(state, "openid-admin");
  const member = domain.findUserByOpenid(state, "openid-member");
  const snapshot = domain.createSnapshot(state, "openid-member");
  assert.equal(snapshot.currentUserId, member.id);
  assert.equal(snapshot.projects.length, 1);
  assert.equal(snapshot.pointLedger.length, 2);
  assert.equal(
    snapshot.users.find((item) => item.id === admin.id).points,
    1,
  );
  assert.equal(
    snapshot.users.find((item) => item.id === member.id).points,
    1,
  );
  assert.equal(snapshot.projects[0].activeStageId, "result");
});

test("member snapshots expose participation status without other project materials", () => {
  let state = domain.createInitialState();
  state = login(state, "openid-admin", domain.SUPER_ADMIN_NICKNAME).state;
  state = login(state, "openid-member", "小明").state;
  state = login(state, "openid-viewer", "旁观成员").state;

  let result = mutate(state, "openid-admin", "saveCompetition", {
    title: "公开竞赛",
    level: "A",
    startDate: "2099-01-01",
    endDate: "2099-12-31",
    participationMode: "team",
    totalPoints: 1,
    stages: [{ id: "stage-1", name: "提交", weight: 1 }],
  });
  state = result.state;
  result = mutate(state, "openid-member", "createCompetitionTeam", {
    competitionId: result.result.competitionId,
  });
  state = result.state;

  const viewerSnapshot = domain.createSnapshot(state, "openid-viewer");
  assert.equal(viewerSnapshot.projects.length, 0);
  assert.equal(viewerSnapshot.participations.length, 1);
  assert.equal("teamCode" in viewerSnapshot.participations[0], false);
});

test("ordinary members cannot publish competitions", () => {
  let state = domain.createInitialState();
  state = login(state, "openid-admin", domain.SUPER_ADMIN_NICKNAME).state;
  state = login(state, "openid-member", "小明").state;
  assert.throws(
    () => mutate(state, "openid-member", "saveCompetition", {}),
    (error) => error.code === "FORBIDDEN",
  );
});
