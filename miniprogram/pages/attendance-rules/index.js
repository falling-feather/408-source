const store = require("../../services/backend");
const { requireUser } = require("../../utils/auth");
const { isAdminRole } = require("../../config/auth");
const { getCurrentLocation } = require("../../utils/location");

const WEEKDAYS = [
  { value: 1, label: "一" },
  { value: 2, label: "二" },
  { value: 3, label: "三" },
  { value: 4, label: "四" },
  { value: 5, label: "五" },
  { value: 6, label: "六" },
  { value: 0, label: "日" },
];

function localSlotId() {
  return `slot-local-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
}

function blankSlot(index) {
  return {
    id: localSlotId(),
    name: index ? `时段${index + 1}` : "日常时段",
    startTime: "08:00",
    endTime: "18:00",
    flexMinutes: "0",
  };
}

function blankForm(groupId) {
  return {
    id: "",
    name: "日常打卡",
    scope: "group",
    groupId: groupId || "",
    weekdays: [0, 1, 2, 3, 4, 5, 6],
    timeSlots: [blankSlot(0)],
    latitude: "",
    longitude: "",
    radiusMeters: "100",
  };
}

function weekdayOptions(selected) {
  const values = Array.isArray(selected) ? selected.map(Number) : [];
  return WEEKDAYS.map((item) => Object.assign({}, item, {
    selected: values.includes(item.value),
  }));
}

function weekdayText(values) {
  const days = Array.isArray(values) ? values.map(Number) : [];
  if (days.length === 7) return "每天";
  return WEEKDAYS.filter((item) => days.includes(item.value))
    .map((item) => `周${item.label}`).join("、") || "未选择日期";
}

function presentRule(rule) {
  const slots = Array.isArray(rule.timeSlots) && rule.timeSlots.length
    ? rule.timeSlots
    : [{
      id: `${rule.id}-slot-1`,
      name: "默认时段",
      startTime: rule.startTime,
      endTime: rule.endTime,
      flexMinutes: rule.flexMinutes,
    }];
  return Object.assign({}, rule, {
    timeSlots: slots,
    weekdayText: weekdayText(rule.weekdays),
    scheduleText: slots.map((slot) =>
      `${slot.name} ${slot.startTime}–${slot.endTime}${Number(slot.flexMinutes || 0) ? `（前后弹性${slot.flexMinutes}分钟）` : ""}`,
    ).join("；"),
  });
}

Page({
  data: {
    user: null,
    canManage: false,
    isAdmin: false,
    rules: [],
    groups: [],
    scopeOptions: [],
    scopeIndex: 0,
    groupIndex: 0,
    weekdayOptions: weekdayOptions([0, 1, 2, 3, 4, 5, 6]),
    form: blankForm(""),
    saving: false,
  },

  async onShow() {
    const user = await requireUser();
    if (!user) return;
    const isAdmin = isAdminRole(user.role);
    const groups = store.listGroups();
    const ownGroup = store.getUserGroup(user.id);
    const canManage = isAdmin || Boolean(user.isGroupLeader && ownGroup);
    if (!canManage) {
      wx.showToast({ title: "仅管理员或小组长可管理打卡规则", icon: "none" });
      setTimeout(() => wx.navigateBack(), 350);
      return;
    }
    const scopeOptions = isAdmin
      ? [{ label: "全体成员", value: "global" }, { label: "指定小组", value: "group" }]
      : [{ label: "我的小组", value: "group" }];
    const previous = this.data.form && this.data.form.id
      ? this.data.form
      : Object.assign(blankForm(ownGroup && ownGroup.id), {
        scope: isAdmin ? "global" : "group",
      });
    const groupIndex = Math.max(0, groups.findIndex(
      (group) => group.id === previous.groupId,
    ));
    const scopeIndex = Math.max(0, scopeOptions.findIndex(
      (option) => option.value === previous.scope,
    ));
    this.setData({
      user,
      isAdmin,
      canManage,
      rules: store.listAttendanceRules().map(presentRule),
      groups,
      scopeOptions,
      scopeIndex,
      groupIndex,
      weekdayOptions: weekdayOptions(previous.weekdays),
      form: previous,
    });
  },

  onFieldInput(event) {
    const field = event.currentTarget.dataset.field;
    this.setData({ [`form.${field}`]: event.detail.value });
  },

  onSlotInput(event) {
    const index = Number(event.currentTarget.dataset.index);
    const field = event.currentTarget.dataset.field;
    this.setData({ [`form.timeSlots[${index}].${field}`]: event.detail.value });
  },

  onSlotTimeChange(event) {
    const index = Number(event.currentTarget.dataset.index);
    const field = event.currentTarget.dataset.field;
    this.setData({ [`form.timeSlots[${index}].${field}`]: event.detail.value });
  },

  addTimeSlot() {
    if (this.data.form.timeSlots.length >= 12) {
      wx.showToast({ title: "每条规则最多 12 个时段", icon: "none" });
      return;
    }
    const timeSlots = this.data.form.timeSlots.concat(
      blankSlot(this.data.form.timeSlots.length),
    );
    this.setData({ "form.timeSlots": timeSlots });
  },

  removeTimeSlot(event) {
    if (this.data.form.timeSlots.length <= 1) {
      wx.showToast({ title: "至少保留一个打卡时段", icon: "none" });
      return;
    }
    const timeSlots = this.data.form.timeSlots.slice();
    timeSlots.splice(Number(event.currentTarget.dataset.index), 1);
    this.setData({ "form.timeSlots": timeSlots });
  },

  toggleWeekday(event) {
    const value = Number(event.currentTarget.dataset.value);
    const selected = new Set((this.data.form.weekdays || []).map(Number));
    if (selected.has(value)) selected.delete(value);
    else selected.add(value);
    const weekdays = Array.from(selected).sort((a, b) => a - b);
    this.setData({
      "form.weekdays": weekdays,
      weekdayOptions: weekdayOptions(weekdays),
    });
  },

  onScopeChange(event) {
    const scopeIndex = Number(event.detail.value || 0);
    const option = this.data.scopeOptions[scopeIndex];
    if (!option) return;
    const group = this.data.groups[this.data.groupIndex];
    this.setData({
      scopeIndex,
      "form.scope": option.value,
      "form.groupId": option.value === "group" ? (group && group.id) || "" : "",
    });
  },

  onGroupChange(event) {
    const groupIndex = Number(event.detail.value || 0);
    const group = this.data.groups[groupIndex];
    if (!group) return;
    this.setData({ groupIndex, "form.groupId": group.id });
  },

  async fillCurrentLocation() {
    try {
      wx.showLoading({ title: "读取坐标" });
      const location = await getCurrentLocation();
      this.setData({
        "form.latitude": String(location.latitude),
        "form.longitude": String(location.longitude),
      });
      wx.showToast({ title: "已写入当前位置", icon: "success" });
    } catch (error) {
      wx.showToast({ title: error.message || "无法读取当前位置", icon: "none" });
    } finally {
      wx.hideLoading();
    }
  },

  clearLocation() {
    this.setData({ "form.latitude": "", "form.longitude": "" });
  },

  editRule(event) {
    const rule = this.data.rules.find(
      (item) => item.id === event.currentTarget.dataset.id,
    );
    if (!rule) return;
    const scopeIndex = Math.max(0, this.data.scopeOptions.findIndex(
      (option) => option.value === rule.scope,
    ));
    const groupIndex = Math.max(0, this.data.groups.findIndex(
      (group) => group.id === rule.groupId,
    ));
    const form = {
      id: rule.id,
      name: rule.name,
      scope: rule.scope,
      groupId: rule.groupId || "",
      weekdays: (rule.weekdays || [0, 1, 2, 3, 4, 5, 6]).map(Number),
      timeSlots: rule.timeSlots.map((slot) => ({
        id: slot.id,
        name: slot.name,
        startTime: slot.startTime,
        endTime: slot.endTime,
        flexMinutes: String(slot.flexMinutes || 0),
      })),
      latitude: rule.latitude === null ? "" : String(rule.latitude),
      longitude: rule.longitude === null ? "" : String(rule.longitude),
      radiusMeters: String(rule.radiusMeters || 100),
    };
    this.setData({
      scopeIndex,
      groupIndex,
      form,
      weekdayOptions: weekdayOptions(form.weekdays),
    });
  },

  copyRule(event) {
    this.editRule(event);
    const form = Object.assign({}, this.data.form, {
      id: "",
      name: `${this.data.form.name}副本`,
      timeSlots: this.data.form.timeSlots.map((slot, index) => Object.assign({}, slot, {
        id: localSlotId(),
        name: slot.name || `时段${index + 1}`,
      })),
    });
    this.setData({ form });
  },

  newRule() {
    const ownGroup = this.data.user && store.getUserGroup(this.data.user.id);
    const form = Object.assign(blankForm(ownGroup && ownGroup.id), {
      scope: this.data.isAdmin ? "global" : "group",
    });
    this.setData({
      form,
      scopeIndex: 0,
      weekdayOptions: weekdayOptions(form.weekdays),
    });
  },

  async saveRule() {
    if (this.data.saving) return;
    const form = Object.assign({}, this.data.form, {
      weekdays: (this.data.form.weekdays || []).map(Number),
      timeSlots: this.data.form.timeSlots.map((slot) => Object.assign({}, slot)),
    });
    const scope = this.data.scopeOptions[this.data.scopeIndex];
    form.scope = scope ? scope.value : form.scope;
    if (form.scope === "group") {
      const group = this.data.groups[this.data.groupIndex];
      form.groupId = form.groupId || (group && group.id) || "";
    } else {
      form.groupId = "";
    }
    this.setData({ saving: true });
    try {
      await store.saveAttendanceRule(form);
      wx.showToast({ title: "打卡规则已保存", icon: "success" });
      this.newRule();
      await this.onShow();
    } catch (error) {
      wx.showToast({ title: error.message || "保存失败", icon: "none" });
    } finally {
      this.setData({ saving: false });
    }
  },

  deleteRule(event) {
    const ruleId = event.currentTarget.dataset.id;
    wx.showModal({
      title: "删除打卡规则",
      content: "删除后不影响已经产生的历史打卡时长，确认继续吗？",
      confirmColor: "#d92d20",
      success: async (result) => {
        if (!result.confirm) return;
        try {
          await store.deleteAttendanceRule(ruleId);
          wx.showToast({ title: "已删除", icon: "success" });
          await this.onShow();
        } catch (error) {
          wx.showToast({ title: error.message, icon: "none" });
        }
      },
    });
  },
});
