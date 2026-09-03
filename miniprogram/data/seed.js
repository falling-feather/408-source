const { SUPER_ADMIN_NICKNAME, ROLES } = require("../config/auth");

const SCHEMA_VERSION = 7;

function createInitialState() {
  return {
    schemaVersion: SCHEMA_VERSION,
    currentUserId: "",
    settings: {
      superAdminIdentityKey: "",
    },
    users: [
      {
        id: "user-super-admin",
        nickname: SUPER_ADMIN_NICKNAME,
        role: ROLES.SUPER_ADMIN,
        identityKey: "",
        authSource: "local_seed",
        avatarUrl: "",
        joinedAt: "2026-07-11T00:00:00.000Z",
      },
      {
        id: "user-xiaoming",
        nickname: "小明",
        role: ROLES.MEMBER,
        identityKey: "",
        authSource: "local_seed",
        avatarUrl: "",
        joinedAt: "2026-07-11T00:00:00.000Z",
      },
    ],
    groups: [],
    groupApplications: [],
    competitions: [
      {
        id: "competition-math-2026",
        title: "全国大学生数学竞赛",
        level: "A",
        description: "面向实验室成员开放，可个人参与或组队参与。",
        startDate: "2026-09-01",
        endDate: "2026-11-30",
        participationMode: "both",
        totalPoints: 5,
        status: "published",
        stages: [
          { id: "math-stage-application", name: "申报书提交", weight: 1 },
          { id: "math-stage-progress", name: "项目进行", weight: 1 },
          { id: "math-stage-ppt", name: "PPT制作", weight: 1 },
          { id: "math-stage-result", name: "项目成果", weight: 2 },
        ],
        createdBy: "user-super-admin",
        createdAt: "2026-07-11T00:00:00.000Z",
        updatedAt: "2026-07-11T00:00:00.000Z",
      },
    ],
    projects: [],
    teamInvitations: [],
    tasks: [],
    taskCompletions: [],
    pointLedger: [],
  };
}

module.exports = {
  SCHEMA_VERSION,
  createInitialState,
};
