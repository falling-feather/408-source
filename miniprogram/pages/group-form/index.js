const store = require("../../services/backend");
const { requireAdmin } = require("../../utils/auth");

Page({
  data: {
    groupId: "",
    name: "",
    description: "",
    isEditing: false,
  },

  async onLoad(options) {
    const admin = await requireAdmin();
    if (!admin) return;
    const groupId = options.id || "";
    if (!groupId) return;
    const group = store.getGroup(groupId);
    if (!group) {
      wx.showToast({ title: "小组不存在", icon: "none" });
      return;
    }
    this.setData({
      groupId,
      name: group.name,
      description: group.description || "",
      isEditing: true,
    });
    wx.setNavigationBarTitle({ title: "编辑小组" });
  },

  onInput(event) {
    this.setData({ [event.currentTarget.dataset.field]: event.detail.value });
  },

  async saveGroup() {
    const admin = await requireAdmin();
    if (!admin) return;
    try {
      if (this.data.isEditing) {
        await store.updateGroup({
          groupId: this.data.groupId,
          name: this.data.name,
          description: this.data.description,
        }, admin.id);
      } else {
        await store.createGroup({
          name: this.data.name,
          description: this.data.description,
        }, admin.id);
      }
      wx.showToast({
        title: this.data.isEditing ? "小组已更新" : "小组已创建",
        icon: "success",
      });
      setTimeout(() => wx.navigateBack(), 450);
    } catch (error) {
      wx.showToast({ title: error.message, icon: "none" });
    }
  },
});
