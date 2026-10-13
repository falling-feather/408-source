const store = require("../../services/backend");
const { requireUser } = require("../../utils/auth");
const { roleLabel } = require("../../utils/presenters");
const { ROLES, isAdminRole } = require("../../config/auth");
const { loadMemberAvatars, refreshMemberAvatar } = require("../../utils/member-avatars");

Page({
  data: {
    user: null,
    members: [],
    groups: [],
    isSuperAdmin: false,
  },

  async onShow() {
    const user = await requireUser();
    if (!user) return;
    if (!isAdminRole(user.role)) {
      wx.showToast({ title: "仅管理员可访问", icon: "none" });
      wx.navigateBack();
      return;
    }
    const isSuperAdmin = user.role === ROLES.SUPER_ADMIN;
    const members = store.listUsers().map((member) =>
      Object.assign({}, member, {
        avatarText: member.nickname.slice(0, 1),
        roleText: roleLabel(member.role),
        canEditRole: isSuperAdmin &&
          (!member.status || member.status === "active") &&
          member.role !== ROLES.SUPER_ADMIN,
        actionText: member.role === ROLES.ADMIN ? "移除管理员" : "设为管理员",
        nextRole: member.role === ROLES.ADMIN ? ROLES.MEMBER : ROLES.ADMIN,
        statusText: {
          pending: "待审核",
          active: "正常",
          suspended: "已暂停",
          archived: "已归档",
        }[member.status || "active"],
        statusTone: {
          pending: "warning",
          active: "success",
          suspended: "danger",
          archived: "muted",
        }[member.status || "active"],
        canManageStatus: member.role !== ROLES.SUPER_ADMIN &&
          (isSuperAdmin || member.role !== ROLES.ADMIN),
        canDeletePending: isSuperAdmin &&
          member.role === ROLES.MEMBER && member.status === "pending",
      }),
    );
    this.setData({
      user,
      members,
      groups: store.listGroups(),
      isSuperAdmin,
    });
    await loadMemberAvatars(this, "members");
  },

  onMemberAvatarError(event) {
    return refreshMemberAvatar(this, "members", event.currentTarget.dataset.id);
  },

  changeRole(event) {
    const targetId = event.currentTarget.dataset.id;
    const nextRole = event.currentTarget.dataset.role;
    const target = this.data.members.find((member) => member.id === targetId);
    if (!target) return;
    wx.showModal({
      title: "调整成员身份",
      content:
        "确认将“" + target.nickname + "”" +
        (nextRole === ROLES.ADMIN ? "设为管理员？" : "调整为一般成员？"),
      success: async (result) => {
        if (!result.confirm) return;
        try {
          await store.setUserRole(targetId, nextRole, this.data.user.id);
          wx.showToast({ title: "身份已更新", icon: "success" });
          await this.onShow();
        } catch (error) {
          wx.showToast({ title: error.message, icon: "none" });
        }
      },
    });
  },

  changeStatus(event) {
    const target = this.data.members.find(
      (member) => member.id === event.currentTarget.dataset.id,
    );
    if (!target || !target.canManageStatus) return;
    if (target.status === "pending") {
      wx.showActionSheet({
        itemList: ["审核通过", "驳回并归档"],
        success: (result) => {
          if (result.tapIndex === 0) {
            this.confirmStatus(target, "active", "成员名单核验通过");
          } else if (result.tapIndex === 1) {
            this.confirmStatus(target, "archived", "成员申请未通过");
          }
        },
      });
      return;
    }
    const actions = target.status === "active"
      ? [{ label: "暂停成员权限", status: "suspended" }, { label: "归档离组成员", status: "archived" }]
      : [{ label: "恢复正常成员", status: "active" }, { label: "归档离组成员", status: "archived" }];
    wx.showActionSheet({
      itemList: actions.map((item) => item.label),
      success: (result) => {
        const action = actions[result.tapIndex];
        if (action) this.confirmStatus(target, action.status, action.label);
      },
    });
  },

  confirmStatus(target, status, defaultReason) {
    wx.showModal({
      title: status === "active" ? "启用成员" : "调整成员状态",
      content: `确认将“${target.nickname}”调整为${status === "active" ? "正常成员" : status === "suspended" ? "暂停" : "归档"}？`,
      editable: true,
      placeholderText: "填写原因（可选）",
      success: async (result) => {
        if (!result.confirm) return;
        try {
          await store.setUserStatus(target.id, status, result.content || defaultReason);
          wx.showToast({ title: "成员状态已更新", icon: "success" });
          await this.onShow();
        } catch (error) {
          wx.showToast({ title: error.message, icon: "none" });
        }
      },
    });
  },

  assignGroup(event) {
    const target = this.data.members.find(
      (member) => member.id === event.currentTarget.dataset.id,
    );
    if (!target) return;
    if (target.status && target.status !== "active") {
      wx.showToast({ title: "请先启用该成员", icon: "none" });
      return;
    }
    const groups = this.data.groups;
    if (!groups.length) {
      wx.showToast({ title: "请先创建小组", icon: "none" });
      return;
    }
    const labels = ["移出所有小组"].concat(groups.map((group) => group.name));
    wx.showActionSheet({
      itemList: labels,
      success: async (result) => {
        const group = result.tapIndex === 0 ? null : groups[result.tapIndex - 1];
        try {
          await store.assignGroupMember(
            group ? group.id : "",
            target.id,
            this.data.user.id,
          );
          wx.showToast({ title: "小组已调整", icon: "success" });
          await this.onShow();
        } catch (error) {
          wx.showToast({ title: error.message, icon: "none" });
        }
      },
    });
  },

  manageMember(event) {
    const target = this.data.members.find(
      (member) => member.id === event.currentTarget.dataset.id,
    );
    if (!target) return;
    const actions = [];
    if (target.canManageStatus) {
      actions.push({ label: target.status === "pending" ? "审核成员" : "调整成员状态", type: "status" });
    }
    if (target.canDeletePending) {
      actions.push({ label: "永久删除待审核账号", type: "delete-pending" });
    }
    if (!target.status || target.status === "active") {
      actions.push({ label: "调配小组", type: "group" });
      actions.push({ label: "重置进行中打卡", type: "attendance" });
    }
    if (target.canEditRole) {
      actions.push({ label: target.actionText, type: "role" });
    }
    if (!actions.length) return;
    wx.showActionSheet({
      itemList: actions.map((item) => item.label),
      success: (result) => {
        const action = actions[result.tapIndex];
        if (!action) return;
        const syntheticEvent = { currentTarget: { dataset: {
          id: target.id,
          role: target.nextRole,
        } } };
        if (action.type === "status") this.changeStatus(syntheticEvent);
        if (action.type === "group") this.assignGroup(syntheticEvent);
        if (action.type === "role") this.changeRole(syntheticEvent);
        if (action.type === "attendance") this.resetAttendance(target);
        if (action.type === "delete-pending") this.deletePendingMember(target);
      },
    });
  },

  deletePendingMember(target) {
    wx.showModal({
      title: "永久删除待审核账号",
      content: `确认永久删除“${target.nickname}”？仅尚未审核且没有任何业务数据的账号可以删除，此操作不可撤销。`,
      confirmText: "永久删除",
      confirmColor: "#d92d20",
      success: async (result) => {
        if (!result.confirm) return;
        try {
          await store.deletePendingUser(target.id);
          wx.showToast({ title: "待审核账号已删除", icon: "success" });
          await this.onShow();
        } catch (error) {
          wx.showToast({ title: error.message, icon: "none" });
        }
      },
    });
  },

  resetAttendance(target) {
    wx.showModal({
      title: "重置进行中打卡",
      content: `仅清除“${target.nickname}”尚未签退的进行中记录，已完成历史和累计时长不会改变。确认继续吗？`,
      confirmText: "确认重置",
      confirmColor: "#d92d20",
      success: async (result) => {
        if (!result.confirm) return;
        try {
          const response = await store.resetActiveAttendanceRecords([target.id]);
          wx.showToast({
            title: response.removedCount
              ? `已清除${response.removedCount}条`
              : "当前无需重置",
            icon: "none",
          });
          await this.onShow();
        } catch (error) {
          wx.showToast({ title: error.message, icon: "none" });
        }
      },
    });
  },

  openGroups() {
    wx.navigateTo({ url: "/pages/groups/index" });
  },
});
