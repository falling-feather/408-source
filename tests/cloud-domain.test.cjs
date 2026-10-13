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
  const mutation = mutate(state, openid, "login", { nickname });
  const user = domain.findUserByOpenid(mutation.state, openid);
  // 既有业务测试默认使用已通过准入的实验室成员；准入流程另有独立测试。
  if (user && user.status === "pending") user.status = "active";
  return mutation;
}

test("new WeChat identities wait for administrator approval", () => {
  let state = domain.createInitialState();
  state = login(state, "openid-admin", domain.SUPER_ADMIN_NICKNAME).state;
  const mutation = mutate(state, "openid-applicant", "login", {
    nickname: "待审核成员",
  });
  state = mutation.state;
  const applicant = domain.findUserByOpenid(state, "openid-applicant");
  assert.equal(applicant.status, "pending");
  assert.equal(domain.getSession(state, "openid-applicant").needsApproval, true);
  assert.throws(
    () => mutate(state, "openid-applicant", "joinCompetitionIndividually", {
      competitionId: "missing",
    }),
    (error) => error.code === "MEMBERSHIP_PENDING",
  );
  state = mutate(state, "openid-admin", "setUserStatus", {
    targetUserId: applicant.id,
    status: "active",
    reason: "名单核验通过",
  }).state;
  assert.equal(domain.findUserByOpenid(state, "openid-applicant").status, "active");
});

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

