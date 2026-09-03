const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const cloudFunctionRoot = path.join(__dirname, "..", "cloudfunctions", "labApi");
const ExcelJS = require(require.resolve("exceljs", { paths: [cloudFunctionRoot] }));
const { createAttendanceWorkbook } = require(
  "../cloudfunctions/labApi/attendance-workbook",
);

test("attendance Excel export produces readable summary, daily and session sheets", async () => {
  const buffer = await createAttendanceWorkbook({
    report: {
      startDate: "2026-08-24",
      endDate: "2026-08-30",
      generatedAt: "2026-08-31T01:02:03.000Z",
      rows: [{
        user: { nickname: "测试成员", groupName: "测试小组" },
        totalMinutes: 90,
        activeDays: 1,
        anomalyCount: 1,
        daily: [{ date: "2026-08-24", minutes: 90 }],
      }],
    },
    sessions: [{
      nickname: "测试成员",
      date: "2026-08-24",
      checkInAt: "2026-08-24T01:00:00.000Z",
      checkOutAt: "2026-08-24T02:30:00.000Z",
      minutes: 90,
      ruleName: "实验室",
      slotName: "上午",
    }],
    adjustments: [{
      nickname: "测试成员",
      date: "2026-08-25",
      createdAt: "2026-08-25T03:00:00.000Z",
      minutes: -10,
      reason: "重复记录修正",
      creatorName: "管理员",
    }],
    anomalies: [{
      nickname: "测试成员",
      date: "2026-08-26",
      checkInAt: "2026-08-26T01:00:00.000Z",
      ruleName: "实验室",
      slotName: "上午",
    }],
  });
  assert.ok(Buffer.from(buffer).length > 5000);

  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  assert.deepEqual(
    workbook.worksheets.map((sheet) => sheet.name),
    ["成员汇总", "每日明细", "会话与修正"],
  );
  const summary = workbook.getWorksheet("成员汇总");
  assert.equal(summary.getCell("B5").value, "测试成员");
  assert.equal(summary.getCell("D5").value, 90);
  assert.deepEqual(summary.getCell("E5").value, { formula: "D5/60" });
  assert.equal(summary.views[0].ySplit, 4);

  const daily = workbook.getWorksheet("每日明细");
  assert.equal(daily.getCell("A5").value, "测试成员");
  assert.equal(daily.getCell("D5").value, 90);
  assert.deepEqual(daily.getCell("E5").value, { formula: "D5/60" });

  const sessions = workbook.getWorksheet("会话与修正");
  assert.equal(sessions.rowCount, 7);
  assert.deepEqual(
    [sessions.getCell("A5").value, sessions.getCell("A6").value, sessions.getCell("A7").value],
    ["正常会话", "管理员修正", "未签退异常"],
  );
});
