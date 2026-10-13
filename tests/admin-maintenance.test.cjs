const test = require("node:test");
const assert = require("node:assert/strict");
const domain = require("../cloudfunctions/labApi/domain");

function fixture() {
  const state = domain.createInitialState();
  const mutate = (openid, action, payload = {}) =>
    domain.dispatchMutation(state, openid, "", action, payload).result;
  const adminId = mutate("admin", "login", { nickname: domain.SUPER_ADMIN_NICKNAME }).userId;
  const memberId = mutate("member", "login", { nickname: "核对成员" }).userId;
  mutate("admin", "setUserStatus", { targetUserId: memberId, status: "active" });
  return { state, mutate, adminId, memberId };
}

function addExpiredSession(state, userId) {
  for (let index = 0; index < 2; index += 1) {
    state.attendanceRecords.push({
      id: `expired-${index}`, userId, sessionId: "expired-session", date: "2026-08-28",
      ruleId: `rule-${index}`, ruleName: `规则${index}`, slotId: `slot-${index}`, slotName: "上午",
      status: "active", checkInAt: "2026-08-28T00:50:00Z", checkOutAt: "",
      scheduledStartAt: Date.parse("2026-08-28T01:00:00Z"),
      scheduledEndAt: Date.parse(index ? "2026-08-28T04:00:00Z" : "2026-08-28T03:00:00Z"),
      cleanupAt: Date.parse("2026-08-28T04:30:00Z"),
    });
  }
  domain.cleanupActiveAttendanceRecords(state, { referenceTime: "2026-08-28T05:00:00Z" });
}

test("管理员补记同一会话的多规则异常并合并重叠时间", () => {
  const { state, mutate, memberId } = fixture();
  addExpiredSession(state, memberId);
  assert.equal(state.attendanceAnomalies[0].scheduledStartAt, Date.parse("2026-08-28T01:00:00Z"));
  const result = mutate("admin", "resolveAttendanceAnomaly", {
    anomalyId: state.attendanceAnomalies[0].id, decision: "count",
    checkInAt: "2026-08-28T00:50:00Z", checkOutAt: "2026-08-28T05:00:00Z",
    resolution: "核对签退后补记",
  });
  assert.equal(result.creditedMinutes, 180);
  assert.equal(result.resolvedCount, 2);
  assert.equal(state.attendanceRecords.length, 2);
  assert.ok(state.attendanceAnomalies.every((a) => a.resolutionAction === "count" && a.resolvedAt));
  const report = domain.getAttendanceReport(state, "admin", {
    period: "custom", startDate: "2026-08-28", endDate: "2026-08-28", userId: memberId,
  });
  assert.equal(report.rows[0].totalMinutes, 180);
  assert.equal(report.rows[0].anomalyCount, 0);
  const before = JSON.stringify(state.attendanceRecords);
  assert.throws(() => mutate("admin", "resolveAttendanceAnomaly", {
    anomalyId: state.attendanceAnomalies[1].id, decision: "count",
    checkOutAt: "2026-08-28T05:00:00Z", resolution: "重复处理",
  }), (e) => e.code === "ALREADY_RESOLVED");
  assert.equal(JSON.stringify(state.attendanceRecords), before);
});

test("异常管理只列待处理会话，作废后保留凭据并可查当天情况", () => {
  const { state, mutate, memberId } = fixture();
  addExpiredSession(state, memberId);
  const pending = domain.getAttendanceAnomalies(state, "admin", { status: "pending", limit: 1 });
  assert.equal(pending.total, 1);
  assert.equal(pending.entries[0].anomalyIds.length, 2);
  assert.equal(pending.entries[0].userId, memberId);
  assert.throws(() => domain.getAttendanceAnomalies(state, "member", {}), (e) => e.code === "FORBIDDEN");
  mutate("admin", "resolveAttendanceAnomaly", {
    anomalyId: pending.entries[0].id, decision: "cancel", resolution: "当天未到实验室",
  });
  assert.equal(domain.getAttendanceAnomalies(state, "admin", {}).total, 0);
  assert.equal(domain.getAttendanceAnomalies(state, "admin", { status: "resolved" }).total, 1);
  assert.equal(state.attendanceRecords.length, 0);
  const history = domain.getAttendanceHistory(state, "member", { startDate: "2026-08-28" });
  assert.equal(history.anomalies[0].resolutionAction, "cancel");
  assert.equal(history.anomalies[0].resolution, "当天未到实验室");
});

