const store = require("../../services/backend");
const { requireAdmin } = require("../../utils/auth");

function defaultDueDate() {
  const date = new Date();
  date.setDate(date.getDate() + 7);
  return date.toISOString().slice(0, 10);
}

Page({
  data: {
    title: "",
    description: "",
    dueDate: defaultDueDate(),
  },

  async onLoad() {
    await requireAdmin();
  },

  onInput(event) {
    this.setData({ [event.currentTarget.dataset.field]: event.detail.value });
  },

  onDateChange(event) {
    this.setData({ dueDate: event.detail.value });
  },

  async publishTask() {
    const admin = await requireAdmin();
    if (!admin) return;
    try {
      await store.saveTask(
        {
          title: this.data.title,
          description: this.data.description,
          dueDate: this.data.dueDate,
        },
        admin.id,
      );
      wx.showToast({ title: "任务已发布", icon: "success" });
      setTimeout(() => wx.navigateBack(), 500);
    } catch (error) {
      wx.showToast({ title: error.message, icon: "none" });
    }
  },
});
