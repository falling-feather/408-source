const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const miniRoot = path.join(root, "miniprogram");

function read(relativePath) {
  return fs.readFileSync(path.join(root, relativePath), "utf8");
}

test("app.json 声明的每个页面都具备完整文件", () => {
  const appConfig = JSON.parse(read("miniprogram/app.json"));
  const pagePaths = appConfig.pages || [];
  assert.ok(pagePaths.length > 0);

  pagePaths.forEach((pagePath) => {
    ["js", "json", "wxml", "wxss"].forEach((extension) => {
      const absolute = path.join(miniRoot, `${pagePath}.${extension}`);
      assert.equal(
        fs.existsSync(absolute),
        true,
        `${pagePath}.${extension} 不存在`,
      );
    });
    JSON.parse(fs.readFileSync(path.join(miniRoot, `${pagePath}.json`), "utf8"));
  });
});

test("页面模板绑定的事件处理器都在对应页面脚本中声明", () => {
  const appConfig = JSON.parse(read("miniprogram/app.json"));
  (appConfig.pages || []).forEach((pagePath) => {
    const wxml = fs.readFileSync(path.join(miniRoot, `${pagePath}.wxml`), "utf8");
    const script = fs.readFileSync(path.join(miniRoot, `${pagePath}.js`), "utf8");
    const handlerPattern = /(?:bind|catch)(?:tap|input|confirm|change|submit|longpress|chooseavatar)="([A-Za-z_$][\w$]*)"/g;
    const handlers = new Set();
    let match;
    while ((match = handlerPattern.exec(wxml))) handlers.add(match[1]);

    handlers.forEach((handler) => {
      const methodPattern = new RegExp(`\\b${handler}\\s*\\(`);
      assert.match(script, methodPattern, `${pagePath} 缺少事件处理器 ${handler}`);
    });
  });
});

test("页面调用的每个后端方法都由正式后端导出", () => {
  const appConfig = JSON.parse(read("miniprogram/app.json"));
  const backend = require("../miniprogram/services/backend");
  const usedMethods = new Set();
  (appConfig.pages || []).forEach((pagePath) => {
    const script = fs.readFileSync(path.join(miniRoot, `${pagePath}.js`), "utf8");
    for (const match of script.matchAll(/store\.([A-Za-z_$][\w$]*)\s*\(/g)) {
      usedMethods.add(match[1]);
    }
  });
  assert.ok(usedMethods.size > 0);
  usedMethods.forEach((method) => {
    assert.equal(
      typeof backend[method],
      "function",
      `页面调用的 store.${method} 未由正式后端导出`,
    );
  });
});

test("客户端声明的每个云动作都由云函数入口或领域层登记", () => {
  const cloudStore = read("miniprogram/services/cloud-store.js");
  const cloudDomain = read("cloudfunctions/labApi/domain.js");
  const cloudFunction = read("cloudfunctions/labApi/index.js");
  const collect = (source, pattern) => {
    const values = new Set();
    for (const match of source.matchAll(pattern)) values.add(match[1]);
    return values;
  };
  const clientActions = collect(
    cloudStore,
    /(?:mutate|callCloud)\("([^"]+)"/g,
  );
  const serverActions = new Set([
    ...collect(cloudDomain, /case "([^"]+)":/g),
    ...collect(cloudFunction, /action === "([^"]+)"/g),
  ]);
  assert.ok(clientActions.size > 0);
  clientActions.forEach((action) => {
    assert.equal(
      serverActions.has(action),
      true,
      `客户端云动作 ${action} 未在服务端登记`,
    );
  });
});

test("个人资料页使用微信昵称与头像填写能力", () => {
  const profileTemplate = read("miniprogram/pages/profile/index.wxml");
  const profileScript = read("miniprogram/pages/profile/index.js");
  assert.match(profileTemplate, /bindtap="openProfileEditor"/);
  assert.match(profileTemplate, /showProfileEditor/);
  assert.match(profileTemplate, /open-type="chooseAvatar"/);
  assert.match(profileTemplate, /bindchooseavatar="onChooseAvatar"/);
  assert.match(profileTemplate, /type="nickname"/);
  assert.match(profileScript, /openProfileEditor\(\)/);
  assert.match(profileScript, /closeProfileEditor\(\)/);
});