test("补记校验时间及权限，失败时不会改变异常和时长", () => {
  const { state, mutate, memberId } = fixture();
  addExpiredSession(state, memberId);
  const anomalyId = state.attendanceAnomalies[0].id;
  assert.throws(() => mutate("member", "resolveAttendanceAnomaly", {
    anomalyId, decision: "cancel", resolution: "自行作废",
  }), (e) => e.code === "FORBIDDEN");
  for (const checkOutAt of ["not-a-time", "2026-08-27T02:00:00Z", "2099-08-28T02:00:00Z", "2026-08-28T00:30:00Z"]) {
    assert.throws(() => mutate("admin", "resolveAttendanceAnomaly", {
      anomalyId, decision: "count", checkOutAt, resolution: "校验",
    }), (e) => e.code === "VALIDATION_ERROR");
    assert.ok(state.attendanceAnomalies.every((a) => !a.resolvedAt));
    assert.equal(state.attendanceRecords.length, 0);
  }
});

test("历史异常可按核验时间补记，已有正常时间不重复累计", () => {
  const { state, mutate, memberId } = fixture();
  state.attendanceAnomalies.push({ id: "legacy", userId: memberId, date: "2026-08-28",
    checkInAt: "2026-08-28T01:00:00Z", scheduledEndAt: Date.parse("2026-08-28T04:00:00Z"), resolvedAt: "" });
  state.attendanceRecords.push({ id: "normal", userId: memberId, date: "2026-08-28", status: "completed",
    checkInAt: "2026-08-28T01:00:00Z", checkOutAt: "2026-08-28T02:00:00Z" });
  const result = mutate("admin", "resolveAttendanceAnomaly", { anomalyId: "legacy", decision: "count",
    checkInAt: "2026-08-28T01:00:00Z", checkOutAt: "2026-08-28T03:00:00Z", resolution: "历史核验" });
  assert.equal(result.creditedMinutes, 60);
  assert.equal(domain.getAttendanceHistory(state, "member", { startDate: "2026-08-28" }).records.length, 2);
});

test("异常分页筛选和补记均不影响其他成员或日期", () => {
  const { state, mutate, memberId, adminId } = fixture();
  for (let index = 0; index < 55; index += 1) {
    state.attendanceAnomalies.push({ id: `legacy-${String(index).padStart(2, "0")}`, userId: memberId,
      date: "2026-08-28", checkInAt: "2026-08-28T01:00:00Z", resolvedAt: "" });
  }
  state.attendanceAnomalies.push({ id: "other", userId: adminId, date: "2026-08-27", resolvedAt: "" });
  assert.equal(domain.getAttendanceAnomalies(state, "admin", { userId: memberId, date: "2026-08-28" }).entries.length, 50);
  assert.equal(domain.getAttendanceAnomalies(state, "admin", { userId: memberId, offset: 50 }).entries.length, 5);
  mutate("admin", "resolveAttendanceAnomaly", { anomalyId: "legacy-00", decision: "cancel", resolution: "核实作废" });
  assert.equal(domain.getAttendanceAnomalies(state, "admin", { userId: memberId }).total, 54);
  assert.equal(state.attendanceAnomalies.find((a) => a.id === "other").resolvedAt, "");
});

