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
  assert.equal(runtime.auth.loginFunctionName, "wechatLogin");
  assert.equal(runtime.auth.allowLocalPreviewFallback, false);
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
  assert.match(homeSource, /getCurrentLocation/);
  const homeTemplate = read("miniprogram/pages/index/index.wxml");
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
  assert.match(formStyle, /grid-template-columns:\s*26rpx minmax\(0, 1fr\) 84rpx 56rpx/);
  assert.match(formStyle, /\.stage-name-input[\s\S]*width: 100%[\s\S]*min-width: 0/);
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

  const memberStyle = read("miniprogram/pages/admin-members/index.wxss");
  assert.doesNotMatch(memberStyle, /flex:\s*0 0 216rpx/);
  assert.match(memberStyle, /\.member-actions[\s\S]*min-width: 0[\s\S]*max-width: none/);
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
