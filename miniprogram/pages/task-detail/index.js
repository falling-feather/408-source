const store = require("../../services/backend");
const { loadMemberAvatars, refreshMemberAvatar } = require("../../utils/member-avatars");
const { getViewer, requireUser } = require("../../utils/auth");
const { isAdminRole } = require("../../config/auth");
const { formatDateTime, formatFileSize } = require("../../utils/presenters");

const RULE_META = {
  read: {
    label: "阅读确认",
    description: "完整阅读任务说明后，点击确认即可完成。",
  },
  submission: {
    label: "提交即完成",
    description: "按要求上传材料并提交后，任务立即计为完成。",
  },
  review: {
    label: "审核后完成",
    description: "提交材料后进入审核，审核通过才计为完成。",
  },
  auto: {
    label: "自动完成",
    description: "到达管理员设置的时间后，系统自动将任务显示为完成。",
  },
};

const STATUS_META = {
  pending: { label: "待完成", tone: "primary" },
  pending_review: { label: "待审核", tone: "warning" },
  rejected: { label: "需修改", tone: "danger" },
  completed: { label: "已完成", tone: "success" },
};

const TASK_STATUS_META = {
  published: { label: "进行中", tone: "primary", notice: "" },
  closed: {
    label: "已关闭",
    tone: "muted",
    notice: "任务已关闭，不再接受新的完成或材料提交；已有记录和积分保持不变。",
  },
  withdrawn: {
    label: "已撤销",
    tone: "danger",
    notice: "任务已撤销，成员端不再显示；已发放的任务积分已经冲销，历史记录仅供管理员追溯。",
  },
};

function presentMaterial(material, index) {
  return Object.assign({}, material, {
    index,
    sizeText: formatFileSize(Number(material.fileSize || 0)),
  });
}

function presentCompletion(completion) {
  if (!completion) return null;
  const status = STATUS_META[completion.status] || STATUS_META.pending;
  return Object.assign({}, completion, {
    statusLabel: status.label,
    statusTone: status.tone,
    submittedText: completion.submittedAt
      ? formatDateTime(completion.submittedAt)
      : "",
    completedText: completion.completedAt
      ? formatDateTime(completion.completedAt)
      : "",
    materials: (completion.materials || []).map(presentMaterial),
  });
}

function uploadWithLimit(files, limit, uploader) {
  const results = new Array(files.length);
  let cursor = 0;
  let firstError = null;
  async function worker() {
    while (cursor < files.length && !firstError) {
      const index = cursor;
      cursor += 1;
      try {
        results[index] = await uploader(files[index]);
      } catch (error) {
        firstError = error;
      }
    }
  }
  const workers = [];
  const count = Math.min(Math.max(1, limit), files.length);
  for (let index = 0; index < count; index += 1) workers.push(worker());
  return Promise.all(workers).then(() => {
    if (firstError) {
      firstError.uploadedFiles = results.filter(Boolean);
      throw firstError;
    }
    return results;
  });
}

