const runtime = require("../config/runtime");
const localStore = require("./store");
const cloudStore = require("./cloud-store");

const useCloud = Boolean(runtime.cloud && runtime.cloud.enabled);
const active = useCloud ? cloudStore : localStore;

function init() {
  return useCloud ? cloudStore.init() : Promise.resolve(localStore.init());
}

function sync(options) {
  return useCloud
    ? cloudStore.sync(options)
    : Promise.resolve(localStore.getCurrentUser());
}

function findIdentityUser(identity) {
  return useCloud
    ? cloudStore.findIdentityUser(identity)
    : Promise.resolve(
        localStore.getUserByIdentityKey(identity && identity.identityKey),
      );
}

function uploadStageFile(file) {
  if (useCloud) return cloudStore.uploadStageFile(file);
  return Promise.resolve({
    fileName: file && file.name || "",
    fileSize: Number(file && file.size || 0),
    tempFilePath: file && file.path || "",
  });
}

function uploadTaskFile(file) {
  if (useCloud) return cloudStore.uploadTaskFile(file);
  return Promise.resolve({
    fileName: file && file.name || "",
    fileSize: Number(file && file.size || 0),
    tempFilePath: file && file.path || "",
  });
}

function getMaterialUrl(projectId, stageId) {
  if (useCloud) return cloudStore.getMaterialUrl(projectId, stageId);
  const project = localStore.getProject(projectId);
  const stage = project && project.stageStates.find(
    (item) => item.stageId === stageId,
  );
  const material = stage && stage.material;
  return Promise.resolve({
    fileName: material && material.fileName || "",
    localPath: material && material.tempFilePath || "",
  });
}

function fetchTaskSubmissions(taskId) {
  return useCloud
    ? cloudStore.fetchTaskSubmissions(taskId)
    : Promise.resolve(localStore.listTaskSubmissions(taskId));
}

function getTaskMaterialUrl(taskId, userId, fileId) {
  if (useCloud) return cloudStore.getTaskMaterialUrl(taskId, userId, fileId);
  const completion = localStore.getTaskCompletion(taskId, userId);
  const material = completion && (completion.materials || []).find(
    (item) => item.fileId === fileId || (!fileId && item.tempFilePath),
  );
  if (!material) return Promise.reject(new Error("任务材料不存在"));
  return Promise.resolve({
    fileName: material.fileName || "任务材料",
    localPath: material.tempFilePath || "",
  });
}

module.exports = Object.assign({}, active, {
  init,
  sync,
  findIdentityUser,
  uploadStageFile,
  uploadTaskFile,
  getMaterialUrl,
  fetchTaskSubmissions,
  getTaskMaterialUrl,
  isCloudBackend: useCloud,
});
