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
    const handlerPattern = /(?:bind|catch)(?:tap|input|confirm|change|submit|longpress)="([A-Za-z_$][\w$]*)"/g;
    const handlers = new Set();
    let match;
    while ((match = handlerPattern.exec(wxml))) handlers.add(match[1]);

    handlers.forEach((handler) => {
      const methodPattern = new RegExp(`\\b${handler}\\s*\\(`);
      assert.match(script, methodPattern, `${pagePath} 缺少事件处理器 ${handler}`);
    });
  });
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