Page({
  data: {
    taskId: "",
    user: null,
    task: null,
    completion: null,
    rule: RULE_META.read,
    scopeText: "全局任务",
    statusText: "待完成",
    statusTone: "primary",
    taskActive: true,
    lifecycleNotice: "",
    lifecycleNoticeDanger: false,
    canManage: false,
    canEditTask: false,
    canCloseTask: false,
    canWithdrawTask: false,
    canDeleteTask: false,
    lifecycleDescription: "关闭会保留现有成果；撤销会移除任务并冲销任务积分。",
    canConfirmRead: false,
    canSubmit: false,
    selectedFiles: [],
    submissionNote: "",
    submissions: [],
    pendingReviewCount: 0,
    showReviewPanel: false,
    reviewTarget: null,
    reviewComment: "",
    ready: false,
    submitting: false,
    reviewing: false,
    lifecycleChanging: false,
  },

  onLoad(options) {
    this.setData({ taskId: options.id || "" });
  },

  async onShow() {
    const user = await getViewer();
    const task = store.getTask(this.data.taskId);
    if (!task) {
      wx.showToast({ title: "任务不存在或暂不可见", icon: "none" });
      return;
    }
    const group = task.groupId ? store.getGroup(task.groupId) : null;
    const canManage = Boolean(
      user && (
        isAdminRole(user.role) ||
        (task.scope === "group" && group && group.leaderId === user.id)
      ),
    );
    const completion = user
      ? presentCompletion(store.getTaskCompletion(task.id, user.id))
      : null;
    const completionStatus = completion ? completion.status : "pending";
    const taskStatus = task.status || "published";
    const taskStatusMeta = TASK_STATUS_META[taskStatus] || TASK_STATUS_META.published;
    const taskActive = taskStatus === "published";
    const status = taskActive
      ? STATUS_META[completionStatus] || STATUS_META.pending
      : taskStatusMeta;
    const rule = RULE_META[task.completionRule] || RULE_META.read;
    let submissions = [];
    if (canManage) {
      try {
        submissions = (await store.fetchTaskSubmissions(task.id)).map(
          (item) => Object.assign(presentCompletion(item), {
            avatarText: String(item.userName || "成").slice(0, 1),
          }),
        );
      } catch (error) {
        console.warn("任务提交记录加载失败", error);
      }
    }
    this.setData({
      user,
      task: Object.assign({}, task, {
        autoCompleteText: task.autoCompleteAt
          ? formatDateTime(task.autoCompleteAt)
          : "",
      }),
      completion,
      rule,
      scopeText: task.scope === "group"
        ? `${group ? group.name : "小组"}任务`
        : "全局任务",
      statusText: user ? status.label : "浏览中",
      statusTone: user ? status.tone : "muted",
      taskActive,
      lifecycleNotice: taskStatusMeta.notice,
      lifecycleNoticeDanger: taskStatus === "withdrawn",
      canManage,
      canEditTask: canManage && taskActive,
      canCloseTask: canManage && taskActive,
      canWithdrawTask: canManage && taskStatus !== "withdrawn",
      canDeleteTask: Boolean(
        user && isAdminRole(user.role) && taskStatus === "withdrawn",
      ),
      lifecycleDescription: taskStatus === "withdrawn"
        ? "永久删除会清空任务、完成与提交记录及关联积分流水，且无法恢复。"
        : "关闭会保留现有成果；撤销会移除任务并冲销任务积分。",
      canConfirmRead: Boolean(
        user && taskActive && task.completionRule === "read" &&
          completionStatus !== "completed",
      ),
      canSubmit: Boolean(
        user && taskActive && ["submission", "review"].includes(task.completionRule) &&
        ["pending", "rejected"].includes(completionStatus),
      ),
      submissionNote: completion && completion.status === "rejected"
        ? completion.note || ""
        : this.data.submissionNote,
      submissions,
      pendingReviewCount: submissions.filter(
        (item) => item.status === "pending_review",
      ).length,
      ready: true,
    });
    wx.setNavigationBarTitle({ title: "任务详情" });
    if (canManage) await loadMemberAvatars(this, "submissions", "userId");
  },

  onSubmissionAvatarError(event) {
    return refreshMemberAvatar(this, "submissions", event.currentTarget.dataset.userId, "userId");
  },

  async confirmRead() {
    const user = await requireUser();
    if (!user) return;
    try {
      await store.confirmTaskRead(this.data.taskId, user.id);
      wx.showToast({ title: "任务已完成", icon: "success" });
      await this.onShow();
    } catch (error) {
      wx.showToast({ title: error.message, icon: "none" });
    }
  },

  async chooseFiles() {
    if (!await requireUser()) return;
    const remaining = 6 - this.data.selectedFiles.length;
    if (remaining <= 0) {
      wx.showToast({ title: "每次最多选择 6 份材料", icon: "none" });
      return;
    }
    wx.chooseMessageFile({
      count: remaining,
      type: "all",
      success: (result) => {
        const selected = (result && result.tempFiles || []).reduce(
          (files, file) => {
            const path = file && (file.path || file.tempFilePath || file.tempFileURL);
            const size = Number(file && (file.size || file.fileSize) || 0);
            if (!path || size > 20 * 1024 * 1024) return files;
            files.push({
              name: file.name || file.originalFileName || "任务材料",
              size,
              path,
              sizeText: formatFileSize(size),
            });
            return files;
          },
          [],
        );
        if (!selected.length) {
          wx.showToast({ title: "文件无效或超过 20MB", icon: "none" });
          return;
        }
        this.setData({
          selectedFiles: this.data.selectedFiles.concat(selected).slice(0, 6),
        });
      },
      fail(error) {
        if (error && String(error.errMsg || "").includes("cancel")) return;
        wx.showToast({ title: "未能选择文件", icon: "none" });
      },
    });
  },

  removeSelectedFile(event) {
    const index = Number(event.currentTarget.dataset.index);
    this.setData({
      selectedFiles: this.data.selectedFiles.filter((_, itemIndex) => itemIndex !== index),
    });
  },

  onSubmissionNoteInput(event) {
    this.setData({ submissionNote: event.detail.value });
  },

  async submitMaterials() {
    if (this.data.submitting) return;
    const user = await requireUser();
    if (!user) return;
    if (!this.data.selectedFiles.length) {
      wx.showToast({ title: "请至少选择一份材料", icon: "none" });
      return;
    }
    this.setData({ submitting: true });
    wx.showLoading({ title: "上传材料中" });
    let uploaded = [];
    try {
      uploaded = await uploadWithLimit(
        this.data.selectedFiles,
        2,
        (file) => store.uploadTaskFile(file),
      );
      await store.submitTask(
        this.data.taskId,
        {
          materials: uploaded.map((file, index) => ({
            fileName: file.fileName || this.data.selectedFiles[index].name,
            fileSize: Number(file.fileSize || this.data.selectedFiles[index].size || 0),
            fileId: file.fileId || "",
            cloudPath: file.cloudPath || "",
            tempFilePath: file.tempFilePath || this.data.selectedFiles[index].path || "",
          })),
          note: this.data.submissionNote,
        },
        user.id,
      );
      wx.hideLoading();
      wx.showToast({
        title: this.data.task.completionRule === "review" ? "已提交审核" : "任务已完成",
        icon: "success",
      });
      this.setData({ selectedFiles: [], submissionNote: "" });
      await this.onShow();
    } catch (error) {
      const orphanCandidates = uploaded.length
        ? uploaded
        : Array.isArray(error && error.uploadedFiles) ? error.uploadedFiles : [];
      if (orphanCandidates.length && store.cleanupOrphanUploads) {
        await store.cleanupOrphanUploads(orphanCandidates);
      }
      wx.hideLoading();
      wx.showToast({ title: error.message, icon: "none" });
    } finally {
      this.setData({ submitting: false });
    }
  },

  openTaskForm() {
    if (!this.data.canEditTask) {
      wx.showToast({ title: "仅进行中的任务可以编辑", icon: "none" });
      return;
    }
    const groupQuery = this.data.task.groupId
      ? `&groupId=${this.data.task.groupId}`
      : "";
    wx.navigateTo({
      url: `/pages/task-form/index?id=${this.data.taskId}${groupQuery}`,
    });
  },

  closeTask() {
    if (this.data.lifecycleChanging || !this.data.canCloseTask) return;
    wx.showModal({
      title: "关闭任务",
      content: "关闭后不再接受新的完成或材料提交；已有提交记录和已获得积分保持不变。确认关闭吗？",
      confirmText: "确认关闭",
      success: (result) => {
        if (result.confirm) this.applyTaskStatus("closed");
      },
    });
  },

  async withdrawTask() {
    if (this.data.lifecycleChanging || !this.data.canWithdrawTask) return;
    if (!await requireUser()) return;
    wx.showLoading({ title: "统计影响中" });
    let submissions;
    try {
      submissions = await store.fetchTaskSubmissions(this.data.taskId);
    } catch (error) {
      wx.hideLoading();
      wx.showToast({ title: error.message || "无法统计撤销影响", icon: "none" });
      return;
    }
    wx.hideLoading();
    const affectedUserCount = new Set(
      submissions.map((item) => item.userId).filter(Boolean),
    ).size;
    const reversedPoints = submissions.reduce(
      (sum, item) => sum + Math.max(0, Number(item.awardedPoints || 0)),
      0,
    );
    wx.showModal({
      title: "撤销任务",
      content: `撤销后任务将从成员端移除，并冲销 ${affectedUserCount} 名成员共 ${reversedPoints} 分任务积分；提交记录会保留供审计。确认继续吗？`,
      confirmText: "确认撤销",
      confirmColor: "#d92d20",
      success: (result) => {
        if (result.confirm) this.applyTaskStatus("withdrawn");
      },
    });
  },

  async applyTaskStatus(status) {
    if (this.data.lifecycleChanging) return;
    const user = await requireUser();
    if (!user) return;
    this.setData({ lifecycleChanging: true });
    wx.showLoading({ title: status === "closed" ? "正在关闭" : "正在撤销" });
    try {
      const result = await store.changeTaskStatus(this.data.taskId, status, user.id);
      wx.hideLoading();
      wx.showToast({
        title: status === "closed"
          ? "任务已关闭"
          : `已撤销并冲销${Number(result.reversedPoints || 0)}分`,
        icon: "none",
      });
      await this.onShow();
    } catch (error) {
      wx.hideLoading();
      wx.showToast({ title: error.message, icon: "none" });
    } finally {
      this.setData({ lifecycleChanging: false });
    }
  },

  async deleteTask() {
    if (this.data.lifecycleChanging || !this.data.canDeleteTask) return;
    if (!await requireUser()) return;
    wx.showLoading({ title: "统计删除影响" });
    let submissions;
    try {
      submissions = await store.fetchTaskSubmissions(this.data.taskId);
    } catch (error) {
      wx.hideLoading();
      wx.showToast({ title: error.message || "无法统计删除影响", icon: "none" });
      return;
    }
    wx.hideLoading();
    const affectedUserCount = new Set(
      submissions.map((item) => item.userId).filter(Boolean),
    ).size;
    wx.showModal({
      title: "永久删除任务",
      content: `本操作将永久删除任务“${this.data.task.title}”、${affectedUserCount} 名成员的 ${submissions.length} 条完成或提交记录，以及全部关联积分流水。删除后无法恢复，确认继续吗？`,
      confirmText: "永久删除",
      confirmColor: "#d92d20",
      success: (result) => {
        if (result.confirm) this.applyTaskDeletion();
      },
    });
  },

  async applyTaskDeletion() {
    if (this.data.lifecycleChanging) return;
    const user = await requireUser();
    if (!user) return;
    this.setData({ lifecycleChanging: true });
    wx.showLoading({ title: "正在永久删除" });
    try {
      const result = await store.deleteTask(this.data.taskId, user.id);
      wx.hideLoading();
      wx.showToast({
        title: `已删除${Number(result.completionRecordCount || 0)}条记录`,
        icon: "none",
      });
      setTimeout(() => {
        wx.switchTab({ url: "/pages/index/index" });
      }, 700);
    } catch (error) {
      wx.hideLoading();
      wx.showToast({ title: error.message, icon: "none" });
      this.setData({ lifecycleChanging: false });
    }
  },

  openReviewPanel(event) {
    const target = this.data.submissions.find(
      (item) => item.userId === event.currentTarget.dataset.userId,
    );
    if (!target) return;
    this.setData({
      reviewTarget: target,
      reviewComment: target.status === "rejected" ? target.reviewComment || "" : "",
      showReviewPanel: true,
    });
  },

  closeReviewPanel() {
    if (this.data.reviewing) return;
    this.setData({ showReviewPanel: false, reviewTarget: null, reviewComment: "" });
  },

  noop() {},

  onReviewInput(event) {
    this.setData({ reviewComment: event.detail.value });
  },

  approveSubmission() {
    this.reviewSubmission("approve");
  },

  rejectSubmission() {
    this.reviewSubmission("reject");
  },

  async reviewSubmission(action) {
    if (this.data.reviewing || !this.data.reviewTarget) return;
    const user = await requireUser();
    if (!user) return;
    this.setData({ reviewing: true });
    try {
      await store.reviewTaskSubmission(
        this.data.taskId,
        this.data.reviewTarget.userId,
        action,
        this.data.reviewComment,
        user.id,
      );
      wx.showToast({
        title: action === "approve" ? "审核已通过" : "已驳回修改",
        icon: action === "approve" ? "success" : "none",
      });
      this.setData({ showReviewPanel: false, reviewTarget: null, reviewComment: "" });
      await this.onShow();
    } catch (error) {
      wx.showToast({ title: error.message, icon: "none" });
    } finally {
      this.setData({ reviewing: false });
    }
  },

  async openMaterial(event) {
    const ownerId = event.currentTarget.dataset.userId || (this.data.user && this.data.user.id);
    const index = Number(event.currentTarget.dataset.index);
    const source = ownerId === (this.data.user && this.data.user.id)
      ? this.data.completion
      : this.data.submissions.find((item) => item.userId === ownerId);
    const material = source && source.materials && source.materials[index];
    if (!material) return;
    if (material.tempFilePath) {
      wx.openDocument({
        filePath: material.tempFilePath,
        showMenu: true,
        fail: () => wx.showToast({ title: "暂不支持打开该文件", icon: "none" }),
      });
      return;
    }
    wx.showLoading({ title: "获取材料中" });
    try {
      const download = await store.getTaskMaterialUrl(
        this.data.taskId,
        ownerId,
        material.fileId,
      );
      const filePath = download.localPath || await new Promise((resolve, reject) => {
        wx.downloadFile({
          url: download.url,
          success(result) {
            if (result.statusCode === 200 && result.tempFilePath) {
              resolve(result.tempFilePath);
            } else {
              reject(new Error("任务材料下载失败"));
            }
          },
          fail: () => reject(new Error("任务材料下载失败")),
        });
      });
      wx.hideLoading();
      wx.openDocument({
        filePath,
        showMenu: true,
        fail: () => wx.showToast({ title: "暂不支持打开该文件", icon: "none" }),
      });
    } catch (error) {
      wx.hideLoading();
      wx.showToast({ title: error.message, icon: "none" });
    }
  },

  openLogin() {
    wx.navigateTo({ url: "/pages/login/index" });
  },
});
