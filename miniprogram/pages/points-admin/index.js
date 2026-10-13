const store = require("../../services/backend");
const { loadMemberAvatars, refreshMemberAvatar } = require("../../utils/member-avatars");
const { requireAdmin } = require("../../utils/auth");
const { formatDateTime, roleLabel } = require("../../utils/presenters");

function presentEntry(entry) {
  const amount = Number(entry.amount || 0);
  return Object.assign({}, entry, {
    amountText: `${amount > 0 ? "+" : ""}${amount}`,
    amountTone: amount >= 0 ? "positive" : "negative",
    timeText: formatDateTime(entry.createdAt),
  });
}

function confirmAdjustment(target, amount, reason) {
  return new Promise((resolve) => {
    wx.showModal({
      title: amount > 0 ? "确认奖励积分" : "确认扣减积分",
      content: `${target.nickname} 将${amount > 0 ? "增加" : "减少"} ${Math.abs(amount)} 分。\n原因：${reason}`,
      confirmText: "确认调整",
      confirmColor: amount > 0 ? "#3979e8" : "#d92d20",
      success(result) {
        resolve(Boolean(result.confirm));
      },
      fail() {
        resolve(false);
      },
    });
  });
}

Page({
  data: {
    admin: null,
    members: [],
    memberLabels: [],
    selectedIndex: 0,
    selectedMember: null,
    mode: "reward",
    amount: "",
    reason: "",
    details: [],
    submitting: false,
  },

  async onShow() {
    const admin = await requireAdmin();
    if (!admin) {
      wx.navigateBack();
      return;
    }
    this.setData({ admin });
    const preferredId = this.data.selectedMember && this.data.selectedMember.id;
    await this.loadMembers(preferredId);
    try {
      await store.sync({ force: true });
      const freshAdmin = store.getCurrentUser() || admin;
      this.setData({ admin: freshAdmin });
      await this.loadMembers(preferredId);
    } catch (error) {
      console.warn("积分管理数据刷新失败，继续使用最近一次数据", error);
    }
  },

  async loadMembers(preferredId) {
    const members = store.listUsers()
      .slice()
      .sort((a, b) => a.nickname.localeCompare(b.nickname, "zh-CN"))
      .map((member) => Object.assign({}, member, {
        roleText: roleLabel(member.role),
        avatarText: member.nickname.slice(0, 1),
      }));
    let selectedIndex = members.findIndex((member) => member.id === preferredId);
    if (selectedIndex < 0) selectedIndex = 0;
    const selectedMember = members[selectedIndex] || null;
    this.setData({
      members,
      memberLabels: members.map((member) => `${member.nickname} · ${member.points}分`),
      selectedIndex,
      selectedMember,
      details: [],
    });
    await loadMemberAvatars(this, "members");
    this.setData({ selectedMember: this.data.members[this.data.selectedIndex] || null });
    if (selectedMember) {
      try {
        const entries = await store.fetchPointDetails(selectedMember.id, { limit: 30 });
        if (this.data.selectedMember && this.data.selectedMember.id === selectedMember.id) {
          this.setData({ details: entries.map(presentEntry) });
        }
      } catch (error) {
        wx.showToast({ title: error.message || "积分明细加载失败", icon: "none" });
      }
    }
  },

  async onMemberAvatarError() {
    if (!this.data.selectedMember) return;
    await refreshMemberAvatar(this, "members", this.data.selectedMember.id);
    this.setData({ selectedMember: this.data.members[this.data.selectedIndex] || null });
  },

  async onMemberChange(event) {
    const selectedIndex = Number(event.detail.value || 0);
    const selectedMember = this.data.members[selectedIndex] || null;
    this.setData({
      selectedIndex,
      selectedMember,
      details: [],
    });
    if (selectedMember) {
      try {
        const entries = await store.fetchPointDetails(selectedMember.id, { limit: 30 });
        if (this.data.selectedMember && this.data.selectedMember.id === selectedMember.id) {
          this.setData({ details: entries.map(presentEntry) });
        }
      } catch (error) {
        wx.showToast({ title: error.message || "积分明细加载失败", icon: "none" });
      }
    }
  },

  selectMode(event) {
    this.setData({ mode: event.currentTarget.dataset.mode });
  },

  onInput(event) {
    this.setData({ [event.currentTarget.dataset.field]: event.detail.value });
  },

  async submitAdjustment() {
    if (this.data.submitting || !this.data.selectedMember) return;
    const value = Number(this.data.amount || 0);
    if (!Number.isInteger(value) || value < 1 || value > 10000) {
      wx.showToast({ title: "请输入 1 到 10000 的整数", icon: "none" });
      return;
    }
    const reason = String(this.data.reason || "").trim();
    if (!reason) {
      wx.showToast({ title: "请填写调整原因", icon: "none" });
      return;
    }
    const signedAmount = this.data.mode === "deduct" ? -value : value;
    if (!await confirmAdjustment(this.data.selectedMember, signedAmount, reason)) return;
    this.setData({ submitting: true });
    try {
      await store.adjustUserPoints(
        this.data.selectedMember.id,
        signedAmount,
        reason,
        this.data.admin.id,
      );
      wx.showToast({ title: "积分已调整", icon: "success" });
      const selectedId = this.data.selectedMember.id;
      this.setData({ amount: "", reason: "" });
      await this.loadMembers(selectedId);
    } catch (error) {
      wx.showToast({ title: error.message || "积分调整失败", icon: "none" });
    } finally {
      this.setData({ submitting: false });
    }
  },
});
