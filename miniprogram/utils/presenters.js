const { roleLabel } = require("../config/auth");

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
  return String(value).replace("T", " ").slice(0, 16);
}

function stageStatusLabel(status) {
  return STAGE_STATUS_LABELS[status] || "未知状态";
}

function stageStatusTone(status) {
  return STAGE_STATUS_TONES[status] || "muted";
}

function competitionStatus(competition) {
  const today = new Date().toISOString().slice(0, 10);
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

module.exports = {
  roleLabel,
  formatDateTime,
  stageStatusLabel,
  stageStatusTone,
  competitionStatus,
  participationLabel,
  formatFileSize,
};