test("orphan upload cleanup only accepts unreferenced files owned by the caller", () => {
  let state = domain.createInitialState();
  state = login(state, "openid-admin", domain.SUPER_ADMIN_NICKNAME).state;
  state = login(state, "openid-member", "上传成员").state;
  const member = domain.findUserByOpenid(state, "openid-member");
  const cloudPath = `lab-task-submissions/${member.id}/orphan.pdf`;
  const fileId = `cloud://env/${cloudPath}`;
  assert.deepEqual(
    domain.getOrphanUploadFileIds(state, "openid-member", {
      files: [{ fileId, cloudPath }],
    }),
    [fileId],
  );
  state.taskCompletions.push({
    id: "completion-referenced",
    taskId: "task-referenced",
    userId: member.id,
    status: "completed",
    materials: [{ fileId, cloudPath, fileName: "orphan.pdf", fileSize: 1 }],
  });
  assert.deepEqual(
    domain.getOrphanUploadFileIds(state, "openid-member", {
      files: [{ fileId, cloudPath }],
    }),
    [],
  );
  assert.throws(
    () => domain.getOrphanUploadFileIds(state, "openid-member", {
      files: [{
        fileId: "cloud://env/lab-task-submissions/another-user/file.pdf",
        cloudPath: "lab-task-submissions/another-user/file.pdf",
      }],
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
  const submittingMember = domain.findUserByOpenid(state, "openid-member");
  state = mutate(state, "openid-member", "submitStage", {
    projectId,
    stageId: "application",
    material: {
      fileName: "application.pdf",
      fileSize: 1024,
      fileId: `cloud://env/lab-submissions/${submittingMember.id}/application.pdf`,
      cloudPath: `lab-submissions/${submittingMember.id}/application.pdf`,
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
  assert.equal(snapshot.pointLedger.length, 0);
  assert.equal(domain.getPointLedger(state, "openid-member", {
    userId: member.id,
  }).entries.length, 1);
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

test("online stage submissions require a file even when a note is provided", () => {
  for (const submissionPolicy of [undefined, "material_required", "material_or_offline"]) {
    let state = domain.createInitialState();
    state = login(state, "openid-admin", domain.SUPER_ADMIN_NICKNAME).state;
    state = login(state, "openid-member", "材料校验成员").state;
    const member = domain.findUserByOpenid(state, "openid-member");
    const created = mutate(state, "openid-admin", "saveCompetition", {
      title: "材料校验比赛",
      startDate: "2026-01-01",
      endDate: "2099-12-31",
      participationMode: "individual",
      totalPoints: 1,
      stages: [{ id: "required-file", name: "提交材料", weight: 1, submissionPolicy }],
    });
    const joined = mutate(created.state, "openid-member", "joinCompetitionIndividually", {
      competitionId: created.result.competitionId,
    });
    state = joined.state;
    const projectId = joined.result.projectId;
    const submit = (material) => mutate(state, "openid-member", "submitStage", {
      projectId,
      stageId: "required-file",
      material,
    });
    for (const material of [{}, { note: "仅有完成说明" }, { fileName: "result.pdf", note: "尚未上传" }]) {
      assert.throws(() => submit(material), (error) => error.code === "VALIDATION_ERROR");
      assert.equal(state.projects[0].stageStates[0].status, "pending");
      assert.equal(state.projects[0].stageStates[0].material, null);
      assert.equal(state.pointLedger.length, 0);
    }
    const cloudPath = `lab-submissions/${member.id}/result.pdf`;
    submit({ fileName: "result.pdf", fileSize: 1024, fileId: `cloud://env/${cloudPath}`, cloudPath });
    assert.equal(state.projects[0].stageStates[0].status, "submitted");
    assert.equal(state.projects[0].stageStates[0].material.fileId, `cloud://env/${cloudPath}`);
  }
});

test("competition node edits reclaim removed materials and refresh ledger labels", () => {
  let state = domain.createInitialState();
  state = login(state, "openid-admin", domain.SUPER_ADMIN_NICKNAME).state;
  state = login(state, "openid-member", "节点编辑成员").state;
  const member = domain.findUserByOpenid(state, "openid-member");
  let result = mutate(state, "openid-admin", "saveCompetition", {
    title: "节点编辑前名称",
    level: "A",
    startDate: "2099-01-01",
    endDate: "2099-12-31",
    participationMode: "individual",
    totalPoints: 2,
    stages: [
      { id: "draft", name: "初稿", weight: 1 },
      { id: "final", name: "终稿", weight: 1 },
    ],
  });
  state = result.state;
  const competitionId = result.result.competitionId;
  result = mutate(state, "openid-member", "joinCompetitionIndividually", {
    competitionId,
  });
  state = result.state;
  const projectId = result.result.projectId;
  const fileId = `cloud://env/lab-submissions/${member.id}/draft.pdf`;
  state = mutate(state, "openid-member", "submitStage", {
    projectId,
    stageId: "draft",
    material: {
      fileName: "draft.pdf",
      fileSize: 1024,
      fileId,
      cloudPath: `lab-submissions/${member.id}/draft.pdf`,
    },
  }).state;
  result = mutate(state, "openid-admin", "saveCompetition", {
    id: competitionId,
    title: "节点编辑后名称",
    level: "A",
    startDate: "2099-01-01",
    endDate: "2099-12-31",
    participationMode: "individual",
    totalPoints: 2,
    stages: [{ id: "final", name: "最终成果", weight: 2 }],
  });
  state = result.state;
  assert.deepEqual(result.result.fileIdsToDelete, [fileId]);
  assert.equal(state.projects[0].stageStates.length, 1);

  state = mutate(state, "openid-member", "submitStage", {
    projectId,
    stageId: "final",
    material: {
      fileName: "final.pdf",
      fileSize: 1024,
      fileId: `cloud://env/lab-submissions/${member.id}/final.pdf`,
      cloudPath: `lab-submissions/${member.id}/final.pdf`,
    },
  }).state;
  state = mutate(state, "openid-admin", "reviewStage", {
    projectId,
    stageId: "final",
    reviewAction: "approve",
    comment: "通过",
  }).state;
  result = mutate(state, "openid-admin", "saveCompetition", {
    id: competitionId,
    title: "最终比赛名称",
    level: "A",
    startDate: "2099-01-01",
    endDate: "2099-12-31",
    participationMode: "individual",
    totalPoints: 2,
    stages: [{ id: "final", name: "归档成果", weight: 2 }],
  });
  assert.equal(result.state.pointLedger[0].source, "最终比赛名称");
  assert.match(result.state.pointLedger[0].detail, /归档成果/);
});

test("competition edits cannot invalidate existing participation or approved stage order", () => {
  let state = domain.createInitialState();
  state = login(state, "openid-super", domain.SUPER_ADMIN_NICKNAME).state;
  state = login(state, "openid-admin", "流程管理员").state;
  state = mutate(state, "openid-super", "setUserRole", {
    targetUserId: domain.findUserByOpenid(state, "openid-admin").id,
    role: domain.ROLES.ADMIN,
  }).state;
  const member = login(state, "openid-member", "流程成员");
  state = member.state;
  const memberUser = domain.findUserByOpenid(state, "openid-member");
  const competition = mutate(state, "openid-admin", "saveCompetition", {
    title: "流程保护竞赛",
    level: "A",
    startDate: "2099-01-01",
    endDate: "2099-12-31",
    participationMode: "individual",
    stages: [
      { id: "protected-a", name: "节点A", weight: 1 },
      { id: "protected-b", name: "节点B", weight: 1 },
    ],
    totalPoints: 2,
  });
  state = competition.state;
  const competitionId = competition.result.competitionId;
  let joined = mutate(state, "openid-member", "joinCompetitionIndividually", {
    competitionId,
  });
  state = joined.state;
  const projectId = joined.result.projectId;
  const fileId = `cloud://env/lab-submissions/${memberUser.id}/a.pdf`;
  state = mutate(state, "openid-member", "submitStage", {
    projectId,
    stageId: "protected-a",
    material: {
      fileId,
      cloudPath: `lab-submissions/${memberUser.id}/a.pdf`,
      fileName: "a.pdf",
      fileSize: 100,
    },
  }).state;
  state = mutate(state, "openid-admin", "reviewStage", {
    projectId,
    stageId: "protected-a",
    reviewAction: "approve",
    comment: "通过",
  }).state;

  const basePayload = {
    id: competitionId,
    title: "流程保护竞赛",
    level: "A",
    startDate: "2099-01-01",
    endDate: "2099-12-31",
    totalPoints: 2,
  };
  assert.throws(
    () => mutate(state, "openid-admin", "saveCompetition", Object.assign({}, basePayload, {
      participationMode: "team",
      stages: [
        { id: "protected-a", name: "节点A", weight: 1 },
        { id: "protected-b", name: "节点B", weight: 1 },
      ],
    })),
    (error) => error.code === "VALIDATION_ERROR" && error.message.includes("个人项目"),
  );
  assert.throws(
    () => mutate(state, "openid-admin", "saveCompetition", Object.assign({}, basePayload, {
      participationMode: "both",
      stages: [
        { id: "inserted-before", name: "前置节点", weight: 1 },
        { id: "protected-a", name: "节点A", weight: 1 },
      ],
    })),
    (error) => error.code === "VALIDATION_ERROR" && error.message.includes("节点顺序"),
  );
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

  assert.throws(
    () => mutate(state, "openid-admin", "deleteTask", { taskId }),
    (error) => error.code === "INVALID_TASK_STATUS",
  );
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
    domain.getPointLedger(state, "openid-member", { userId: member.id })
      .entries.filter((entry) => entry.sourceType === "manual_adjustment")
      .map((entry) => entry.sourceType),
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

test("point ledger details load on demand and remain scoped to the requested member", () => {
  let state = domain.createInitialState();
  state = login(state, "openid-admin", domain.SUPER_ADMIN_NICKNAME).state;
  state = login(state, "openid-first", "积分成员甲").state;
  state = login(state, "openid-second", "积分成员乙").state;
  const first = domain.findUserByOpenid(state, "openid-first");
  state = mutate(state, "openid-admin", "adjustUserPoints", {
    userId: first.id,
    amount: 3,
    reason: "测试奖励",
  }).state;
  const own = domain.getPointLedger(state, "openid-first", {
    userId: first.id,
  });
  assert.equal(own.total, 1);
  assert.equal(own.entries[0].amount, 3);
  assert.equal(domain.createSnapshot(state, "openid-admin").pointLedger.length, 0);
  assert.throws(
    () => domain.getPointLedger(state, "openid-second", { userId: first.id }),
    (error) => error.code === "FORBIDDEN",
  );
});

test("task closing preserves history while withdrawal reverses awarded points", () => {
  let state = domain.createInitialState();
  state = login(state, "openid-admin", domain.SUPER_ADMIN_NICKNAME).state;
  state = login(state, "openid-member", "生命周期成员").state;
  const member = domain.findUserByOpenid(state, "openid-member");

  let result = mutate(state, "openid-admin", "saveTask", {
    title: "生命周期任务",
    dueDate: "2099-12-31",
    scope: "global",
    completionRule: "read",
    points: 5,
  });
  state = result.state;
  const taskId = result.result.taskId;
  state = mutate(state, "openid-member", "confirmTaskRead", { taskId }).state;

  assert.throws(
    () => mutate(state, "openid-member", "changeTaskStatus", {
      taskId,
      status: "closed",
    }),
    (error) => error.code === "FORBIDDEN",
  );

  result = mutate(state, "openid-admin", "changeTaskStatus", {
    taskId,
    status: "closed",
  });
  state = result.state;
  assert.equal(state.tasks.find((task) => task.id === taskId).status, "closed");
  assert.equal(domain.createSnapshot(state, "openid-member").tasks.length, 1);
  assert.equal(
    domain.createSnapshot(state, "openid-member").users
      .find((user) => user.id === member.id).points,
    5,
  );
  assert.throws(
    () => mutate(state, "openid-member", "confirmTaskRead", { taskId }),
    (error) => error.code === "INVALID_TASK_STATUS",
  );

  result = mutate(state, "openid-admin", "changeTaskStatus", {
    taskId,
    status: "withdrawn",
  });
  state = result.state;
  assert.equal(result.result.affectedUserCount, 1);
  assert.equal(result.result.reversedPoints, 5);
  assert.equal(domain.createSnapshot(state, "openid-member").tasks.length, 0);
  assert.equal(domain.createSnapshot(state, "openid-admin").tasks[0].status, "withdrawn");
  assert.equal(
    domain.createSnapshot(state, "openid-member").users
      .find((user) => user.id === member.id).points,
    0,
  );
  assert.deepEqual(
    state.pointLedger.filter((entry) => entry.taskId === taskId).map((entry) => entry.amount),
    [5, -5],
  );
  assert.equal(domain.getTaskSubmissions(state, "openid-admin", taskId).length, 1);

  assert.throws(
    () => mutate(state, "openid-member", "deleteTask", { taskId }),
    (error) => error.code === "FORBIDDEN",
  );
  result = mutate(state, "openid-admin", "deleteTask", { taskId });
  state = result.state;
  assert.equal(result.result.affectedUserCount, 1);
  assert.equal(result.result.completionRecordCount, 1);
  assert.equal(result.result.pointLedgerRecordCount, 2);
  assert.equal(state.tasks.some((task) => task.id === taskId), false);
  assert.equal(
    state.taskCompletions.some((completion) => completion.taskId === taskId),
    false,
  );
  assert.equal(state.pointLedger.some((entry) => entry.taskId === taskId), false);
  assert.equal(
    state.auditLogs.some(
      (entry) => entry.targetType === "task" && entry.targetId === taskId,
    ),
    true,
  );
  assert.equal(
    state.auditLogs.some((entry) =>
      entry.action === "delete_task_permanently" && entry.targetId === taskId),
    true,
  );
  assert.equal(domain.createSnapshot(state, "openid-admin").tasks.length, 0);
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
    material: {
      fileName: "result.pdf",
      fileSize: 1024,
      fileId: `cloud://env/lab-submissions/${domain.findUserByOpenid(state, "openid-admin").id}/result.pdf`,
      cloudPath: `lab-submissions/${domain.findUserByOpenid(state, "openid-admin").id}/result.pdf`,
      note: "材料",
    },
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
  state = mutate(state, "openid-admin", "saveTask", {
    title: "公开任务预览",
    description: "访客只能看到展示字段",
    dueDate: "2099-12-31",
    scope: "global",
    completionRule: "read",
    points: 1,
  }).state;

  const session = domain.getSession(state, "openid-visitor");
  assert.equal(session.needsProfile, true);
  assert.equal(session.snapshot.currentUserId, "");
  assert.equal(session.snapshot.competitions.length, 1);
  assert.equal(session.snapshot.competitions[0].stages[0].name, "提交");
  assert.equal(session.snapshot.projects.length, 0);
  assert.deepEqual(session.snapshot.pointLedger, []);
  assert.deepEqual(session.snapshot.users, []);
  assert.deepEqual(session.snapshot.participations, []);
  assert.deepEqual(session.snapshot.attendance.leaderboard, []);
  assert.equal(session.snapshot.tasks.length, 1);
  assert.equal(session.snapshot.tasks[0].description, "访客只能看到展示字段");
  assert.equal("recipientIds" in session.snapshot.tasks[0], false);
  assert.equal("createdBy" in session.snapshot.tasks[0], false);
});

test("authenticated snapshots retain the legacy attendance leaderboard for V0.6 clients", () => {
  let state = domain.createInitialState();
  state = login(state, "openid-admin", domain.SUPER_ADMIN_NICKNAME).state;
  state = login(state, "openid-member", "兼容测试成员").state;
  const member = domain.findUserByOpenid(state, "openid-member");
  member.status = "active";
  state.attendanceRecords.push({
    id: "legacy-leaderboard-session",
    sessionId: "legacy-leaderboard-session",
    userId: member.id,
    date: "2026-09-01",
    status: "completed",
    checkInAt: "2026-09-01T01:00:00.000Z",
    checkOutAt: "2026-09-01T03:00:00.000Z",
  });

  const snapshot = domain.createSnapshot(state, "openid-admin");
  const row = snapshot.attendance.leaderboard.find(
    (item) => item.userId === member.id,
  );
  assert.equal(row.totalMinutes, 120);
  assert.equal(row.todayMinutes, 0);
  assert.deepEqual(domain.createPublicSnapshot(state).attendance.leaderboard, []);
});

test("administrators can permanently remove an empty pending identity only", () => {
  let state = domain.createInitialState();
  state = login(state, "openid-admin", domain.SUPER_ADMIN_NICKNAME).state;
  state = mutate(state, "openid-pending", "login", {
    nickname: "临时待审核账号",
  }).state;
  const pending = domain.findUserByOpenid(state, "openid-pending");
  const result = mutate(state, "openid-admin", "deletePendingUser", {
    targetUserId: pending.id,
    confirmed: true,
  });
  state = result.state;
  assert.equal(domain.findUserByOpenid(state, "openid-pending"), undefined);
  assert.equal(
    state.auditLogs.some((item) =>
      item.action === "delete_pending_user" && item.targetId === pending.id),
    true,
  );

  state = mutate(state, "openid-pending-with-data", "login", {
    nickname: "有数据的待审核账号",
  }).state;
  const referenced = domain.findUserByOpenid(state, "openid-pending-with-data");
  state.attendanceRecords.push({
    id: "unexpected-pending-record",
    sessionId: "unexpected-pending-record",
    userId: referenced.id,
    date: "2026-09-01",
    status: "completed",
    checkInAt: "2026-09-01T01:00:00.000Z",
    checkOutAt: "2026-09-01T02:00:00.000Z",
  });
  assert.throws(
    () => mutate(state, "openid-admin", "deletePendingUser", {
      targetUserId: referenced.id,
      confirmed: true,
    }),
    (error) => error.code === "INVALID_STATE",
  );
});

test("member snapshots hide internal recipient, status and project identifiers", () => {
  let state = domain.createInitialState();
  state = login(state, "openid-admin", domain.SUPER_ADMIN_NICKNAME).state;
  state = login(state, "openid-member", "隐私成员").state;
  state = login(state, "openid-viewer", "隐私旁观者").state;
  const member = domain.findUserByOpenid(state, "openid-member");
  member.statusReason = "仅管理员可见的内部备注";
  member.statusUpdatedBy = domain.findUserByOpenid(state, "openid-admin").id;
  state = mutate(state, "openid-admin", "saveTask", {
    title: "内部受众冻结任务",
    dueDate: "2099-12-31",
    scope: "global",
    completionRule: "read",
  }).state;
  let result = mutate(state, "openid-admin", "saveCompetition", {
    title: "参与摘要脱敏测试",
    level: "A",
    startDate: "2099-01-01",
    endDate: "2099-12-31",
    participationMode: "individual",
    totalPoints: 1,
    stages: [{ id: "done", name: "完成", weight: 1 }],
  });
  state = result.state;
  state = mutate(state, "openid-member", "joinCompetitionIndividually", {
    competitionId: result.result.competitionId,
  }).state;

  const memberSnapshot = domain.createSnapshot(state, "openid-viewer");
  assert.equal("recipientIds" in memberSnapshot.tasks[0], false);
  const visibleMember = memberSnapshot.users.find((item) => item.id === member.id);
  assert.equal("statusReason" in visibleMember, false);
  assert.equal("statusUpdatedBy" in visibleMember, false);
  assert.equal("projectId" in memberSnapshot.participations[0], false);
  const adminSnapshot = domain.createSnapshot(state, "openid-admin");
  assert.equal(
    adminSnapshot.users.find((item) => item.id === member.id).statusReason,
    "仅管理员可见的内部备注",
  );
});

test("administrators and group leaders publish scoped notices with read receipts", () => {
  let state = domain.createInitialState();
  state = login(state, "openid-admin", domain.SUPER_ADMIN_NICKNAME).state;
  state = login(state, "openid-leader", "通知组长").state;
  state = login(state, "openid-member", "通知成员").state;
  const leader = domain.findUserByOpenid(state, "openid-leader");
  const member = domain.findUserByOpenid(state, "openid-member");
  let result = mutate(state, "openid-admin", "createGroup", {
    name: "通知测试组",
    description: "测试范围",
  });
  state = result.state;
  const groupId = result.result.groupId;
  state = mutate(state, "openid-admin", "assignGroupMember", {
    groupId,
    userId: leader.id,
  }).state;
  state = mutate(state, "openid-admin", "assignGroupMember", {
    groupId,
    userId: member.id,
  }).state;
  state = mutate(state, "openid-admin", "setGroupLeader", {
    groupId,
    leaderId: leader.id,
  }).state;
  result = mutate(state, "openid-admin", "saveNotice", {
    title: "全体开会",
    content: "周五下午三点开会",
    scope: "global",
    priority: "important",
    publishAt: "2099-01-01T00:00:00.000Z",
    publish: true,
  });
  state = result.state;
  assert.equal(new Date(state.notices[0].publishAt).getTime() < Date.now() + 5000, true);
  assert.equal(result.result.recipientCount, 3);
  assert.equal(result.result.notifications.length, 2);
  assert.equal(
    result.result.notifications.every((item) => item.kind === "notice" && item.openid),
    true,
  );
  assert.throws(
    () => mutate(state, "openid-admin", "saveNotice", {
      id: result.result.noticeId,
      title: "全体开会",
      content: "周五下午三点开会",
      scope: "global",
      publish: false,
    }),
    (error) => error.code === "INVALID_STATE",
  );
  let snapshot = domain.createSnapshot(state, "openid-member");
  assert.equal(snapshot.notices.length, 1);
  assert.equal(snapshot.unreadNoticeCount, 1);
  assert.equal("recipientIds" in snapshot.notices[0], false);
  state = mutate(state, "openid-member", "markNoticeRead", {
    noticeId: result.result.noticeId,
  }).state;
  assert.equal(domain.createSnapshot(state, "openid-member").unreadNoticeCount, 0);
  state.noticeReceipts = state.noticeReceipts.filter((item) =>
    !(item.noticeId === result.result.noticeId && item.userId === member.id));
  state = mutate(state, "openid-member", "markNoticeRead", {
    noticeId: result.result.noticeId,
  }).state;
  assert.equal(
    state.noticeReceipts.some((item) =>
      item.noticeId === result.result.noticeId && item.userId === member.id && item.readAt),
    true,
  );
  state = mutate(state, "openid-admin", "saveNotice", {
    id: result.result.noticeId,
    title: "全体开会（时间更新）",
    content: "周五下午四点开会",
    scope: "global",
    priority: "important",
    publish: true,
  }).state;
  assert.equal(domain.createSnapshot(state, "openid-member").unreadNoticeCount, 1);

  result = mutate(state, "openid-leader", "saveNotice", {
    title: "组内训练",
    content: "今晚完成练习",
    scope: "group",
    groupId,
    publish: true,
  });
  state = result.state;
  assert.equal(result.result.recipientCount, 2);
  const groupNoticeId = result.result.noticeId;
  result = mutate(state, "openid-admin", "saveNotice", {
    title: "指定成员通知",
    content: "仅通知一名成员",
    scope: "users",
    targetUserIds: [member.id],
    publish: true,
    attachments: [],
  });
  state = result.state;
  assert.equal(result.result.recipientCount, 1);
  assert.equal(result.result.notifications.length, 1);
  assert.equal(
    domain.createSnapshot(state, "openid-member").notices.some(
      (item) => item.id === result.result.noticeId,
    ),
    true,
  );
  assert.equal(
    domain.createSnapshot(state, "openid-leader").notices.some(
      (item) => item.id === result.result.noticeId,
    ),
    false,
  );
  assert.throws(
    () => mutate(state, "openid-admin", "saveNotice", {
      title: "不安全附件",
      content: "当前版本不允许任意文件 ID",
      scope: "global",
      publish: true,
      attachments: [{
        fileId: "cloud://env/foreign/file.pdf",
        fileName: "file.pdf",
        fileSize: 100,
      }],
    }),
    (error) => error.code === "UNSUPPORTED_FEATURE",
  );
  assert.throws(
    () => mutate(state, "openid-member", "saveNotice", {
      title: "越权通知",
      content: "不应成功",
      scope: "global",
      publish: true,
    }),
    (error) => error.code === "FORBIDDEN",
  );
  state = mutate(state, "openid-admin", "setGroupLeader", {
    groupId,
    leaderId: member.id,
  }).state;
  state = mutate(state, "openid-member", "revokeNotice", {
    noticeId: groupNoticeId,
  }).state;
  assert.equal(
    state.notices.find((notice) => notice.id === groupNoticeId).status,
    "revoked",
  );
});

test("members may request offline completion when a stage policy allows it", () => {
  let state = domain.createInitialState();
  state = login(state, "openid-admin", domain.SUPER_ADMIN_NICKNAME).state;
  state = login(state, "openid-member", "线下完成成员").state;
  let result = mutate(state, "openid-admin", "saveCompetition", {
    title: "线下研讨竞赛",
    level: "B",
    startDate: "2026-01-01",
    endDate: "2099-12-31",
    participationMode: "individual",
    totalPoints: 2,
    stages: [{
      id: "analysis",
      name: "灵感分析",
      weight: 2,
      submissionPolicy: "material_or_offline",
      instructions: "可在线下研讨后申请确认",
    }],
  });
  state = result.state;
  const competitionId = result.result.competitionId;
  result = mutate(state, "openid-member", "joinCompetitionIndividually", {
    competitionId,
  });
  state = result.state;
  const projectId = result.result.projectId;
  state = mutate(state, "openid-member", "requestStageOfflineApproval", {
    projectId,
    stageId: "analysis",
    reason: "已于线下完成集体讨论并形成结论",
  }).state;
  let project = state.projects.find((item) => item.id === projectId);
  assert.equal(project.stageStates[0].submissionType, "offline_request");
  state = mutate(state, "openid-admin", "reviewStage", {
    projectId,
    stageId: "analysis",
    reviewAction: "approve",
    comment: "线下成果已核验",
  }).state;
  project = state.projects.find((item) => item.id === projectId);
  assert.equal(project.stageStates[0].completionBasis, "offline_approval");
  assert.equal(state.pointLedger[0].completionBasis, "offline_approval");
});

test("task publication freezes recipients and can create auditable recurring occurrences", () => {
  let state = domain.createInitialState();
  state = login(state, "openid-admin", domain.SUPER_ADMIN_NICKNAME).state;
  state = login(state, "openid-existing", "既有成员").state;
  let result = mutate(state, "openid-admin", "saveTask", {
    title: "每周例会",
    description: "按周确认",
    dueDate: "2026-09-01",
    scope: "global",
    completionRule: "read",
    points: 1,
    recurrence: "weekly",
    occurrenceCount: 3,
  });
  state = result.state;
  assert.equal(result.result.taskIds.length, 3);
  assert.deepEqual(
    state.tasks.filter((task) => task.seriesId).map((task) => task.dueDate).sort(),
    ["2026-09-01", "2026-09-08", "2026-09-15"],
  );
  result = mutate(state, "openid-admin", "createGroup", {
    name: "空组冻结测试",
    description: "发布时没有接收成员",
  });
  state = result.state;
  const emptyGroupId = result.result.groupId;
  state = mutate(state, "openid-admin", "saveTask", {
    title: "空组历史任务",
    dueDate: "2026-09-01",
    scope: "group",
    groupId: emptyGroupId,
    completionRule: "read",
  }).state;
  assert.deepEqual(
    state.tasks.find((task) => task.title === "空组历史任务").recipientIds,
    [],
  );
  state = login(state, "openid-late", "后加入成员").state;
  const lateMember = domain.findUserByOpenid(state, "openid-late");
  state = mutate(state, "openid-admin", "assignGroupMember", {
    groupId: emptyGroupId,
    userId: lateMember.id,
  }).state;
  assert.equal(domain.createSnapshot(state, "openid-late").tasks.length, 0);
  assert.equal(domain.createSnapshot(state, "openid-existing").tasks.length, 3);
});

test("administrators can adjust project members and reconcile approved-stage points", () => {
  let state = domain.createInitialState();
  state = login(state, "openid-admin", domain.SUPER_ADMIN_NICKNAME).state;
  state = login(state, "openid-first", "项目原成员").state;
  state = login(state, "openid-added", "项目新增成员").state;
  const first = domain.findUserByOpenid(state, "openid-first");
  const added = domain.findUserByOpenid(state, "openid-added");
  let result = mutate(state, "openid-admin", "saveCompetition", {
    title: "成员调整测试",
    level: "A",
    startDate: "2026-01-01",
    endDate: "2099-12-31",
    participationMode: "both",
    totalPoints: 3,
    stages: [{ id: "done", name: "已完成节点", weight: 3 }],
  });
  state = result.state;
  result = mutate(state, "openid-first", "joinCompetitionIndividually", {
    competitionId: result.result.competitionId,
  });
  state = result.state;
  const projectId = result.result.projectId;
  state = mutate(state, "openid-admin", "forceProjectStage", {
    projectId,
    targetStageId: "__completed__",
  }).state;
  result = mutate(state, "openid-admin", "updateProjectMembers", {
    projectId,
    memberIds: [first.id, added.id],
    leaderId: first.id,
  });
  state = result.state;
  assert.equal(result.result.addedCount, 1);
  assert.equal(state.projects.find((item) => item.id === projectId).mode, "team");
  assert.equal(state.pointLedger.some((entry) =>
    entry.projectId === projectId && entry.userId === added.id && entry.amount === 3), true);
  assert.equal(domain.createSnapshot(state, "openid-added").unreadNoticeCount, 1);
});

test("attendance reports include daily adjustments and retain missing-clock-out anomalies", () => {
  let state = domain.createInitialState();
  state = login(state, "openid-admin", domain.SUPER_ADMIN_NICKNAME).state;
  state = login(state, "openid-member", "报表成员").state;
  const member = domain.findUserByOpenid(state, "openid-member");
  state.attendanceRecords.push({
    id: "completed-session",
    userId: member.id,
    date: "2026-08-30",
    status: "completed",
    checkInAt: "2026-08-30T01:00:00.000Z",
    checkOutAt: "2026-08-30T03:00:00.000Z",
    scheduledStartAt: new Date("2026-08-30T08:00:00+08:00").getTime(),
    scheduledEndAt: new Date("2026-08-30T18:00:00+08:00").getTime(),
  });
  state = mutate(state, "openid-admin", "adjustAttendance", {
    userId: member.id,
    date: "2026-08-30",
    minutes: 30,
    reason: "线下签到补录",
  }).state;
  const report = domain.getAttendanceReport(state, "openid-admin", {
    period: "custom",
    startDate: "2026-08-30",
    endDate: "2026-08-30",
    userId: member.id,
    includeDaily: true,
  });
  assert.equal(report.rows[0].totalMinutes, 150);
  assert.equal(report.rows[0].daily[0].minutes, 150);

  state.attendanceRecords.push({
    id: "expired-session",
    userId: member.id,
    date: "2026-08-30",
    status: "active",
    checkInAt: "2026-08-30T04:00:00.000Z",
    scheduledEndAt: new Date("2026-08-30T13:00:00+08:00").getTime(),
    cleanupAt: new Date("2026-08-30T14:00:00+08:00").getTime(),
    ruleName: "晚班",
    slotName: "测试时段",
  });
  domain.cleanupActiveAttendanceRecords(state, {
    referenceTime: "2026-08-30T15:00:00+08:00",
  });
  assert.equal(state.attendanceRecords.some((item) => item.id === "expired-session"), false);
  assert.equal(state.attendanceAnomalies.some((item) =>
    item.attendanceRecordId === "expired-session" && item.type === "missing_clock_out"), true);
  const history = domain.getAttendanceHistory(state, "openid-member", {
    startDate: "2026-08-30",
    endDate: "2026-08-30",
  });
  assert.equal(history.adjustments[0].creatorName, domain.SUPER_ADMIN_NICKNAME);
  assert.equal(history.adjustments[0].createdBy, undefined);
  assert.equal(history.records[0].userId, undefined);
  assert.equal(history.anomalies[0].userId, undefined);
  assert.equal(history.anomalies[0].attendanceRecordId, undefined);
});

test("attendance reports merge overlapping rules once and omit daily cells when not requested", () => {
  let state = domain.createInitialState();
  state = login(state, "openid-admin", domain.SUPER_ADMIN_NICKNAME).state;
  state = login(state, "openid-member", "重叠规则成员").state;
  const member = domain.findUserByOpenid(state, "openid-member");
  state.attendanceRecords.push(
    {
      id: "overlap-a",
      userId: member.id,
      date: "2026-08-29",
      status: "completed",
      checkInAt: "2026-08-29T01:00:00.000Z",
      checkOutAt: "2026-08-29T03:00:00.000Z",
    },
    {
      id: "overlap-b",
      userId: member.id,
      date: "2026-08-29",
      status: "completed",
      checkInAt: "2026-08-29T02:00:00.000Z",
      checkOutAt: "2026-08-29T04:00:00.000Z",
    },
  );
  state.attendanceAdjustments.push({
    id: "overlap-adjustment",
    userId: member.id,
    date: "2026-08-29",
    minutes: -30,
    reason: "扣除休息时间",
    createdBy: domain.findUserByOpenid(state, "openid-admin").id,
    createdAt: "2026-08-29T05:00:00.000Z",
  });

  const report = domain.getAttendanceReport(state, "openid-admin", {
    period: "custom",
    startDate: "2026-08-29",
    endDate: "2026-08-29",
  });
  const row = report.rows.find((item) => item.user.id === member.id);
  assert.equal(row.totalMinutes, 150);
  assert.equal(row.activeDays, 1);
  assert.equal(row.daily, undefined);
  assert.equal(
    domain.createSnapshot(state, "openid-member").attendance.currentUser.totalMinutes,
    150,
  );
});

test("administrators can resolve retained attendance anomalies with an auditable note", () => {
  let state = domain.createInitialState();
  state = login(state, "openid-admin", domain.SUPER_ADMIN_NICKNAME).state;
  state = login(state, "openid-member", "异常成员").state;
  const member = domain.findUserByOpenid(state, "openid-member");
  state.attendanceAnomalies.push({
    id: "anomaly-to-resolve",
    type: "missing_clock_out",
    userId: member.id,
    date: "2026-08-28",
    detectedAt: "2026-08-28T15:00:00.000Z",
    resolvedAt: "",
    resolvedBy: "",
    resolution: "",
  });

  assert.throws(
    () => mutate(state, "openid-member", "resolveAttendanceAnomaly", {
      anomalyId: "anomaly-to-resolve",
      resolution: "自行处理",
    }),
    (error) => error.code === "FORBIDDEN",
  );
  const mutation = mutate(state, "openid-admin", "resolveAttendanceAnomaly", {
    anomalyId: "anomaly-to-resolve",
    resolution: "已与本人核对，本次不计入有效时长",
  });
  state = mutation.state;
  const anomaly = state.attendanceAnomalies[0];
  assert.ok(anomaly.resolvedAt);
  assert.equal(anomaly.resolution, "已与本人核对，本次不计入有效时长");
  assert.equal(
    state.auditLogs.some((entry) =>
      entry.action === "resolve_attendance_anomaly" &&
      entry.targetId === "anomaly-to-resolve"),
    true,
  );
  assert.throws(
    () => mutate(state, "openid-admin", "resolveAttendanceAnomaly", {
      anomalyId: "anomaly-to-resolve",
      resolution: "重复处理",
    }),
    (error) => error.code === "ALREADY_RESOLVED",
  );
});

test("administrators receive bounded system health metrics without workspace contents", () => {
  let state = domain.createInitialState();
  state = login(state, "openid-admin", domain.SUPER_ADMIN_NICKNAME).state;
  state = login(state, "openid-member", "健康检查成员").state;
  state.settings.attendanceCleanupTimerVerifiedAt = new Date().toISOString();
  const health = domain.getSystemHealth(state, "openid-admin");
  assert.equal(health.timerReady, true);
  assert.equal(health.superAdminBound, true);
  assert.equal(health.counts.activeUsers, 2);
  assert.ok(health.documentBytes > 0);
  assert.equal(health.documentLimitBytes, 16 * 1024 * 1024);
  assert.equal("users" in health, false);
  assert.throws(
    () => domain.getSystemHealth(state, "openid-member"),
    (error) => error.code === "FORBIDDEN",
  );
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

test("configured weekday rules do not fall back to unrestricted attendance", () => {
  let state = domain.createInitialState();
  state = login(state, "openid-admin", domain.SUPER_ADMIN_NICKNAME).state;
  state = login(state, "openid-member", "排班成员").state;
  const chinaDate = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const todayWeekday = new Date(`${chinaDate}T12:00:00+08:00`).getUTCDay();
  state = mutate(state, "openid-admin", "saveAttendanceRule", {
    name: "非今日排班",
    scope: "global",
    weekdays: [(todayWeekday + 1) % 7],
    timeSlots: [{
      id: "slot-other-day",
      name: "全天",
      startTime: "00:00",
      endTime: "23:59",
      flexMinutes: 0,
    }],
  }).state;

  const snapshot = domain.createSnapshot(state, "openid-member");
  assert.equal(snapshot.attendance.currentUser.canClockIn, false);
  assert.throws(
    () => mutate(state, "openid-member", "clockIn", {}),
    (error) => error.code === "OUTSIDE_ATTENDANCE_WINDOW",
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

test("team leaders can invite directly or by a 30-minute share link and members can leave", () => {
  let state = domain.createInitialState();
  state = login(state, "openid-admin", domain.SUPER_ADMIN_NICKNAME).state;
  state = login(state, "openid-leader", "赛事组长").state;
  state = login(state, "openid-invitee", "受邀成员").state;
  state = login(state, "openid-share", "分享加入成员").state;
  const leader = domain.findUserByOpenid(state, "openid-leader");
  const invitee = domain.findUserByOpenid(state, "openid-invitee");
  const sharedMember = domain.findUserByOpenid(state, "openid-share");

  let result = mutate(state, "openid-admin", "saveCompetition", {
    title: "V0.6组队测试",
    level: "A",
    startDate: "2099-01-01",
    endDate: "2099-12-31",
    participationMode: "both",
    totalPoints: 2,
    stages: [
      { id: "prepare", name: "准备", weight: 1 },
      { id: "result", name: "成果", weight: 1 },
    ],
  });
  state = result.state;
  const competitionId = result.result.competitionId;

  state = mutate(state, "openid-leader", "joinCompetitionIndividually", {
    competitionId,
  }).state;
  result = mutate(state, "openid-leader", "convertIndividualToTeam", {
    competitionId,
  });
  state = result.state;
  const projectId = result.result.projectId;
  assert.equal(state.projects[0].mode, "team");
  assert.equal(state.projects[0].leaderId, leader.id);
  assert.equal(state.projects[0].teamCode.length, 6);

  result = mutate(state, "openid-leader", "createDirectTeamInvite", {
    projectId,
    targetUserId: invitee.id,
  });
  state = result.state;
  const invitationId = result.result.invitationId;
  assert.equal(result.result.notification.openid, "openid-invitee");
  assert.equal(
    domain.createSnapshot(state, "openid-invitee").teamInvitations[0].id,
    invitationId,
  );
  state = mutate(state, "openid-invitee", "acceptTeamInvite", {
    invitationId,
  }).state;
  assert.deepEqual(state.projects[0].memberIds, [leader.id, invitee.id]);

  result = mutate(state, "openid-leader", "createTeamShareInvite", { projectId });
  state = result.state;
  assert.ok(result.result.token.length >= 20);
  const expiresIn = new Date(result.result.expiresAt).getTime() - Date.now();
  assert.ok(expiresIn > 29 * 60 * 1000 && expiresIn <= 30 * 60 * 1000);
  state = mutate(state, "openid-share", "acceptTeamInvite", {
    token: result.result.token,
  }).state;
  assert.equal(state.projects[0].memberIds.includes(sharedMember.id), true);

  result = mutate(state, "openid-invitee", "leaveCompetitionTeam", { projectId });
  state = result.state;
  assert.equal(result.result.projectRemoved, false);
  assert.equal(state.projects[0].memberIds.includes(invitee.id), false);
  state = mutate(state, "openid-invitee", "joinCompetitionIndividually", {
    competitionId,
  }).state;
  assert.equal(
    state.projects.find((project) => project.memberIds.includes(invitee.id)).mode,
    "individual",
  );
});

test("only the highest administrator can force a project to any stage with points recalculated", () => {
  let state = domain.createInitialState();
  state = login(state, "openid-super", domain.SUPER_ADMIN_NICKNAME).state;
  state = login(state, "openid-admin", "普通管理员").state;
  state = login(state, "openid-member", "强制调度成员").state;
  const admin = domain.findUserByOpenid(state, "openid-admin");
  const member = domain.findUserByOpenid(state, "openid-member");
  state = mutate(state, "openid-super", "setUserRole", {
    targetUserId: admin.id,
    role: domain.ROLES.ADMIN,
  }).state;
  let result = mutate(state, "openid-super", "saveCompetition", {
    title: "强制调度竞赛",
    level: "A",
    startDate: "2099-01-01",
    endDate: "2099-12-31",
    participationMode: "team",
    totalPoints: 6,
    stages: [
      { id: "stage-a", name: "节点A", weight: 1 },
      { id: "stage-b", name: "节点B", weight: 2 },
      { id: "stage-c", name: "节点C", weight: 3 },
    ],
  });
  state = result.state;
  const competitionId = result.result.competitionId;
  result = mutate(state, "openid-super", "createCompetitionTeam", { competitionId });
  state = result.state;
  const projectId = result.result.projectId;
  const code = state.projects[0].teamCode;
  state = mutate(state, "openid-member", "joinCompetitionTeam", {
    competitionId,
    teamCode: code,
  }).state;

  assert.throws(
    () => mutate(state, "openid-admin", "forceProjectStage", {
      projectId,
      targetStageId: "stage-c",
    }),
    (error) => error.code === "FORBIDDEN",
  );
  result = mutate(state, "openid-super", "forceProjectStage", {
    projectId,
    targetStageId: "stage-c",
  });
  state = result.state;
  assert.deepEqual(
    state.projects[0].stageStates.map((stage) => stage.status),
    ["approved", "approved", "pending"],
  );
  assert.equal(state.projects[0].activeStageId, "stage-c");
  assert.equal(domain.createSnapshot(state, "openid-member").users
    .find((user) => user.id === member.id).points, 3);

  const adjustedCompetition = {
    id: competitionId,
    title: "强制调度竞赛",
    level: "A",
    startDate: "2099-01-01",
    endDate: "2099-12-31",
    participationMode: "team",
    totalPoints: 6,
    stages: [
      { id: "stage-a", name: "节点A（调整）", weight: 2 },
      { id: "stage-b", name: "节点B", weight: 2 },
      { id: "stage-c", name: "节点C", weight: 2 },
    ],
  };
  assert.throws(
    () => mutate(state, "openid-admin", "saveCompetition", adjustedCompetition),
    (error) => error.code === "VALIDATION_ERROR",
  );
  state = mutate(state, "openid-super", "saveCompetition", adjustedCompetition).state;
  assert.equal(domain.createSnapshot(state, "openid-member").users
    .find((user) => user.id === member.id).points, 4);

  const staleMaterialFileId = "cloud://env/lab-submissions/stale/stage-c.pdf";
  state.projects[0].stageStates[2].material = { fileId: staleMaterialFileId };
  result = mutate(state, "openid-super", "forceProjectStage", {
    projectId,
    targetStageId: "stage-a",
  });
  state = result.state;
  assert.deepEqual(result.result.fileIdsToDelete, [staleMaterialFileId]);
  assert.deepEqual(
    state.projects[0].stageStates.map((stage) => stage.status),
    ["pending", "locked", "locked"],
  );
  assert.equal(state.projects[0].stageStates[2].material, null);
  assert.equal(domain.createSnapshot(state, "openid-member").users
    .find((user) => user.id === member.id).points, 0);

  state = mutate(state, "openid-super", "forceProjectStage", {
    projectId,
    targetStageId: "__completed__",
  }).state;
  assert.equal(state.projects[0].status, "completed");
  assert.equal(state.projects[0].activeStageId, "");
  assert.equal(domain.createSnapshot(state, "openid-member").users
    .find((user) => user.id === member.id).points, 6);
  assert.equal(
    state.auditLogs.some((entry) => entry.action === "force_project_stage"),
    true,
  );
});

test("team invitation history expires and remains bounded", () => {
  const current = Date.now();
  const future = new Date(current + 60 * 60 * 1000).toISOString();
  const justExpired = new Date(current - 60 * 60 * 1000).toISOString();
  const recent = new Date(current - 24 * 60 * 60 * 1000).toISOString();
  const old = new Date(current - 100 * 24 * 60 * 60 * 1000).toISOString();
  const state = domain.createInitialState();
  state.teamInvitations = [
    {
      id: "pending-future",
      kind: "direct",
      competitionId: "competition-a",
      projectId: "project-a",
      invitedUserId: "user-a",
      status: "pending",
      createdAt: recent,
      expiresAt: future,
    },
    {
      id: "pending-expired",
      kind: "direct",
      competitionId: "competition-a",
      projectId: "project-a",
      invitedUserId: "user-b",
      status: "pending",
      createdAt: recent,
      expiresAt: justExpired,
    },
    {
      id: "terminal-old",
      kind: "direct",
      competitionId: "competition-a",
      projectId: "project-a",
      invitedUserId: "user-c",
      status: "declined",
      createdAt: old,
      expiresAt: old,
      respondedAt: old,
    },
    ...Array.from({ length: 1100 }, (_, index) => ({
      id: `terminal-recent-${index}`,
      kind: "direct",
      competitionId: "competition-a",
      projectId: "project-a",
      invitedUserId: `user-${index}`,
      status: "accepted",
      createdAt: recent,
      expiresAt: recent,
      respondedAt: recent,
    })),
  ];

  const next = domain.ensureState(state);
  assert.equal(next.teamInvitations.length, 1000);
  assert.equal(
    next.teamInvitations.some((invitation) => invitation.id === "pending-future"),
    true,
  );
  assert.equal(
    next.teamInvitations.some((invitation) => invitation.id === "terminal-old"),
    false,
  );
  assert.equal(
    next.teamInvitations.some((invitation) =>
      invitation.id === "pending-expired" && invitation.status === "expired"),
    true,
  );
});
