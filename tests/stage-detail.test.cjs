const test = require("node:test");
const assert = require("node:assert/strict");
const domain = require("../cloudfunctions/labApi/domain");

let workspace;
let pageDefinition;
const calls = [];
const storage = {};
const selectedFile = { name: "result.pdf", path: "wxfile://result.pdf", size: 1024 };

// 运行实际页面、云端客户端和领域逻辑，仅替换微信 SDK 的网络及文件传输边界。
global.wx = {
  getStorageSync: (key) => storage[key],
  setStorageSync: (key, value) => { storage[key] = value; },
  showToast: (options) => calls.push({ kind: "toast", ...options }),
  showLoading: () => calls.push({ kind: "loading" }),
  hideLoading() {},
  setNavigationBarTitle() {},
  chooseMessageFile: ({ success }) => success({ tempFiles: [selectedFile] }),
  cloud: {
    init() {},
    callFunction({ data, success }) {
      calls.push({ kind: "action", action: data.action });
      try {
        let response;
        if (data.action === "session") {
          response = domain.getSession(workspace, "openid-member");
        } else {
          const mutation = domain.dispatchMutation(
            workspace, "openid-member", "", data.action, data.payload,
          );
          workspace = mutation.state;
          response = {
            result: mutation.result,
            snapshot: domain.createSnapshot(workspace, "openid-member"),
          };
        }
        success({ result: { ok: true, data: response } });
      } catch (error) {
        success({ result: { ok: false, error: { code: error.code, message: error.message } } });
      }
    },
    uploadFile({ cloudPath, success }) {
      calls.push({ kind: "upload", cloudPath });
      success({ fileID: `cloud://test/${cloudPath}` });
    },
  },
};
global.Page = (definition) => { pageDefinition = definition; };
const store = require("../miniprogram/services/backend");
require("../miniprogram/pages/stage-detail/index");

function mutate(openid, action, payload) {
  return domain.dispatchMutation(workspace, openid, "", action, payload).result;
}

async function createPage() {
  workspace = domain.createInitialState();
  mutate("openid-admin", "login", { nickname: domain.SUPER_ADMIN_NICKNAME });
  const member = mutate("openid-member", "login", { nickname: "页面测试成员" });
  mutate("openid-admin", "setUserStatus", { targetUserId: member.userId, status: "active" });
  const competition = mutate("openid-admin", "saveCompetition", {
    title: "页面材料校验",
    startDate: "2026-01-01",
    endDate: "2099-12-31",
    participationMode: "individual",
    totalPoints: 1,
    stages: [{ id: "file-stage", name: "成果材料", weight: 1, submissionPolicy: "material_required" }],
  });
  const project = mutate("openid-member", "joinCompetitionIndividually", {
    competitionId: competition.competitionId,
  });
  await store.sync({ force: true });
  const page = Object.assign({}, pageDefinition, {
    data: structuredClone(pageDefinition.data),
    setData(values) { Object.assign(this.data, values); },
  });
  page.onLoad({ projectId: project.projectId, stageId: "file-stage" });
  await page.onShow();
  calls.length = 0;
  return page;
}

test("节点页没有文件时提前提示，纯文字历史材料也不能重新提交", async () => {
  const page = await createPage();
  for (const file of [null, { name: "", fileId: "", path: "" }]) {
    page.setData({ selectedFile: file, note: "只有文字完成说明" });
    await page.submitMaterial();
    assert.equal(workspace.projects[0].stageStates[0].status, "pending");
    assert.equal(page.data.submitting, false);
    assert.equal(calls.some((call) => call.kind === "upload" || call.kind === "loading"), false);
    assert.equal(calls.some((call) => call.action === "submitStage"), false);
    assert.match(calls.at(-1).title, /选择.*材料文件/);
  }
});

test("节点页选文件后经过上传与云端校验，并支持驳回后复用文件", async () => {
  const page = await createPage();
  await page.chooseFile();
  page.setData({ note: "第一版成果" });
  await page.submitMaterial();
  let stage = workspace.projects[0].stageStates[0];
  assert.equal(stage.status, "submitted");
  assert.equal(stage.material.fileName, "result.pdf");
  assert.equal(stage.material.note, "第一版成果");
  const fileId = stage.material.fileId;
  assert.equal(calls.filter((call) => call.kind === "upload").length, 1);

  mutate("openid-admin", "reviewStage", {
    projectId: page.data.projectId,
    stageId: "file-stage",
    reviewAction: "reject",
    comment: "补充说明即可",
  });
  await store.sync({ force: true });
  await page.onShow();
  page.setData({ note: "已补充说明" });
  await page.submitMaterial();
  stage = workspace.projects[0].stageStates[0];
  assert.equal(stage.status, "submitted");
  assert.equal(stage.material.fileId, fileId);
  assert.equal(stage.material.note, "已补充说明");
  assert.equal(calls.filter((call) => call.kind === "upload").length, 1);
  assert.equal(calls.filter((call) => call.action === "submitStage").length, 2);
});