test("解散竞赛队伍清理关联数据并只撤销该队伍的积分", () => {
  const { state, mutate, adminId, memberId } = fixture();
  const competitionId = mutate("admin", "saveCompetition", { title: "组队比赛", startDate: "2026-01-01",
    endDate: "2099-12-31", participationMode: "both", totalPoints: 2,
    stages: [{ id: "first", name: "节点一", weight: 1 }, { id: "last", name: "节点二", weight: 1 }] }).competitionId;
  const projectId = mutate("member", "createCompetitionTeam", { competitionId }).projectId;
  mutate("admin", "joinCompetitionTeam", { competitionId, teamCode: state.projects[0].teamCode });
  const filePath = `lab-submissions/${memberId}/report.pdf`;
  mutate("member", "submitStage", { projectId, stageId: "first",
    material: { fileName: "report.pdf", fileId: `cloud://env/${filePath}`, cloudPath: filePath, fileSize: 10 } });
  mutate("admin", "reviewStage", { projectId, stageId: "first", reviewAction: "approve" });
  mutate("admin", "adjustUserPoints", { userId: memberId, amount: 7, reason: "独立奖励" });
  state.teamInvitations.push({ id: "invite", kind: "share", projectId, competitionId,
    status: "pending", token: "old-token", expiresAt: "2099-12-31T00:00:00Z" });
  const impact = domain.getTeamDissolutionImpact(state, "admin", { projectId });
  assert.equal(impact.totalPointsRemoved, 2);
  assert.equal(impact.members.length, 2);
  assert.equal(impact.materialCount, 1);
  assert.throws(() => mutate("member", "dissolveTeam", { projectId, confirmed: true }), (e) => e.code === "FORBIDDEN");
  assert.throws(() => mutate("admin", "dissolveTeam", { projectId }), (e) => e.code === "CONFIRMATION_REQUIRED");
  const result = mutate("admin", "dissolveTeam", { projectId, confirmed: true, confirmationToken: impact.confirmationToken });
  assert.deepEqual(result.fileIdsToDelete, [`cloud://env/${filePath}`]);
  assert.equal(state.projects.length, 0);
  assert.equal(state.teamInvitations.length, 0);
  assert.equal(state.pointLedger.length, 1);
  assert.equal(domain.createSnapshot(state, "member").users.find((u) => u.id === memberId).points, 7);
  assert.equal(domain.createSnapshot(state, "admin").users.find((u) => u.id === adminId).points, 0);
  assert.ok(state.auditLogs.some((a) => a.action === "dissolve_team"));
  mutate("member", "joinCompetitionIndividually", { competitionId });
  assert.equal(state.projects[0].mode, "individual");
});

test("解散不接受个人项目，也不删除仍有其他引用的材料", () => {
  const { state, mutate, memberId } = fixture();
  state.competitions.push({ id: "c", title: "测试", status: "published", endDate: "2099-12-31", stages: [] });
  state.projects.push({ id: "personal", competitionId: "c", mode: "individual", memberIds: [memberId], stageStates: [] });
  assert.throws(() => mutate("admin", "dissolveTeam", { projectId: "personal", confirmed: true }), (e) => e.code === "NOT_FOUND");
  const material = { fileId: "cloud://env/lab-submissions/shared/file.pdf" };
  state.projects.push({ id: "team", competitionId: "c", mode: "team", memberIds: [memberId], stageStates: [{ material }] });
  state.projects[0].stageStates.push({ material });
  const confirmationToken = domain.getTeamDissolutionImpact(state, "admin", { projectId: "team" }).confirmationToken;
  const result = mutate("admin", "dissolveTeam", { projectId: "team", confirmed: true, confirmationToken });
  assert.deepEqual(result.fileIdsToDelete, []);
  assert.equal(state.projects[0].id, "personal");
});

test("解散前成员或积分影响改变时必须重新确认", () => {
  const { state, mutate, memberId } = fixture();
  state.projects.push({ id: "team", competitionId: "c", mode: "team", memberIds: [memberId], stageStates: [] });
  const impact = domain.getTeamDissolutionImpact(state, "admin", { projectId: "team" });
  state.pointLedger.push({ id: "new-points", userId: memberId, projectId: "team", amount: 3 });
  assert.throws(() => mutate("admin", "dissolveTeam", { projectId: "team", confirmed: true,
    confirmationToken: impact.confirmationToken }), (e) => e.code === "IMPACT_CHANGED");
  assert.equal(state.projects.length, 1);
});

test("同一会话的历史不同处理结果保持独立可查", () => {
  const { state, memberId } = fixture();
  for (const [id, action, resolvedAt] of [["old-note", "note", "2026-08-28T04:00:00Z"], ["counted", "count", "2026-08-28T05:00:00Z"]]) {
    state.attendanceAnomalies.push({ id, userId: memberId, sessionId: "same-session", date: "2026-08-28", resolutionAction: action, resolvedAt });
  }
  const result = domain.getAttendanceAnomalies(state, "admin", { status: "resolved" });
  assert.equal(result.total, 2);
  assert.deepEqual(new Set(result.entries.map(e => e.resolutionAction)), new Set(["count", "note"]));
});