test("正式运行配置只使用指定云环境且不允许本地身份降级", () => {
  const runtime = require("../miniprogram/config/runtime");
  assert.equal(runtime.cloud.enabled, true);
  assert.equal(runtime.cloud.envId, "cloud1-d9g97gx2f979c12d3");
  assert.equal(runtime.cloud.apiFunctionName, "labApi");
  assert.equal(runtime.auth.localLoginEnabled, false);
});

test("小程序端不直接读写业务数据库", () => {
  const scripts = [];
  const visit = (directory) => {
    fs.readdirSync(directory, { withFileTypes: true }).forEach((entry) => {
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(absolute);
      else if (entry.name.endsWith(".js")) scripts.push(fs.readFileSync(absolute, "utf8"));
    });
  };
  visit(miniRoot);
  const source = scripts.join("\n");
  assert.doesNotMatch(source, /wx\.cloud\.database\s*\(/);
  assert.doesNotMatch(source, /services\/store["']/);
  assert.match(source, /wx\.cloud\.callFunction\s*\(/);
});

test("访客先浏览公开页面，位置能力仅在打卡操作中声明", () => {
  const appConfig = JSON.parse(read("miniprogram/app.json"));
  assert.equal(appConfig.pages[0], "pages/index/index");
  assert.deepEqual(appConfig.requiredPrivateInfos, ["getLocation"]);
  assert.match(appConfig.permission["scope.userLocation"].desc, /主动位置打卡/);
  assert.ok(appConfig.permission["scope.userLocation"].desc.length <= 30);
  const authSource = read("miniprogram/utils/auth.js");
  assert.match(authSource, /继续浏览/);
  assert.match(authSource, /登录后继续/);
  const homeSource = read("miniprogram/pages/index/index.js");
  const homeTemplate = read("miniprogram/pages/index/index.wxml");
  const competitionsSource = read("miniprogram/pages/competitions/index.js");
  assert.match(homeSource, /openCompetition\(event\)\s*\{\s*wx\.navigateTo/);
  assert.match(competitionsSource, /openCompetition\(event\)\s*\{\s*wx\.navigateTo/);
  assert.doesNotMatch(homeSource, /openCompetition\(event\)[\s\S]{0,120}requireUser/);
  assert.doesNotMatch(competitionsSource, /openCompetition\(event\)[\s\S]{0,120}requireUser/);
  const loginTemplate = read("miniprogram/pages/login/index.wxml");
  const loginSource = read("miniprogram/pages/login/index.js");
  assert.match(loginTemplate, /暂不登录，继续浏览/);
  assert.match(loginSource, /continueBrowsing\(\)/);
  assert.match(homeTemplate, /participantSummary/);
  assert.match(read("miniprogram/pages/competitions/index.wxml"), /participantSummary/);
  assert.match(homeSource, /getCurrentLocation/);
  assert.match(homeTemplate, /位置打卡/);
  assert.match(homeTemplate, /avatarDisplayUrl/);
});

test("打卡规则页和比赛删除影响确认均具备对应界面", () => {
  const rulesTemplate = read("miniprogram/pages/attendance-rules/index.wxml");
  assert.match(rulesTemplate, /打卡规则管理/);
  assert.match(rulesTemplate, /读取我的坐标/);
  const competitionTemplate = read("miniprogram/pages/competition-detail/index.wxml");
  assert.match(competitionTemplate, /查看影响明细/);
  assert.match(competitionTemplate, /确认删除/);
});

test("打卡支持多时段、重复上下班与个人页运行信息", () => {
  const domainSource = read("cloudfunctions/labApi/domain.js");
  assert.match(domainSource, /timeSlots/);
  assert.match(domainSource, /todaySessionCount/);
  assert.doesNotMatch(domainSource, /record\.ruleId === rule\.id && record\.date === date/);
  const ruleTemplate = read("miniprogram/pages/attendance-rules/index.wxml");
  assert.match(ruleTemplate, /添加时段/);
  assert.match(ruleTemplate, /适用星期/);
  const profileTemplate = read("miniprogram/pages/profile/index.wxml");
  assert.match(profileTemplate, /made by fallingfeather/);
  assert.match(profileTemplate, /随时准备跑路/);
  const formStyle = read("miniprogram/pages/competition-form/index.wxss");
  assert.match(formStyle, /\.stage-edit-row[\s\S]*display: flex[\s\S]*width: 100%[\s\S]*min-width: 0/);
  assert.match(formStyle, /\.stage-name-input[\s\S]*width: 0[\s\S]*min-width: 0[\s\S]*flex: 1 1 auto/);
  assert.match(formStyle, /\.stage-weight-input[\s\S]*flex: 0 0 84rpx/);
  assert.match(formStyle, /\.remove-stage[\s\S]*flex: 0 0 56rpx/);
});

test("横向列表使用紧凑操作按钮和可收缩的主内容区域", () => {
  const appStyle = read("miniprogram/app.wxss");
  assert.match(appStyle, /\.btn-small[\s\S]*width: auto[\s\S]*white-space: nowrap/);
  assert.match(appStyle, /\.section-link[\s\S]*min-width: 0[\s\S]*white-space: nowrap/);

  const groupStyle = read("miniprogram/pages/groups/index.wxss");
  assert.match(groupStyle, /\.group-row-main[\s\S]*flex-direction: column/);
  assert.match(groupStyle, /\.group-manage-button[\s\S]*width: 92rpx[\s\S]*max-width: 92rpx/);

  const profileStyle = read("miniprogram/pages/profile/index.wxss");
  assert.match(profileStyle, /\.menu-row[\s\S]*width: 100% !important[\s\S]*justify-content: flex-start !important/);

  const homeStyle = read("miniprogram/pages/index/index.wxss");
  assert.match(homeStyle, /\.task-row[\s\S]*width: 100% !important[\s\S]*justify-content: flex-start !important/);

  const taskDetailStyle = read("miniprogram/pages/task-detail/index.wxss");
  const taskDetailTemplate = read("miniprogram/pages/task-detail/index.wxml");
  assert.match(taskDetailTemplate, /class="list-row submission-row"/);
  assert.match(
    taskDetailStyle,
    /\.submission-row\s*\{[\s\S]*?width: 100% !important[\s\S]*?min-width: 100% !important[\s\S]*?max-width: 100% !important[\s\S]*?margin-left: 0 !important[\s\S]*?justify-content: flex-start !important[\s\S]*?\}/,
  );
  assert.match(
    taskDetailStyle,
    /\.submission-row \.list-main\s*\{[\s\S]*?min-width: 0[\s\S]*?flex: 1 1 auto[\s\S]*?\}/,
  );

  const memberStyle = read("miniprogram/pages/admin-members/index.wxss");
  assert.doesNotMatch(memberStyle, /flex:\s*0 0 216rpx/);
  assert.match(memberStyle, /\.member-actions[\s\S]*min-width: 0[\s\S]*max-width: none/);
});

test("比赛与项目按钮左右占满且等级徽标不会被长标题压缩", () => {
  const appStyle = read("miniprogram/app.wxss");
  assert.match(appStyle, /\.full-width-control[\s\S]*width: 100% !important[\s\S]*min-width: 100% !important[\s\S]*max-width: 100% !important/);
  assert.match(appStyle, /\.badge[\s\S]*flex: 0 0 auto[\s\S]*white-space: nowrap/);

  const competitionTemplate = read("miniprogram/pages/competitions/index.wxml");
  const projectTemplate = read("miniprogram/pages/projects/index.wxml");
  assert.match(competitionTemplate, /full-width-control publish-button/);
  assert.match(competitionTemplate, /full-width-control competition-row/);
  assert.match(projectTemplate, /full-width-control project-row/);

  [
    "miniprogram/pages/group-form/index.wxml",
    "miniprogram/pages/competition-form/index.wxml",
    "miniprogram/pages/task-form/index.wxml",
    "miniprogram/pages/points-admin/index.wxml",
    "miniprogram/pages/attendance-rules/index.wxml",
  ].forEach((file) => {
    assert.match(read(file), /btn[^"\n]*full-width-control|full-width-control[^"\n]*btn/);
  });
});

test("赛事组队支持直接邀请、分享邀请、复制、转组队与退队", () => {
  const detailTemplate = read("miniprogram/pages/competition-detail/index.wxml");
  const detailScript = read("miniprogram/pages/competition-detail/index.js");
  const cloudDomain = read("cloudfunctions/labApi/domain.js");
  assert.match(detailTemplate, /转换为多人组队/);
  assert.match(detailTemplate, /直接邀请该成员/);
  assert.match(detailTemplate, /open-type="share"/);
  assert.match(detailTemplate, /组队码已复制|bindtap="copyTeamCode"/);
  assert.match(detailScript, /onShareAppMessage/);
  assert.match(detailScript, /requestSubscribeMessage/);
  assert.match(cloudDomain, /TEAM_SHARE_INVITE_TTL_MS = 30 \* 60 \* 1000/);
  assert.match(cloudDomain, /case "convertIndividualToTeam"/);
  assert.match(cloudDomain, /case "leaveCompetitionTeam"/);
  assert.match(cloudDomain, /case "forceProjectStage"/);
  const projectTemplate = read("miniprogram/pages/project-detail/index.wxml");
  const projectScript = read("miniprogram/pages/project-detail/index.js");
  assert.match(projectTemplate, /最高管理员强制调度/);
  assert.match(projectScript, /直接设为：全部节点完成/);
  assert.match(projectScript, /ROLES\.SUPER_ADMIN/);
  assert.match(projectScript, /store\.forceProjectStage/);
  const appVersion = require(path.join(root, "miniprogram/config/app-meta.js")).version;
  const packageVersion = JSON.parse(read("cloudfunctions/labApi/package.json")).version;
  const lock = JSON.parse(read("cloudfunctions/labApi/package-lock.json"));
  assert.match(appVersion, /^V\d+\.\d+\.\d+$/);
  assert.equal(appVersion, `V${packageVersion}`);
  assert.equal(lock.version, packageVersion);
  assert.equal(lock.packages[""].version, packageVersion);
});

test("V0.7维护功能具备通知、打卡热力图、Excel导出和线下节点申请", () => {
  const appConfig = JSON.parse(read("miniprogram/app.json"));
  [
    "pages/notices/index",
    "pages/notice-form/index",
    "pages/attendance/index",
    "pages/audit-logs/index",
  ].forEach((page) => assert.ok(appConfig.pages.includes(page), `${page} 未注册`));

  const noticeForm = read("miniprogram/pages/notice-form/index.wxml");
  const noticeFormScript = read("miniprogram/pages/notice-form/index.js");
  const attendancePage = read("miniprogram/pages/attendance/index.wxml");
  const leaderboard = read("miniprogram/pages/leaderboard/index.wxml");
  const stageDetail = read("miniprogram/pages/stage-detail/index.wxml");
  const cloudStore = read("miniprogram/services/cloud-store.js");
  const cloudFunction = read("cloudfunctions/labApi/index.js");

  assert.match(noticeForm, /发布通知/);
  assert.match(noticeForm, /接收成员/);
  assert.match(noticeFormScript, /targetUserIds/);
  assert.match(attendancePage, /heat-cell/);
  assert.match(attendancePage, /近3个自然月/);
  assert.match(leaderboard, /周榜/);
  assert.match(leaderboard, /月榜/);
  assert.match(leaderboard, /总榜/);
  assert.match(leaderboard, /导出当前范围 Excel/);
  assert.match(stageDetail, /跳过材料，申请管理员确认/);
  assert.match(cloudStore, /const requestId = createRequestId\(action\)/);
  assert.match(cloudFunction, /async function exportAttendanceExcel/);
});

test("头像采用唯一云路径、持久缓存和失败重取", () => {
  const cloudStore = read("miniprogram/services/cloud-store.js");
  assert.match(cloudStore, /AVATAR_CACHE_KEY/);
  assert.match(cloudStore, /avatar-\$\{Date\.now\(\)\}/);
  assert.match(cloudStore, /function refreshAvatarUrl/);
  const homeTemplate = read("miniprogram/pages/index/index.wxml");
  const rankingTemplate = read("miniprogram/pages/leaderboard/index.wxml");
  assert.match(homeTemplate, /binderror="onAvatarError"/);
  assert.match(rankingTemplate, /binderror="onAvatarError"/);
});

test("工作任务具备规则配置、详情提交与审核页面", () => {
  const appConfig = JSON.parse(read("miniprogram/app.json"));
  assert.ok(appConfig.pages.includes("pages/task-detail/index"));

  const formTemplate = read("miniprogram/pages/task-form/index.wxml");
  const formScript = read("miniprogram/pages/task-form/index.js");
  assert.match(formTemplate, /完成规则/);
  assert.match(formScript, /阅读确认/);
  assert.match(formTemplate, /提交内容要求/);
  assert.match(formTemplate, /自动完成时间/);

  const detailTemplate = read("miniprogram/pages/task-detail/index.wxml");
  assert.match(detailTemplate, /任务说明/);
  assert.match(detailTemplate, /提交任务材料/);
  assert.match(detailTemplate, /完成与提交记录/);
  assert.match(detailTemplate, /审核通过/);
  assert.match(detailTemplate, /永久删除任务/);

  const detailScript = read("miniprogram/pages/task-detail/index.js");
  assert.match(detailScript, /taskStatus === "withdrawn"/);
  assert.match(detailScript, /store\.deleteTask/);

  const domainSource = read("cloudfunctions/labApi/domain.js");
  assert.match(domainSource, /case "deleteTask"/);
  assert.match(domainSource, /state\.taskCompletions = state\.taskCompletions\.filter/);
  assert.match(domainSource, /state\.pointLedger = state\.pointLedger\.filter/);

  const homeTemplate = read("miniprogram/pages/index/index.wxml");
  assert.match(homeTemplate, /bindtap="openTask"/);
  assert.doesNotMatch(homeTemplate, /bindtap="toggleTask"/);
});

test("任务提交记录按需加载且任务查询使用索引映射", () => {
  const cloudDomain = read("cloudfunctions/labApi/domain.js");
  const cloudFunction = read("cloudfunctions/labApi/index.js");
  const cloudStore = read("miniprogram/services/cloud-store.js");
  assert.match(cloudFunction, /action === "getTaskSubmissions"/);
  assert.match(cloudFunction, /returnState: true/);
  assert.match(cloudStore, /completionsByTaskId/);
  assert.match(cloudStore, /uploadWithLimit|uploadTaskFile/);
  assert.match(
    cloudDomain,
    /taskCompletions:\s*clone\(\s*state\.taskCompletions\.filter/,
  );
});

test("管理员可配置任务分值并通过独立页面奖扣成员积分", () => {
  const appConfig = JSON.parse(read("miniprogram/app.json"));
  assert.ok(appConfig.pages.includes("pages/points-admin/index"));

  const taskForm = read("miniprogram/pages/task-form/index.wxml");
  const taskScript = read("miniprogram/pages/task-form/index.js");
  assert.match(taskForm, /任务分值/);
  assert.match(taskScript, /points:\s*Number/);

  const profileTemplate = read("miniprogram/pages/profile/index.wxml");
  assert.match(profileTemplate, /bindtap="openPointsAdmin"/);
  const pointsTemplate = read("miniprogram/pages/points-admin/index.wxml");
  const pointsScript = read("miniprogram/pages/points-admin/index.js");
  assert.match(pointsTemplate, /奖励积分/);
  assert.match(pointsTemplate, /扣减积分/);
  assert.match(pointsScript, /adjustUserPoints/);

  const domainSource = read("cloudfunctions/labApi/domain.js");
  assert.match(domainSource, /case "adjustUserPoints"/);
  assert.match(domainSource, /sourceType:\s*"manual_adjustment"/);
  assert.match(domainSource, /sourceType:\s*awardedPoints === 0 \? "task" : "task_revalue"/);
});

test("最高管理员可安全删除没有业务数据的待审核账号", () => {
  const memberTemplate = read("miniprogram/pages/admin-members/index.wxml");
  const memberScript = read("miniprogram/pages/admin-members/index.js");
  const cloudStore = read("miniprogram/services/cloud-store.js");
  const cloudDomain = read("cloudfunctions/labApi/domain.js");
  assert.match(memberTemplate, /bindtap="manageMember"/);
  assert.match(memberScript, /永久删除待审核账号/);
  assert.match(memberScript, /deletePendingMember/);
  assert.match(cloudStore, /deletePendingUser/);
  assert.match(cloudDomain, /case "deletePendingUser"/);
  assert.match(cloudDomain, /pendingUserHasBusinessData/);
});
