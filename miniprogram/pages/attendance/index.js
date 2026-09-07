const store = require("../../services/backend");
const { requireUser } = require("../../utils/auth");
const { isAdminRole } = require("../../config/auth");
const { formatDateTime } = require("../../utils/presenters");
const {
  recentCalendarMonthRange,
  buildHeatmap,
} = require("../../utils/attendance-heatmap");

function formatMinutes(minutes) {
  const value = Math.max(0, Number(minutes || 0));
  const hours = Math.floor(value / 60);
  const rest = value % 60;
  return hours ? `${hours}小时${rest}分` : `${rest}分`;
}

Page({
  data: {
    user: null,
    targetUser: null,
    targetUserId: "",
    isAdmin: false,
    loading: true,
    weeks: [],
    totalText: "0分",
    activeDays: 0,
    averageText: "0分",
    rangeText: "",
    selectedDate: "",
    selectedMinutes: 0,
    selectedMinutesText: "",
    selectedHistory: null,
    correctionMinutes: "",
    correctionReason: "",
    correcting: false,
    resolvingAnomalyId: "",
  },

  onLoad(options) {
    this.setData({ targetUserId: options.userId || "" });
  },

  async onShow() {
    const user = await requireUser();
    if (!user) return;
    const isAdmin = isAdminRole(user.role);
    const targetUserId = this.data.targetUserId || user.id;
    if (!isAdmin && targetUserId !== user.id) {
      wx.showToast({ title: "只能查看自己的打卡记录", icon: "none" });
      wx.navigateBack();
      return;
    }
    this.setData({ user, isAdmin, targetUserId, loading: true });
    try {
      const range = recentCalendarMonthRange();
      const report = await store.getAttendanceReport({
        period: "custom",
        startDate: range.startDate,
        endDate: range.endDate,
        userId: targetUserId,
        includeDaily: true,
      });
      const row = report.rows[0] || { user: store.getUser(targetUserId), daily: [], totalMinutes: 0, activeDays: 0 };
      this.setData({
        targetUser: row.user,
        weeks: buildHeatmap(row.daily || [], report.startDate, report.endDate),
        totalText: formatMinutes(row.totalMinutes),
        activeDays: row.activeDays || 0,
        averageText: formatMinutes(row.activeDays ? Math.round(row.totalMinutes / row.activeDays) : 0),
        rangeText: `${report.startDate} 至 ${report.endDate}`,
      });
      wx.setNavigationBarTitle({ title: targetUserId === user.id ? "我的打卡" : `${row.user.nickname}的打卡` });
    } catch (error) {
      wx.showToast({ title: error.message, icon: "none" });
    } finally {
      this.setData({ loading: false });
    }
  },

  async openDay(event) {
    const date = event.currentTarget.dataset.date;
    if (!date) return;
    const minutes = Number(event.currentTarget.dataset.minutes || 0);
    await this.loadDay(date, minutes);
  },

  async loadDay(date, minutes) {
    this.setData({
      selectedDate: date,
      selectedMinutes: Number(minutes || 0),
      selectedMinutesText: formatMinutes(minutes),
      selectedHistory: { records: [], adjustments: [], anomalies: [] },
    });
    try {
      const history = await store.getAttendanceHistory({
        userId: this.data.targetUserId,
        startDate: date,
        endDate: date,
      });
      history.records = (history.records || []).map((record) => Object.assign({}, record, {
        checkInText: formatDateTime(record.checkInAt),
        checkOutText: record.checkOutAt ? formatDateTime(record.checkOutAt) : "未签退",
      }));
      history.anomalies = (history.anomalies || []).map((item) => Object.assign({}, item, {
        detectedText: formatDateTime(item.detectedAt),
        resolvedText: item.resolvedAt ? formatDateTime(item.resolvedAt) : "",
      }));
      history.adjustments = (history.adjustments || []).map((item) => Object.assign({}, item, {
        minutesText: `${Number(item.minutes || 0) > 0 ? "+" : ""}${Number(item.minutes || 0)}分`,
        createdText: formatDateTime(item.createdAt),
      }));
      history.unresolvedAnomalyCount = history.anomalies.filter(
        (item) => !item.resolvedAt,
      ).length;
      this.setData({ selectedHistory: history });
    } catch (error) {
      wx.showToast({ title: error.message, icon: "none" });
    }
  },

  closeDay() {
    this.setData({
      selectedDate: "",
      selectedMinutes: 0,
      selectedHistory: null,
      correctionMinutes: "",
      correctionReason: "",
      resolvingAnomalyId: "",
    });
  },

  noop() {},
  onCorrectionInput(event) { this.setData({ [event.currentTarget.dataset.field]: event.detail.value }); },

  async submitCorrection() {
    if (this.data.correcting) return;
    const minutes = Number(this.data.correctionMinutes);
    if (!Number.isInteger(minutes) || !minutes) {
      wx.showToast({ title: "请输入非零整数分钟", icon: "none" });
      return;
    }
    this.setData({ correcting: true });
    try {
      await store.adjustAttendance({
        userId: this.data.targetUserId,
        date: this.data.selectedDate,
        minutes,
        reason: this.data.correctionReason,
      });
      wx.showToast({ title: "打卡时长已修正", icon: "success" });
      this.closeDay();
      await this.onShow();
    } catch (error) {
      wx.showToast({ title: error.message, icon: "none" });
    } finally {
      this.setData({ correcting: false });
    }
  },

  async resolveAnomaly(event) {
    if (!this.data.isAdmin || this.data.resolvingAnomalyId) return;
    const anomalyId = String(event.currentTarget.dataset.id || "");
    if (!anomalyId) return;
    const confirmation = await new Promise((resolve) => {
      wx.showModal({
        title: "处理未签退异常",
        content: "请填写核对结果。异常记录会保留，仅改变处理状态。",
        editable: true,
        placeholderText: "例如：已与本人核对，不计入有效时长",
        confirmText: "标记已处理",
        success: resolve,
        fail: () => resolve({ confirm: false }),
      });
    });
    if (!confirmation.confirm) return;
    const resolution = String(confirmation.content || "").trim();
    if (!resolution) {
      wx.showToast({ title: "请填写处理说明", icon: "none" });
      return;
    }
    this.setData({ resolvingAnomalyId: anomalyId });
    try {
      await store.resolveAttendanceAnomaly({ anomalyId, resolution });
      wx.showToast({ title: "异常已处理", icon: "success" });
      await this.loadDay(this.data.selectedDate, this.data.selectedMinutes);
    } catch (error) {
      wx.showToast({ title: error.message, icon: "none" });
    } finally {
      this.setData({ resolvingAnomalyId: "" });
    }
  },
});
