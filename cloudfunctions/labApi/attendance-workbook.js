const ExcelJS = require("exceljs");
const CHINA_TIME_OFFSET_MS = 8 * 60 * 60 * 1000;

function formatChinaTime(value) {
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) return "";
  const shifted = new Date(parsed.getTime() + CHINA_TIME_OFFSET_MS);
  const pad = (number) => String(number).padStart(2, "0");
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())} ${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}`;
}

function excelChinaDate(value) {
  const parsed = new Date(value);
  // Excel 日期数值没有时区；将北京时间写入 UTC 字段，避免 ExcelJS 按 UTC
  // 序列化后显示提前八小时，或把中国自然日的午夜显示为前一天。
  return Number.isFinite(parsed.getTime())
    ? new Date(parsed.getTime() + CHINA_TIME_OFFSET_MS)
    : null;
}

function styleWorksheet(sheet, title, subtitle, headers, rows) {
  sheet.views = [{ state: "frozen", ySplit: 4, showGridLines: false }];
  sheet.mergeCells(1, 1, 1, headers.length);
  const titleCell = sheet.getCell(1, 1);
  titleCell.value = title;
  titleCell.font = {
    name: "Microsoft YaHei",
    size: 16,
    bold: true,
    color: { argb: "FF17304F" },
  };
  titleCell.alignment = { vertical: "middle", horizontal: "left" };
  sheet.getRow(1).height = 30;
  sheet.mergeCells(2, 1, 2, headers.length);
  const subtitleCell = sheet.getCell(2, 1);
  subtitleCell.value = subtitle;
  subtitleCell.font = {
    name: "Microsoft YaHei",
    size: 10,
    color: { argb: "FF718096" },
  };
  sheet.getRow(2).height = 24;
  const headerRow = sheet.getRow(4);
  headerRow.values = headers;
  headerRow.height = 25;
  headerRow.eachCell((cell) => {
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF4A83F3" } };
    cell.font = { name: "Microsoft YaHei", bold: true, color: { argb: "FFFFFFFF" } };
    cell.alignment = { vertical: "middle", horizontal: "center" };
  });
  rows.forEach((values) => sheet.addRow(values));
  const lastRow = Math.max(4, sheet.rowCount);
  if (lastRow <= 4) return;
  sheet.autoFilter = {
    from: { row: 4, column: 1 },
    to: { row: lastRow, column: headers.length },
  };
  for (let rowIndex = 5; rowIndex <= lastRow; rowIndex += 1) {
    const row = sheet.getRow(rowIndex);
    row.height = 22;
    row.font = { name: "Microsoft YaHei", size: 10, color: { argb: "FF2F435D" } };
    if (rowIndex % 2 === 0) {
      row.eachCell((cell) => {
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF5F9FF" } };
      });
    }
    row.eachCell((cell) => {
      cell.alignment = { vertical: "middle", horizontal: "left", wrapText: true };
      cell.border = { bottom: { style: "hair", color: { argb: "FFDDE7F1" } } };
    });
  }
}

async function createAttendanceWorkbook(data) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "408实验室协作小程序";
  workbook.created = new Date();
  workbook.modified = new Date();
  workbook.properties.date1904 = false;
  const report = data.report;
  const subtitle = `${report.startDate} 至 ${report.endDate} · 导出时间 ${formatChinaTime(report.generatedAt)}`;

  const summary = workbook.addWorksheet("成员汇总");
  const summaryRows = report.rows.map((row, index) => [
    index + 1,
    row.user.nickname,
    row.user.groupName || "未分组",
    row.totalMinutes,
    { formula: `D${index + 5}/60` },
    row.activeDays,
    row.anomalyCount,
  ]);
  styleWorksheet(
    summary,
    "实验室成员打卡汇总",
    subtitle,
    ["排名", "成员", "小组", "累计分钟", "折合小时", "有效打卡日", "未处理异常"],
    summaryRows,
  );
  summary.columns = [
    { width: 9 }, { width: 18 }, { width: 22 }, { width: 14 },
    { width: 14 }, { width: 15 }, { width: 15 },
  ];
  summary.getColumn(4).numFmt = "0";
  summary.getColumn(5).numFmt = "0.00";
  summary.getColumn(6).numFmt = "0";
  summary.getColumn(7).numFmt = "0";

  const daily = workbook.addWorksheet("每日明细");
  const dailyRows = [];
  report.rows.forEach((row) => {
    (row.daily || []).forEach((item) => {
      dailyRows.push([
        row.user.nickname,
        row.user.groupName || "未分组",
        excelChinaDate(`${item.date}T00:00:00+08:00`),
        item.minutes,
        { formula: `D${dailyRows.length + 5}/60` },
      ]);
    });
  });
  styleWorksheet(
    daily,
    "每日有效打卡明细",
    subtitle,
    ["成员", "小组", "日期", "有效分钟", "折合小时"],
    dailyRows,
  );
  daily.columns = [
    { width: 18 }, { width: 22 }, { width: 14 }, { width: 14 }, { width: 14 },
  ];
  daily.getColumn(3).numFmt = "yyyy-mm-dd";
  daily.getColumn(4).numFmt = "0";
  daily.getColumn(5).numFmt = "0.00";

  const sessions = workbook.addWorksheet("会话与修正");
  const sessionRows = data.sessions.map((item) => [
    "正常会话",
    item.nickname,
    excelChinaDate(`${item.date}T00:00:00+08:00`),
    excelChinaDate(item.checkInAt),
    excelChinaDate(item.checkOutAt),
    item.minutes,
    `${item.ruleName}${item.slotName ? ` · ${item.slotName}` : ""}`,
  ]);
  data.adjustments.forEach((item) => sessionRows.push([
    "管理员修正",
    item.nickname,
    excelChinaDate(`${item.date}T00:00:00+08:00`),
    excelChinaDate(item.createdAt),
    null,
    Number(item.minutes || 0),
    `${item.reason}（${item.creatorName}）`,
  ]));
  data.anomalies.forEach((item) => sessionRows.push([
    "未签退异常",
    item.nickname,
    excelChinaDate(`${item.date}T00:00:00+08:00`),
    excelChinaDate(item.checkInAt),
    null,
    0,
    `${item.ruleName || "打卡规则"}${item.slotName ? ` · ${item.slotName}` : ""}；超出弹性范围后清除；${item.resolvedAt ? `已处理：${item.resolution || "管理员已核对"}` : "待管理员处理"}`,
  ]));
  sessionRows.sort((a, b) => Number(a[2] || 0) - Number(b[2] || 0));
  styleWorksheet(
    sessions,
    "打卡会话、修正与异常记录",
    subtitle,
    ["记录类型", "成员", "日期", "开始/操作时间", "签退时间", "分钟变化", "说明"],
    sessionRows,
  );
  sessions.columns = [
    { width: 16 }, { width: 18 }, { width: 14 }, { width: 22 },
    { width: 22 }, { width: 14 }, { width: 42 },
  ];
  sessions.getColumn(3).numFmt = "yyyy-mm-dd";
  sessions.getColumn(4).numFmt = "yyyy-mm-dd hh:mm";
  sessions.getColumn(5).numFmt = "yyyy-mm-dd hh:mm";
  sessions.getColumn(6).numFmt = "0;[Red]-0";
  return workbook.xlsx.writeBuffer();
}

module.exports = {
  createAttendanceWorkbook,
  formatChinaTime,
};
