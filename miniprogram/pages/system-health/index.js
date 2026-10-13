const store = require("../../services/backend");
const { getViewer } = require("../../utils/auth");
const { isAdminRole } = require("../../config/auth");
const { formatDateTime } = require("../../utils/presenters");

function formatBytes(bytes) {
  const value = Number(bytes || 0);
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / 1024 / 1024).toFixed(2)} MB`;
}

function presentHealth(health) {
  const statusMeta = {
    healthy: { label: "运行正常", tone: "success" },
    warning: { label: "需要关注", tone: "warning" },
    critical: { label: "需要处理", tone: "danger" },
  };
  const status = statusMeta[health.status] || statusMeta.warning;
  const counts = health.counts || {};
  return Object.assign({}, health, {
    statusLabel: status.label,
    statusTone: status.tone,
    updatedText: formatDateTime(health.updatedAt),
    timerVerifiedText: health.timerVerifiedAt
      ? formatDateTime(health.timerVerifiedAt)
      : "尚未验证",
    documentSizeText: formatBytes(health.documentBytes),
    documentLimitText: formatBytes(health.documentLimitBytes),
    usageBarWidth: `${Math.max(1, Math.min(100, Number(health.usagePercent || 0)))}%`,
    metrics: [
      { key: "activeUsers", label: "启用成员", value: counts.activeUsers || 0 },
      { key: "pendingUsers", label: "待审核成员", value: counts.pendingUsers || 0 },
      { key: "groups", label: "小组", value: counts.groups || 0 },
      { key: "competitions", label: "比赛", value: counts.competitions || 0 },
      { key: "projects", label: "项目", value: counts.projects || 0 },
      { key: "tasks", label: "任务", value: counts.tasks || 0 },
      { key: "notices", label: "通知", value: counts.notices || 0 },
      { key: "attendanceRecords", label: "打卡记录", value: counts.attendanceRecords || 0 },
      { key: "unresolvedAttendanceAnomalies", label: "未处理异常", value: counts.unresolvedAttendanceAnomalies || 0 },
      { key: "auditLogs", label: "审计日志", value: counts.auditLogs || 0 },
      { key: "exportJobs", label: "导出记录", value: counts.exportJobs || 0 },
      { key: "mutationReceipts", label: "幂等凭据", value: counts.mutationReceipts || 0 },
    ],
  });
}

Page({
  data: {
    loading: true,
    error: "",
    health: null,
  },

  async onShow() {
    const user = await getViewer({ force: true });
    if (!user || !isAdminRole(user.role)) {
      wx.showToast({ title: "仅管理员可查看系统健康", icon: "none" });
      wx.navigateBack();
      return;
    }
    await this.refresh();
  },

  async openAttendanceAnomalies() {
    if (!await requireAdmin()) return;
    wx.navigateTo({ url: "/pages/attendance-anomalies/index" });
  },

  async refresh() {
    if (this.refreshing) return;
    this.refreshing = true;
    this.setData({ loading: true, error: "" });
    try {
      const health = await store.getSystemHealth();
      this.setData({ health: presentHealth(health), loading: false });
    } catch (error) {
      this.setData({
        loading: false,
        error: error && error.message || "系统状态获取失败",
      });
    } finally {
      this.refreshing = false;
    }
  },
});
