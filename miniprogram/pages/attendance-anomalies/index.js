const store = require("../../services/backend");
const { requireAdmin } = require("../../utils/auth");
const { formatDateTime, attendanceResolutionLabel } = require("../../utils/presenters");

function present(entry) {
  return Object.assign({}, entry, {
    checkInText: formatDateTime(entry.checkInAt),
    rulesText: entry.ruleNames.join("、"),
    resolutionLabel: attendanceResolutionLabel(entry.resolutionAction),
    resolvedText: formatDateTime(entry.resolvedAt),
  });
}

Page({
  data: {
    status: "pending", userId: "", date: "", entries: [], total: 0, hasMore: false,
    loading: false, error: "", selected: null, history: null, historyLoading: false,
    historyError: "", startTime: "", endTime: "", resolution: "", decision: "count", busy: false,
  },

  onLoad(options) {
    this.pendingAnomalyId = options.anomalyId || "";
    this.setData({ userId: options.userId || "", date: options.date || "" });
  },

  async onShow() {
    if (!await requireAdmin()) return;
    await this.load();
    if (this.pendingAnomalyId) {
      const id = this.pendingAnomalyId;
      this.pendingAnomalyId = "";
      await this.openAnomaly({ currentTarget: { dataset: { id } } });
    }
  },

  async load(append) {
    const revision = (this.loadRevision || 0) + 1;
    this.loadRevision = revision;
    this.setData({ loading: true, error: "" });
    try {
      const result = await store.getAttendanceAnomalies({
        status: this.data.status, userId: this.data.userId, date: this.data.date,
        offset: append ? this.data.entries.length : 0, limit: 50,
      });
      if (revision !== this.loadRevision) return;
      const entries = (append ? this.data.entries : []).concat(result.entries.map(present));
      this.setData({ entries, total: result.total, hasMore: entries.length < result.total });
    } catch (error) {
      if (revision === this.loadRevision) this.setData({ error: error.message });
    } finally {
      if (revision === this.loadRevision) this.setData({ loading: false });
    }
  },

  loadMore() { if (!this.data.loading && this.data.hasMore) return this.load(true); },
  refresh() { return this.load(); },
  async selectStatus(event) {
    if (this.data.busy) return;
    this.closeDetail();
    this.setData({ status: event.currentTarget.dataset.status, entries: [] });
    await this.load();
  },
  async onDateChange(event) { this.setData({ date: event.detail.value }); await this.load(); },
  async clearFilter() { this.setData({ date: "", userId: "" }); await this.load(); },

  async openAnomaly(event) {
    if (this.data.busy) return;
    const entry = this.data.entries.find((item) => item.id === event.currentTarget.dataset.id ||
      item.anomalyIds.includes(event.currentTarget.dataset.id));
    if (!entry) return;
    this.setData({ selected: entry, history: null, historyLoading: true, historyError: "",
      startTime: formatDateTime(entry.checkInAt).slice(11, 16),
      endTime: entry.scheduledEndAt ? formatDateTime(entry.scheduledEndAt).slice(11, 16) : "",
      resolution: "", decision: "count" });
    try {
      const history = await store.getAttendanceHistory({ userId: entry.userId,
        startDate: entry.date, endDate: entry.date });
      if (!this.data.selected || this.data.selected.id !== entry.id) return;
      history.records = history.records.map((item) => Object.assign({}, item, {
        checkInText: formatDateTime(item.checkInAt), checkOutText: formatDateTime(item.checkOutAt) || "未签退",
      }));
      this.setData({ history });
    } catch (error) {
      if (this.data.selected && this.data.selected.id === entry.id) this.setData({ historyError: error.message });
    } finally {
      if (this.data.selected && this.data.selected.id === entry.id) this.setData({ historyLoading: false });
    }
  },

  closeDetail() {
    if (this.data.busy) return;
    this.setData({ selected: null, history: null, historyError: "" });
  },
  noop() {},
  onTimeChange(event) { this.setData({ [event.currentTarget.dataset.field]: event.detail.value }); },
  onResolutionInput(event) { this.setData({ resolution: event.detail.value }); },
  selectDecision(event) { this.setData({ decision: event.currentTarget.dataset.decision }); },

  async submitResolution() {
    if (this.data.busy || !this.data.selected || this.data.selected.resolvedAt) return;
    if (this.data.historyLoading || !this.data.history || this.data.historyError) {
      wx.showToast({ title: "请先成功加载当天记录再处理", icon: "none" });
      return;
    }
    const selected = this.data.selected;
    const decision = this.data.decision;
    const resolution = this.data.resolution.trim();
    if (!resolution || (decision === "count" && (!this.data.startTime || !this.data.endTime))) {
      wx.showToast({ title: "请填写核验时间和处理说明", icon: "none" });
      return;
    }
    this.setData({ busy: true });
    try {
      const confirmed = await new Promise((resolve) => wx.showModal({
        title: decision === "count" ? "确认补记有效时长" : "确认作废本次打卡",
        content: `${selected.nickname} · ${selected.date}\n${decision === "count" ? `${this.data.startTime} 至 ${this.data.endTime}，按有效时段去重计时` : "本次异常不计时"}\n${resolution}`,
        confirmText: "确认处理", success: (result) => resolve(result.confirm), fail: () => resolve(false),
      }));
      if (!confirmed) return;
      const result = await store.resolveAttendanceAnomaly({ anomalyId: selected.id, decision, resolution,
        checkInAt: decision === "count" ? `${selected.date}T${this.data.startTime}:00+08:00` : "",
        checkOutAt: decision === "count" ? `${selected.date}T${this.data.endTime}:00+08:00` : "",
      });
      wx.showToast({ title: decision === "count" ? `已补记${result.creditedMinutes}分钟` : "本次打卡已作废", icon: "none" });
      this.setData({ selected: null, history: null });
      await this.load();
    } catch (error) {
      wx.showToast({ title: error.message, icon: "none" });
    } finally {
      this.setData({ busy: false });
    }
  },
});
