const store = require("../../services/backend");
const { loadMemberAvatars, refreshMemberAvatar } = require("../../utils/member-avatars");
const { requireUser } = require("../../utils/auth");
const { isAdminRole } = require("../../config/auth");
const { roleLabel } = require("../../utils/presenters");

function taskState(task) {
  const statuses = {
    completed: { stateText: "已完成", stateTone: "success" },
    pending_review: { stateText: "待审核", stateTone: "warning" },
    rejected: { stateText: "需修改", stateTone: "danger" },
    pending: { stateText: "待完成", stateTone: "primary" },
  };
  const lifecycleStatuses = {
    closed: { stateText: "已关闭", stateTone: "muted" },
    withdrawn: { stateText: "已撤销", stateTone: "danger" },
  };
  const rules = {
    read: "阅读确认",
    submission: "提交材料",
    review: "审核完成",
    auto: "自动完成",
  };
  return Object.assign(
    {},
    lifecycleStatuses[task.status] ||
      statuses[task.completionStatus] || statuses.pending,
    { ruleText: rules[task.completionRule] || rules.read },
  );
}

Page({
  data: {
    groupId: "",
    group: null,
    user: null,
    isAdmin: false,
    isLeader: false,
    canManageTasks: false,
    members: [],
    candidateMembers: [],
    candidateNames: [],
    candidateIndex: 0,
    leaderNames: [],
    leaderIds: [],
    leaderIndex: 0,
    applications: [],
    tasks: [],
  },

  onLoad(options) {
    this.setData({ groupId: options.id || "" });
  },

  async onShow() {
    const user = await requireUser();
    if (!user) return;
    const group = store.getGroup(this.data.groupId);
    if (!group) {
      wx.showToast({ title: "小组不存在", icon: "none" });
      return;
    }
    const isAdmin = isAdminRole(user.role);
    const members = store.listUsers()
      .filter((member) => group.memberIds.includes(member.id))
      .map((member) => Object.assign({}, member, {
        avatarText: member.nickname.slice(0, 1),
        roleText: roleLabel(member.role),
        isLeader: member.id === group.leaderId,
      }));
    const candidateMembers = store.listUsers().filter(
      (member) => !group.memberIds.includes(member.id),
    );
    const leaderIds = [""].concat(members.map((member) => member.id));
    const leaderNames = ["暂不设置"].concat(members.map((member) => member.nickname));
    const leaderIndex = Math.max(0, leaderIds.indexOf(group.leaderId || ""));
    const applications = store.listGroupApplications(user.id, isAdmin)
      .filter((application) => application.groupId === group.id && application.status === "pending");
    const tasks = store.listTasks(user.id)
      .filter((task) => task.scope === "group" && task.groupId === group.id)
      .map((task) => Object.assign({}, task, taskState(task)));
    this.setData({
      group,
      user,
      isAdmin,
      isLeader: group.leaderId === user.id,
      canManageTasks: isAdmin || group.leaderId === user.id,
      members,
      candidateMembers,
      candidateNames: candidateMembers.map((member) => member.nickname),
      candidateIndex: 0,
      leaderIds,
      leaderNames,
      leaderIndex,
      applications,
      tasks,
    });
    wx.setNavigationBarTitle({ title: group.name });
    await loadMemberAvatars(this, "members");
  },

  onMemberAvatarError(event) {
    return refreshMemberAvatar(this, "members", event.currentTarget.dataset.id);
  },

  openEditGroup() {
    wx.navigateTo({ url: "/pages/group-form/index?id=" + this.data.groupId });
  },

  onCandidateChange(event) {
    this.setData({ candidateIndex: Number(event.detail.value) });
  },

  async assignMember() {
    const member = this.data.candidateMembers[this.data.candidateIndex];
    if (!member) {
      wx.showToast({ title: "暂无可调配成员", icon: "none" });
      return;
    }
    try {
      await store.assignGroupMember(this.data.groupId, member.id, this.data.user.id);
      wx.showToast({ title: "成员已调入", icon: "success" });
      await this.onShow();
    } catch (error) {
      wx.showToast({ title: error.message, icon: "none" });
    }
  },

  async removeMember(event) {
    const member = this.data.members.find(
      (item) => item.id === event.currentTarget.dataset.id,
    );
    if (!member) return;
    wx.showModal({
      title: "移出小组",
      content: "确认将“" + member.nickname + "”移出本小组吗？",
      success: async (result) => {
        if (!result.confirm) return;
        try {
          await store.assignGroupMember("", member.id, this.data.user.id);
          wx.showToast({ title: "成员已移出", icon: "success" });
          await this.onShow();
        } catch (error) {
          wx.showToast({ title: error.message, icon: "none" });
        }
      },
    });
  },

  onLeaderChange(event) {
    this.setData({ leaderIndex: Number(event.detail.value) });
  },

  async saveLeader() {
    try {
      await store.setGroupLeader(
        this.data.groupId,
        this.data.leaderIds[this.data.leaderIndex],
        this.data.user.id,
      );
      wx.showToast({ title: "组长已更新", icon: "success" });
      await this.onShow();
    } catch (error) {
      wx.showToast({ title: error.message, icon: "none" });
    }
  },

  async reviewApplication(event) {
    const applicationId = event.currentTarget.dataset.id;
    const reviewAction = event.currentTarget.dataset.action;
    try {
      await store.reviewGroupApplication(
        applicationId,
        reviewAction,
        this.data.user.id,
      );
      wx.showToast({
        title: reviewAction === "approve" ? "申请已通过" : "申请已驳回",
        icon: "success",
      });
      await this.onShow();
    } catch (error) {
      wx.showToast({ title: error.message, icon: "none" });
    }
  },

  openTaskForm(event) {
    const taskId = event && event.currentTarget.dataset.id;
    const suffix = taskId ? "&id=" + taskId : "";
    wx.navigateTo({
      url: "/pages/task-form/index?groupId=" + this.data.groupId + suffix,
    });
  },

  openTask(event) {
    wx.navigateTo({
      url: "/pages/task-detail/index?id=" + event.currentTarget.dataset.id,
    });
  },

  deleteGroup() {
    wx.showModal({
      title: "删除小组",
      content: "删除后会移除本组成员关系、待审核申请及小组任务，且无法恢复。确认继续吗？",
      confirmColor: "#d92d20",
      success: async (result) => {
        if (!result.confirm) return;
        try {
          await store.deleteGroup(this.data.groupId, this.data.user.id);
          wx.showToast({ title: "小组已删除", icon: "success" });
          setTimeout(() => wx.navigateBack(), 450);
        } catch (error) {
          wx.showToast({ title: error.message, icon: "none" });
        }
      },
    });
  },
});
