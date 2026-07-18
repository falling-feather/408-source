const store = require("../../services/backend");
const { requireUser } = require("../../utils/auth");
const {
  stageStatusLabel,
  stageStatusTone,
  formatDateTime,
  formatFileSize,
} = require("../../utils/presenters");
const { isAdminRole } = require("../../config/auth");

Page({
  data: {
    projectId: "",
    stageId: "",
    project: null,
    competition: null,
    stage: null,
    stageState: null,
    user: null,
    isAdmin: false,
    isMember: false,
    canSubmit: false,
    canReview: false,
    selectedFile: null,
    note: "",
    reviewComment: "",
    history: [],
    ready: false,
    waitingForReview: false,
    submitting: false,
    reviewing: false,
  },

  onLoad(options) {
    this.setData({
      projectId: options.projectId || "",
      stageId: options.stageId || "",
    });
  },

  async onShow() {
    const user = await requireUser();
    if (!user) return;
    const project = store.getProject(this.data.projectId);
    if (!project) {
      wx.showToast({ title: "项目不存在", icon: "none" });
      return;
    }
    const competition = store.getCompetition(project.competitionId);
    const stage = competition.stages.find((item) => item.id === this.data.stageId);
    const stageState = project.stageStates.find(
      (item) => item.stageId === this.data.stageId,
    );
    if (!stage || !stageState) {
      wx.showToast({ title: "节点不存在", icon: "none" });
      return;
    }
    const isAdmin = isAdminRole(user.role);
    const isMember = project.memberIds.includes(user.id);
    if (!isAdmin && !isMember) {
      wx.showToast({ title: "无权查看该节点", icon: "none" });
      wx.navigateBack();
      return;
    }
    const selectedFile = stageState.material
      ? {
          name: stageState.material.fileName,
          size: stageState.material.fileSize,
          path: stageState.material.tempFilePath || "",
          fileId: stageState.material.fileId || "",
          cloudPath: stageState.material.cloudPath || "",
          sizeText: formatFileSize(stageState.material.fileSize),
        }
      : null;
    const history = (stageState.reviewHistory || []).map((item) => {
      const reviewer = store.getUser(item.reviewedBy);
      return Object.assign({}, item, {
        actionLabel: item.action === "approve" ? "审核通过" : "驳回修改",
        actionTone: item.action === "approve" ? "success" : "danger",
        reviewerName: reviewer ? reviewer.nickname : "管理员",
        timeText: formatDateTime(item.reviewedAt),
      });
    }).reverse();
    const material = stageState.material
      ? Object.assign({}, stageState.material, {
          submittedText: formatDateTime(stageState.material.submittedAt),
          sizeText: formatFileSize(stageState.material.fileSize),
        })
      : null;

    this.setData({
      project,
      competition,
      stage: Object.assign({}, stage, {
        statusLabel: stageStatusLabel(stageState.status),
        statusTone: stageStatusTone(stageState.status),
      }),
      stageState: Object.assign({}, stageState, { material }),
      user,
      isAdmin,
      isMember,
      canSubmit:
        isMember &&
        project.activeStageId === stage.id &&
        ["pending", "rejected"].includes(stageState.status),
      canReview: isAdmin && stageState.status === "submitted",
      selectedFile,
      note: stageState.material ? stageState.material.note : "",
      reviewComment: "",
      history,
      ready: true,
      waitingForReview: stageState.status === "submitted" && !isAdmin,
    });
    wx.setNavigationBarTitle({ title: stage.name });
  },

  async chooseFile() {
    if (!await requireUser()) return;
    wx.chooseMessageFile({
      count: 1,
      type: "all",
      success: (result) => {
        const file = result && result.tempFiles && result.tempFiles[0];
        const path = file && (file.path || file.tempFilePath || file.tempFileURL);
        const size = Number(file && (file.size || file.fileSize) || 0);
        if (!file || !path) {
          wx.showToast({ title: "未取得可上传的文件，请重新选择", icon: "none" });
          return;
        }
        if (size > 20 * 1024 * 1024) {
          wx.showToast({ title: "材料大小不能超过20MB", icon: "none" });
          return;
        }
        this.setData({
          selectedFile: {
            name: file.name || file.originalFileName || "材料文件",
            size,
            path,
            sizeText: formatFileSize(size),
          },
        });
      },
      fail: (error) => {
        if (error && String(error.errMsg || "").includes("cancel")) return;
        wx.showToast({
          title: "未能选择文件，请检查微信文件访问权限",
          icon: "none",
        });
      },
    });
  },

  onNoteInput(event) {
    this.setData({ note: event.detail.value });
  },

  onReviewInput(event) {
    this.setData({ reviewComment: event.detail.value });
  },

  async submitMaterial() {
    if (this.data.submitting) return;
    const user = await requireUser();
    if (!user) return;
    const file = this.data.selectedFile || {};
    this.setData({ submitting: true });
    wx.showLoading({ title: file.path && !file.fileId ? "上传材料中" : "提交中" });
    try {
      const uploaded = file.path && !file.fileId
        ? await store.uploadStageFile(file)
        : {
            fileName: file.name || "",
            fileSize: Number(file.size || 0),
            fileId: file.fileId || "",
            cloudPath: file.cloudPath || "",
            tempFilePath: file.path || "",
          };
      await store.submitStage(
        this.data.projectId,
        this.data.stageId,
        user.id,
        {
          fileName: uploaded.fileName || file.name || "",
          fileSize: Number(uploaded.fileSize || file.size || 0),
          fileId: uploaded.fileId || "",
          cloudPath: uploaded.cloudPath || "",
          tempFilePath: uploaded.tempFilePath || file.path || "",
          note: this.data.note,
        },
      );
      wx.hideLoading();
      wx.showToast({ title: "已提交审核", icon: "success" });
      await this.onShow();
    } catch (error) {
      wx.hideLoading();
      wx.showToast({ title: error.message, icon: "none" });
    } finally {
      this.setData({ submitting: false });
    }
  },

  async openMaterial() {
    if (!await requireUser()) return;
    const material = this.data.stageState && this.data.stageState.material;
    if (!material || (!material.fileId && !material.tempFilePath)) {
      wx.showToast({ title: "当前只有文字说明", icon: "none" });
      return;
    }
    wx.showLoading({ title: "获取材料中" });
    try {
      const download = await store.getMaterialUrl(
        this.data.projectId,
        this.data.stageId,
      );
      const filePath = download.localPath || await new Promise((resolve, reject) => {
        wx.downloadFile({
          url: download.url,
          success: (result) => {
            if (result.statusCode === 200 && result.tempFilePath) {
              resolve(result.tempFilePath);
            } else {
              reject(new Error("材料下载失败"));
            }
          },
          fail: () => reject(new Error("材料下载失败")),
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

  approve() {
    this.review("approve");
  },

  reject() {
    this.review("reject");
  },

  async review(action) {
    if (this.data.reviewing) return;
    const user = await requireUser();
    if (!user) return;
    this.setData({ reviewing: true });
    try {
      await store.reviewStage(
        this.data.projectId,
        this.data.stageId,
        user.id,
        action,
        this.data.reviewComment,
      );
      wx.showToast({
        title: action === "approve" ? "审核已通过" : "已驳回修改",
        icon: action === "approve" ? "success" : "none",
      });
      await this.onShow();
    } catch (error) {
      wx.showToast({ title: error.message, icon: "none" });
    } finally {
      this.setData({ reviewing: false });
    }
  },
});
