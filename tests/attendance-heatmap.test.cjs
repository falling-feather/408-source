const test = require("node:test");
const assert = require("node:assert/strict");
const {
  recentCalendarMonthRange,
  buildHeatmap,
} = require("../miniprogram/utils/attendance-heatmap");

test("打卡热力图从当前月份往前两个月的月初开始", () => {
  assert.deepEqual(
    recentCalendarMonthRange("2026-09-05T01:30:00+08:00"),
    { startDate: "2026-07-01", endDate: "2026-09-05" },
  );
  assert.deepEqual(
    recentCalendarMonthRange("2027-01-10T12:00:00+08:00"),
    { startDate: "2026-11-01", endDate: "2027-01-10" },
  );
});

test("打卡热力图只激活自然月统计区间并保留月份标签", () => {
  const weeks = buildHeatmap([
    { date: "2026-07-01", minutes: 90 },
    { date: "2026-08-15", minutes: 300 },
    { date: "2026-09-05", minutes: 500 },
  ], "2026-07-01", "2026-09-05");
  const days = weeks.flatMap((week) => week.days);
  const activeDates = days.filter((day) => day.withinRange).map((day) => day.date);
  assert.equal(activeDates[0], "2026-07-01");
  assert.equal(activeDates.at(-1), "2026-09-05");
  assert.equal(days.find((day) => day.date === "2026-07-01").level, 1);
  assert.equal(days.find((day) => day.date === "2026-08-15").level, 3);
  assert.equal(days.find((day) => day.date === "2026-09-05").level, 4);
  assert.deepEqual(
    weeks.map((week) => week.monthLabel).filter(Boolean),
    ["7月", "8月", "9月"],
  );
});
