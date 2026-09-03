const assert = require("node:assert/strict");
const test = require("node:test");

const { formatDateTime } = require("../miniprogram/utils/presenters");

test("云端 UTC 时间统一显示为北京时间 UTC+8", () => {
  assert.equal(
    formatDateTime("2026-07-18T14:00:52.000Z"),
    "2026-07-18 22:00",
  );
  assert.equal(
    formatDateTime("2026-07-18T20:30:00.000Z"),
    "2026-07-19 04:30",
  );
});

test("无法解析的旧时间仍保留兼容显示", () => {
  assert.equal(formatDateTime("legacy-time"), "legacy-time");
  assert.equal(formatDateTime(""), "");
});
