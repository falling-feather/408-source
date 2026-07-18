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

test("members can update their own nickname and namespaced avatar file", () => {
  let state = domain.createInitialState();
  state = login(state, "openid-admin", domain.SUPER_ADMIN_NICKNAME).state;
  state = login(state, "openid-member", "ProfileMember").state;
  const member = domain.findUserByOpenid(state, "openid-member");
  const avatarUrl = `cloud://cloud1.example/lab-avatars/${member.id}/avatar.jpg`;

  state = mutate(state, "openid-member", "updateProfile", {
    nickname: "RenamedMember",
    avatarUrl,
  }).state;
  const updated = domain.findUserByOpenid(state, "openid-member");
  assert.equal(updated.nickname, "RenamedMember");
  assert.equal(updated.avatarUrl, avatarUrl);

  assert.throws(
    () => mutate(state, "openid-member", "updateProfile", {
      nickname: "RenamedMember",
      avatarUrl: "cloud://cloud1.example/lab-avatars/other-user/avatar.jpg",
    }),
    (error) => error.code === "VALIDATION_ERROR",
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
  assert.equal(snapshot.pointLedger.length, 1);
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

test("administrators can manage groups while group leaders manage only their group tasks", () => {
  let state = domain.createInitialState();
  state = login(state, "openid-admin", domain.SUPER_ADMIN_NICKNAME).state;
  state = login(state, "openid-leader", "组长候选人").state;
  state = login(state, "openid-member", "组员").state;
  state = login(state, "openid-outsider", "未分组成员").state;

  let result = mutate(state, "openid-admin", "createGroup", {
    name: "建模小组",
    description: "负责建模训练",
  });
  state = result.state;
  const groupId = result.result.groupId;

  state = mutate(state, "openid-leader", "applyToGroup", { groupId }).state;
  const application = state.groupApplications[0];
  state = mutate(state, "openid-admin", "reviewGroupApplication", {
    applicationId: application.id,
    reviewAction: "approve",
  }).state;
  const leader = domain.findUserByOpenid(state, "openid-leader");
  const member = domain.findUserByOpenid(state, "openid-member");

  state = mutate(state, "openid-admin", "assignGroupMember", {
    groupId,
    userId: member.id,
  }).state;
  state = mutate(state, "openid-admin", "setGroupLeader", {
    groupId,
    leaderId: leader.id,
  }).state;
  result = mutate(state, "openid-leader", "saveTask", {
    title: "完成模型初稿",
    description: "组内任务",
    dueDate: "2099-12-31",
    scope: "group",
    groupId,
  });
  state = result.state;

  const groupMemberSnapshot = domain.createSnapshot(state, "openid-member");
  const outsiderSnapshot = domain.createSnapshot(state, "openid-outsider");
  assert.equal(groupMemberSnapshot.groups[0].leaderName, "组长候选人");
  assert.equal(groupMemberSnapshot.tasks.length, 1);
  assert.equal(outsiderSnapshot.tasks.length, 0);
  assert.throws(
    () => mutate(state, "openid-outsider", "saveTask", {
      title: "越权任务",
      dueDate: "2099-12-31",
      scope: "group",
      groupId,
    }),
    (error) => error.code === "FORBIDDEN",
  );
  assert.throws(
    () => mutate(state, "openid-leader", "saveTask", {
      title: "越权计分任务",
      dueDate: "2099-12-31",
      scope: "group",
      groupId,
      points: 10,
    }),
    (error) => error.code === "FORBIDDEN",
  );
});

test("task completion rules support reading, material submission and approval", () => {
  let state = domain.createInitialState();
  state = login(state, "openid-admin", domain.SUPER_ADMIN_NICKNAME).state;
  state = login(state, "openid-member", "任务成员").state;
  const member = domain.findUserByOpenid(state, "openid-member");

  let result = mutate(state, "openid-admin", "saveTask", {
    title: "阅读实验室规范",
    description: "阅读后确认",
    dueDate: "2099-12-31",
    scope: "global",
    completionRule: "read",
  });
  state = result.state;
  const readTaskId = result.result.taskId;
  state = mutate(state, "openid-member", "confirmTaskRead", {
    taskId: readTaskId,
  }).state;
  assert.equal(
    state.taskCompletions.find((item) => item.taskId === readTaskId).status,
    "completed",
  );

  result = mutate(state, "openid-admin", "saveTask", {
    title: "提交周报",
    dueDate: "2099-12-31",
    scope: "global",
    completionRule: "submission",
    submissionRequirements: "提交 PDF 周报",
  });
  state = result.state;
  const submissionTaskId = result.result.taskId;
  state = mutate(state, "openid-member", "submitTask", {
    taskId: submissionTaskId,
    materials: [{
      fileName: "周报.pdf",
      fileSize: 1024,
      fileId: `cloud://env/lab-task-submissions/${member.id}/task-weekly.pdf`,
      cloudPath: `lab-task-submissions/${member.id}/task-weekly.pdf`,
    }],
    note: "本周工作",
  }).state;
  assert.equal(
    state.taskCompletions.find((item) => item.taskId === submissionTaskId).status,
    "completed",
  );

  result = mutate(state, "openid-admin", "saveTask", {
    title: "提交审核材料",
    dueDate: "2099-12-31",
    scope: "global",
    completionRule: "review",
    submissionRequirements: "提交原始数据",
  });
  state = result.state;
  const reviewTaskId = result.result.taskId;
  state = mutate(state, "openid-member", "submitTask", {
    taskId: reviewTaskId,
    materials: [{
      fileName: "数据.zip",
      fileSize: 2048,
      fileId: `cloud://env/lab-task-submissions/${member.id}/task-data.zip`,
      cloudPath: `lab-task-submissions/${member.id}/task-data.zip`,
    }],
  }).state;
  assert.equal(
    state.taskCompletions.find((item) => item.taskId === reviewTaskId).status,
    "pending_review",
  );
  assert.equal(
    domain.getTaskSubmissions(state, "openid-admin", reviewTaskId)[0].userName,
    "任务成员",
  );
  state = mutate(state, "openid-admin", "reviewTaskSubmission", {
    taskId: reviewTaskId,
    userId: member.id,
    reviewAction: "approve",
    comment: "材料完整",
  }).state;
  const approved = state.taskCompletions.find(
    (item) => item.taskId === reviewTaskId,
  );
  assert.equal(approved.status, "completed");
  assert.equal(approved.reviewComment, "材料完整");

  const adminSnapshot = domain.createSnapshot(state, "openid-admin");
  const memberSnapshot = domain.createSnapshot(state, "openid-member");
  assert.equal(adminSnapshot.taskCompletions.length, 0);
  assert.equal(memberSnapshot.taskCompletions.length, 3);
});

test("changing a task completion rule clears incompatible completion records", () => {
  let state = domain.createInitialState();
  state = login(state, "openid-admin", domain.SUPER_ADMIN_NICKNAME).state;
  state = login(state, "openid-member", "规则成员").state;
  let result = mutate(state, "openid-admin", "saveTask", {
    title: "规则切换任务",
    dueDate: "2099-12-31",
    scope: "global",
    completionRule: "read",
  });
  state = result.state;
  const taskId = result.result.taskId;
  state = mutate(state, "openid-member", "confirmTaskRead", { taskId }).state;
  assert.equal(state.taskCompletions.length, 1);

  state = mutate(state, "openid-admin", "saveTask", {
    id: taskId,
    title: "规则切换任务",
    dueDate: "2099-12-31",
    completionRule: "review",
    submissionRequirements: "重新提交材料",
  }).state;
  assert.equal(state.taskCompletions.length, 0);
  assert.equal(state.tasks[0].completionRule, "review");
});

test("task points and administrator adjustments share one auditable ledger", () => {
  let state = domain.createInitialState();
  state = login(state, "openid-admin", domain.SUPER_ADMIN_NICKNAME).state;
  state = login(state, "openid-member", "积分成员").state;
  const member = domain.findUserByOpenid(state, "openid-member");

  let result = mutate(state, "openid-admin", "saveTask", {
    title: "计分阅读任务",
    dueDate: "2099-12-31",
    scope: "global",
    completionRule: "read",
    points: 5,
  });
  state = result.state;
  const taskId = result.result.taskId;
  state = mutate(state, "openid-member", "confirmTaskRead", { taskId }).state;
  assert.equal(domain.createSnapshot(state, "openid-member").users
    .find((user) => user.id === member.id).points, 5);

  state = mutate(state, "openid-admin", "saveTask", {
    id: taskId,
    title: "计分阅读任务",
    dueDate: "2099-12-31",
    completionRule: "read",
    points: 3,
  }).state;
  assert.deepEqual(
    state.pointLedger.filter((entry) => entry.taskId === taskId).map((entry) => entry.amount),
    [5, -2],
  );

  state = mutate(state, "openid-admin", "adjustUserPoints", {
    userId: member.id,
    amount: 4,
    reason: "协助维护实验设备",
  }).state;
  state = mutate(state, "openid-admin", "adjustUserPoints", {
    userId: member.id,
    amount: -1,
    reason: "历史记录纠错",
  }).state;
  const snapshot = domain.createSnapshot(state, "openid-member");
  assert.equal(snapshot.users.find((user) => user.id === member.id).points, 6);
  assert.deepEqual(
    snapshot.pointLedger.slice(-2).map((entry) => entry.sourceType),
    ["manual_adjustment", "manual_adjustment"],
  );
  assert.throws(
    () => mutate(state, "openid-member", "adjustUserPoints", {
      userId: member.id,
      amount: 1,
      reason: "越权操作",
    }),
    (error) => error.code === "FORBIDDEN",
  );
});

test("past-due automatic tasks persist completions and award task points", () => {
  let state = domain.createInitialState();
  state = login(state, "openid-admin", domain.SUPER_ADMIN_NICKNAME).state;
  state = login(state, "openid-member", "自动任务成员").state;
  const member = domain.findUserByOpenid(state, "openid-member");
  const result = mutate(state, "openid-admin", "saveTask", {
    title: "自动计分任务",
    dueDate: "2099-12-31",
    scope: "global",
    completionRule: "auto",
    autoCompleteAt: "2090-01-01T00:00:00.000Z",
    points: 2,
  });
  state = result.state;
  const taskId = result.result.taskId;
  domain.settleAutomaticTasks(state, "2100-01-01T00:00:00.000Z");
  const completion = state.taskCompletions.find(
    (item) => item.taskId === taskId && item.userId === member.id,
  );
  assert.equal(completion.status, "completed");
  assert.equal(completion.awardedPoints, 2);
  assert.equal(
    domain.createSnapshot(state, "openid-member").users
      .find((user) => user.id === member.id).points,
    2,
  );
});

test("administrator deletion cascades competition projects and point records", () => {
  let state = domain.createInitialState();
  state = login(state, "openid-admin", domain.SUPER_ADMIN_NICKNAME).state;
  let result = mutate(state, "openid-admin", "saveCompetition", {
    title: "可删除竞赛",
    level: "C",
    startDate: "2099-01-01",
    endDate: "2099-12-31",
    participationMode: "individual",
    totalPoints: 1,
    stages: [{ id: "submit", name: "提交", weight: 1 }],
  });
  state = result.state;
  const competitionId = result.result.competitionId;
  state = mutate(state, "openid-admin", "joinCompetitionIndividually", {
    competitionId,
  }).state;
  const projectId = state.projects[0].id;
  state = mutate(state, "openid-admin", "submitStage", {
    projectId,
    stageId: "submit",
    material: { note: "材料" },
  }).state;
  state = mutate(state, "openid-admin", "reviewStage", {
    projectId,
    stageId: "submit",
    reviewAction: "approve",
    comment: "通过",
  }).state;
  assert.equal(state.pointLedger.length, 1);

  const impact = domain.competitionDeletionImpact(state, "openid-admin", {
    competitionId,
  });
  assert.equal(impact.totalPointsRemoved, 1);
  assert.equal(impact.affectedUserCount, 1);
  assert.throws(
    () => mutate(state, "openid-admin", "deleteCompetition", { competitionId }),
    (error) => error.code === "CONFIRMATION_REQUIRED",
  );
  state = mutate(state, "openid-admin", "deleteCompetition", {
    competitionId,
    confirmed: true,
  }).state;
  assert.equal(state.competitions.length, 0);
  assert.equal(state.projects.length, 0);
  assert.equal(state.pointLedger.length, 0);
});

test("unbound WeChat identities receive only a public browse snapshot", () => {
  let state = domain.createInitialState();
  state = login(state, "openid-admin", domain.SUPER_ADMIN_NICKNAME).state;
  state = mutate(state, "openid-admin", "saveCompetition", {
    title: "公开浏览竞赛",
    level: "A",
    startDate: "2099-01-01",
    endDate: "2099-12-31",
    participationMode: "individual",
    totalPoints: 1,
    stages: [{ id: "submit", name: "提交", weight: 1 }],
  }).state;

  const session = domain.getSession(state, "openid-visitor");
  assert.equal(session.needsProfile, true);
  assert.equal(session.snapshot.currentUserId, "");
  assert.equal(session.snapshot.competitions.length, 1);
  assert.equal(session.snapshot.projects.length, 0);
  assert.deepEqual(session.snapshot.pointLedger, []);
});

test("attendance rules apply together and cap records at the configured end time", () => {
  let state = domain.createInitialState();
  state = login(state, "openid-admin", domain.SUPER_ADMIN_NICKNAME).state;
  state = login(state, "openid-member", "打卡成员").state;
  state = mutate(state, "openid-admin", "saveAttendanceRule", {
    name: "全天测试规则",
    scope: "global",
    latitude: "",
    longitude: "",
    radiusMeters: 100,
    weekdays: [0, 1, 2, 3, 4, 5, 6],
    timeSlots: [{
      id: "slot-all-day",
      name: "全天",
      startTime: "00:00",
      endTime: "23:59",
      flexMinutes: 0,
    }],
  }).state;
  state = mutate(state, "openid-member", "clockIn", {
    latitude: 30.123,
    longitude: 120.456,
    accuracy: 12,
  }).state;
  const member = domain.findUserByOpenid(state, "openid-member");
  const snapshot = domain.createSnapshot(state, "openid-member");
  assert.equal(snapshot.attendance.currentUser.active, true);
  assert.equal(state.attendanceRecords.length, 1);
  assert.equal(state.attendanceRecords[0].userId, member.id);

  state = mutate(state, "openid-member", "clockOut", {}).state;
  assert.equal(state.attendanceRecords[0].status, "completed");
  assert.ok(Number(state.attendanceRecords[0].scheduledEndAt) > 0);

  state = mutate(state, "openid-member", "clockIn", {}).state;
  assert.equal(state.attendanceRecords.length, 2);
  assert.equal(state.attendanceRecords[1].slotId, "slot-all-day");
  assert.equal(
    domain.createSnapshot(state, "openid-member").attendance.currentUser.todaySessionCount,
    2,
  );
});

test("admins can clear only active attendance records while preserving completed history", () => {
  let state = domain.createInitialState();
  state = login(state, "openid-admin", domain.SUPER_ADMIN_NICKNAME).state;
  state = login(state, "openid-member-a", "曾昊").state;
  state = login(state, "openid-member-b", "陈果轩").state;
  const memberA = domain.findUserByOpenid(state, "openid-member-a");
  const memberB = domain.findUserByOpenid(state, "openid-member-b");
  state.attendanceRecords = [
    { id: "active-a", userId: memberA.id, status: "active", checkInAt: "2026-07-15T04:00:00.000Z" },
    { id: "completed-b", userId: memberB.id, status: "completed", checkInAt: "2026-07-15T03:00:00.000Z", checkOutAt: "2026-07-15T10:00:00.000Z" },
    { id: "active-b", userId: memberB.id, status: "active", checkInAt: "2026-07-15T10:01:00.000Z" },
  ];

  const mutation = mutate(state, "openid-admin", "resetActiveAttendanceRecords", {
    userIds: [memberA.id, memberB.id],
  });
  state = mutation.state;

  assert.equal(mutation.result.removedCount, 2);
  assert.deepEqual(state.attendanceRecords.map((record) => record.id), ["completed-b"]);
  assert.equal(domain.createSnapshot(state, "openid-member-a").attendance.currentUser.active, false);
  assert.equal(domain.createSnapshot(state, "openid-member-b").attendance.currentUser.active, false);
  assert.equal(
    state.auditLogs.filter((log) => log.action === "reset_active_attendance").length,
    2,
  );
});

test("active attendance is deleted only after the configured end plus flex time", () => {
  const state = domain.createInitialState();
  const scheduledEndAt = new Date("2026-07-15T14:00:00.000Z").getTime();
  state.attendanceRules = [{
    id: "rule-night",
    flexMinutes: 60,
    timeSlots: [{ id: "slot-night", flexMinutes: 60 }],
  }];
  state.attendanceRecords = [
    {
      id: "active-night",
      userId: "user-a",
      ruleId: "rule-night",
      slotId: "slot-night",
      status: "active",
      checkInAt: "2026-07-15T12:00:00.000Z",
      scheduledEndAt,
    },
    {
      id: "completed-night",
      userId: "user-a",
      ruleId: "rule-night",
      slotId: "slot-night",
      status: "completed",
      checkInAt: "2026-07-14T12:00:00.000Z",
      checkOutAt: "2026-07-14T14:00:00.000Z",
      scheduledEndAt: new Date("2026-07-14T14:00:00.000Z").getTime(),
    },
  ];

  const beforeDeadline = domain.cleanupActiveAttendanceRecords(state, {
    referenceTime: "2026-07-15T14:59:59.000Z",
  });
  assert.equal(beforeDeadline.removedCount, 0);
  assert.equal(
    state.attendanceRecords.find((record) => record.id === "active-night").cleanupAt,
    scheduledEndAt + 60 * 60 * 1000,
  );

  const atDeadline = domain.cleanupActiveAttendanceRecords(state, {
    referenceTime: "2026-07-15T15:00:00.000Z",
  });
  assert.equal(atDeadline.removedCount, 1);
  assert.deepEqual(
    state.attendanceRecords.map((record) => record.id),
    ["completed-night"],
  );
  assert.equal(
    state.attendanceRecords.some((record) => record.status === "auto_completed"),
    false,
  );
});

test("one-time attendance migration purges every active record and keeps signed-out history", () => {
  const state = domain.createInitialState();
  state.attendanceRecords = [
    {
      id: "future-active-a",
      userId: "user-a",
      status: "active",
      scheduledEndAt: new Date("2099-01-01T00:00:00.000Z").getTime(),
      flexMinutes: 60,
    },
    {
      id: "future-active-b",
      userId: "user-b",
      status: "active",
      scheduledEndAt: new Date("2099-01-01T00:00:00.000Z").getTime(),
      flexMinutes: 0,
    },
    {
      id: "completed-a",
      userId: "user-a",
      status: "completed",
      checkInAt: "2026-07-15T01:00:00.000Z",
      checkOutAt: "2026-07-15T02:00:00.000Z",
    },
  ];

  const result = domain.cleanupActiveAttendanceRecords(state, {
    referenceTime: "2026-07-16T00:00:00.000Z",
    purgeAllActive: true,
  });

  assert.equal(result.removedCount, 2);
  assert.deepEqual(result.affectedUserIds.sort(), ["user-a", "user-b"]);
  assert.deepEqual(state.attendanceRecords.map((record) => record.id), ["completed-a"]);
  assert.equal(
    state.auditLogs.filter((log) => log.action === "purge_all_active_attendance").length,
    1,
  );
});
