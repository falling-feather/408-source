const store = require("../../services/backend");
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
  async function worker() {
    while (cursor < files.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await uploader(files[index]);
    }
  }
  const workers = [];
  const count = Math.min(Math.max(1, limit), files.length);
  for (let index = 0; index < count; index += 1) workers.push(worker());
  return Promise.all(workers).then(() => results);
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
    canManage: false,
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
    const status = STATUS_META[completionStatus] || STATUS_META.pending;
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
      canManage,
      canConfirmRead: Boolean(
        user && task.completionRule === "read" && completionStatus !== "completed",
      ),
      canSubmit: Boolean(
        user && ["submission", "review"].includes(task.completionRule) &&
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
    try {
      const uploaded = await uploadWithLimit(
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
      wx.hideLoading();
      wx.showToast({ title: error.message, icon: "none" });
    } finally {
      this.setData({ submitting: false });
    }
  },

  openTaskForm() {
    const groupQuery = this.data.task.groupId
      ? `&groupId=${this.data.task.groupId}`
      : "";
    wx.navigateTo({
      url: `/pages/task-form/index?id=${this.data.taskId}${groupQuery}`,
    });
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
