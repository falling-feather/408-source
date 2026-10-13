const { roleLabel } = require("../config/auth");

const CHINA_TIME_OFFSET_MS = 8 * 60 * 60 * 1000;

const STAGE_STATUS_LABELS = {
  locked: "未解锁",
  pending: "待提交",
  submitted: "待审核",
  rejected: "需修改",
  approved: "已完成",
};

const STAGE_STATUS_TONES = {
  locked: "muted",
  pending: "warning",
  submitted: "primary",
  rejected: "danger",
  approved: "success",
};

const PARTICIPATION_LABELS = {
  individual: "仅个人参与",
  team: "仅组队参与",
  both: "个人或组队参与",
};

function formatDateTime(value) {
  if (!value) return "";
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) {
    return String(value).replace("T", " ").slice(0, 16);
  }
  const chinaTime = new Date(parsed.getTime() + CHINA_TIME_OFFSET_MS);
  const pad = (number) => String(number).padStart(2, "0");
  return [
    chinaTime.getUTCFullYear(),
    pad(chinaTime.getUTCMonth() + 1),
    pad(chinaTime.getUTCDate()),
  ].join("-") + " " + [
    pad(chinaTime.getUTCHours()),
    pad(chinaTime.getUTCMinutes()),
  ].join(":");
}

function chinaDateKey(value) {
  const parsed = value ? new Date(value) : new Date();
  if (!Number.isFinite(parsed.getTime())) return "";
  return new Date(parsed.getTime() + CHINA_TIME_OFFSET_MS)
    .toISOString()
    .slice(0, 10);
}

function stageStatusLabel(status) {
  return STAGE_STATUS_LABELS[status] || "未知状态";
}

function stageStatusTone(status) {
  return STAGE_STATUS_TONES[status] || "muted";
}

function competitionStatus(competition) {
  const today = chinaDateKey();
  if (today > competition.endDate) {
    return { label: "已结束", tone: "muted" };
  }
  if (today < competition.startDate) {
    return { label: "即将开始", tone: "warning" };
  }
  return { label: "进行中", tone: "success" };
}

function participationLabel(mode) {
  return PARTICIPATION_LABELS[mode] || PARTICIPATION_LABELS.both;
}

function formatFileSize(size) {
  const value = Number(size || 0);
  if (!value) return "";
  if (value < 1024) return value + " B";
  if (value < 1024 * 1024) return (value / 1024).toFixed(1) + " KB";
  return (value / 1024 / 1024).toFixed(1) + " MB";
}

function attendanceResolutionLabel(action) {
  return { count: "已补记", cancel: "已作废", note: "已核对" }[action] || "待处理";
}

module.exports = {
  roleLabel,
  formatDateTime,
  stageStatusLabel,
  stageStatusTone,
  competitionStatus,
  participationLabel,
  formatFileSize,
  attendanceResolutionLabel,
};
