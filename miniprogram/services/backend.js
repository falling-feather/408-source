const runtime = require("../config/runtime");
const localStore = require("./store");
const cloudStore = require("./cloud-store");

const useCloud = Boolean(runtime.cloud && runtime.cloud.enabled);
const active = useCloud ? cloudStore : localStore;

function init() {
  return useCloud ? cloudStore.init() : Promise.resolve(localStore.init());
}

function sync() {
  return useCloud
    ? cloudStore.sync()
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

module.exports = Object.assign({}, active, {
  init,
  sync,
  findIdentityUser,
  uploadStageFile,
  getMaterialUrl,
  isCloudBackend: useCloud,
});
