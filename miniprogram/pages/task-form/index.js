const store = require("../../services/backend");
const { requireUser } = require("../../utils/auth");
const { isAdminRole } = require("../../config/auth");

function defaultDueDate() {
  return new Date(Date.now() + (8 * 60 * 60 + 7 * 86400) * 1000)
    .toISOString()
    .slice(0, 10);
}

function autoTimeParts(value, fallbackDate) {
  const parsed = value ? new Date(value) : null;
  if (!parsed || !Number.isFinite(parsed.getTime())) {
    return { date: fallbackDate, time: "18:00" };
  }
  const chinaTime = new Date(parsed.getTime() + 8 * 60 * 60 * 1000)
    .toISOString();
  return { date: chinaTime.slice(0, 10), time: chinaTime.slice(11, 16) };
}

function toChinaIso(date, time) {
  return new Date(`${date}T${time}:00+08:00`).toISOString();
}

const COMPLETION_RULES = [
  {
    value: "read",
    label: "阅读确认",
    description: "成员查看详情并确认已阅读后完成",
  },
  {
    value: "submission",
    label: "提交即完成",
    description: "成员上传所需材料后立即计为完成",
  },
  {
    value: "review",
    label: "审核后完成",
    description: "材料提交后需管理员或本组组长审核",
  },
  {
    value: "auto",
    label: "自动完成",
    description: "到达指定时间后，任务自动显示为完成",
  },
];

Page({
  data: {
    taskId: "",
    groupId: "",
    title: "",
    description: "",
    dueDate: defaultDueDate(),
    isGroupTask: false,
    groupName: "",
    taskNotice: "",
    titlePlaceholder: "请输入全局任务名称",
    isEditing: false,
    canSetPoints: false,
    completionRules: COMPLETION_RULES,
    completionRule: "read",
    submissionRequirements: "",
    points: 0,
    autoCompleteDate: defaultDueDate(),
    autoCompleteTime: "18:00",
    recurrenceOptions: [
      { value: "none", label: "不重复" },
      { value: "weekly", label: "每周重复" },
      { value: "monthly", label: "每月重复" },
    ],
    recurrenceIndex: 0,
    occurrenceCount: 1,
  },

  async onLoad(options) {
    const user = await requireUser();
    if (!user) return;
    const groupId = options.groupId || "";
    const taskId = options.id || "";
    let group = null;
    if (groupId) {
      group = store.getGroup(groupId);
      if (!group) {
        wx.showToast({ title: "小组不存在", icon: "none" });
        wx.navigateBack();
        return;
      }
      if (!isAdminRole(user.role) && group.leaderId !== user.id) {
        wx.showToast({ title: "仅组长或管理员可管理任务", icon: "none" });
        wx.navigateBack();
        return;
      }
    } else if (!isAdminRole(user.role)) {
      wx.showToast({ title: "仅管理员可发布全局任务", icon: "none" });
      wx.navigateBack();
      return;
    }

    const task = taskId ? store.getTask(taskId) : null;
    if (taskId && !task) {
      wx.showToast({ title: "任务不存在或暂不可见", icon: "none" });
      wx.navigateBack();
      return;
    }
    if (task && task.status !== "published") {
      wx.showToast({ title: "仅进行中的任务可以编辑", icon: "none" });
      wx.navigateBack();
      return;
    }
    if (task && (task.groupId || "") !== groupId) {
      wx.showToast({ title: "任务范围不匹配", icon: "none" });
      wx.navigateBack();
      return;
    }
    const dueDate = task ? task.dueDate : defaultDueDate();
    const autoParts = autoTimeParts(task && task.autoCompleteAt, dueDate);
    this.setData({
      taskId,
      groupId,
      isGroupTask: Boolean(groupId),
      groupName: group ? group.name : "",
      taskNotice: group
        ? "该任务仅对“" + group.name + "”成员可见，成员需进入详情页按所选规则完成。"
        : "发布后，所有实验室成员都会在工作台看到任务，并进入详情页阅读、提交或等待自动完成。",
      titlePlaceholder: group ? "请输入小组任务名称" : "请输入全局任务名称",
      isEditing: Boolean(task),
      canSetPoints: isAdminRole(user.role),
      title: task ? task.title : "",
      description: task ? task.description : "",
      dueDate,
      completionRule: task ? task.completionRule || "read" : "read",
      submissionRequirements: task ? task.submissionRequirements || "" : "",
      points: task ? Number(task.points || 0) : 0,
      autoCompleteDate: autoParts.date,
      autoCompleteTime: autoParts.time,
      recurrenceIndex: task
        ? Math.max(0, this.data.recurrenceOptions.findIndex(
          (item) => item.value === (task.recurrence || "none"),
        ))
        : 0,
      occurrenceCount: 1,
    });
    wx.setNavigationBarTitle({
      title: task ? "编辑任务" : group ? "发布小组任务" : "发布全局任务",
    });
  },

  onInput(event) {
    this.setData({ [event.currentTarget.dataset.field]: event.detail.value });
  },

  onDateChange(event) {
    const dueDate = event.detail.value;
    const next = { dueDate };
    if (!this.data.autoCompleteDate || this.data.autoCompleteDate === this.data.dueDate) {
      next.autoCompleteDate = dueDate;
    }
    this.setData(next);
  },

  onRuleSelect(event) {
    this.setData({ completionRule: event.currentTarget.dataset.rule });
  },

  onAutoDateChange(event) {
    this.setData({ autoCompleteDate: event.detail.value });
  },

  onAutoTimeChange(event) {
    this.setData({ autoCompleteTime: event.detail.value });
  },

  onRecurrenceChange(event) {
    const recurrenceIndex = Number(event.detail.value || 0);
    this.setData({
      recurrenceIndex,
      occurrenceCount: recurrenceIndex === 0
        ? 1
        : Math.max(2, Number(this.data.occurrenceCount || 2)),
    });
  },

  async publishTask() {
    const user = await requireUser();
    if (!user) return;
    try {
      await store.saveTask(
        {
          id: this.data.taskId,
          title: this.data.title,
          description: this.data.description,
          dueDate: this.data.dueDate,
          scope: this.data.isGroupTask ? "group" : "global",
          groupId: this.data.groupId,
          completionRule: this.data.completionRule,
          submissionRequirements: this.data.submissionRequirements,
          points: Number(this.data.points || 0),
          recurrence: this.data.recurrenceOptions[this.data.recurrenceIndex].value,
          occurrenceCount: Number(this.data.occurrenceCount || 1),
          autoCompleteAt: this.data.completionRule === "auto"
            ? toChinaIso(this.data.autoCompleteDate, this.data.autoCompleteTime)
            : "",
        },
        user.id,
      );
      wx.showToast({
        title: this.data.isEditing ? "任务已更新" : "任务已发布",
        icon: "success",
      });
      setTimeout(() => wx.navigateBack(), 500);
    } catch (error) {
      wx.showToast({ title: error.message, icon: "none" });
    }
  },
});
