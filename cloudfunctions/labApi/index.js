const cloud = require("wx-server-sdk");
const {
  DomainError,
  SCHEMA_VERSION,
  createInitialState,
  createSnapshot,
  dispatchMutation,
  ensureState,
  getMaterial,
  getSession,
} = require("./domain");

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const COLLECTION = "lab_workspaces";
const WORKSPACE_ID = "primary";
const MAX_WRITE_RETRIES = 5;

function success(data) {
  return { ok: true, data };
}

function failure(error) {
  const known = error instanceof DomainError;
  const rawMessage = String((error && error.message) || "");
  const databaseNotReady =
    rawMessage.includes("DATABASE_COLLECTION_NOT_EXIST") ||
    rawMessage.includes("database collection not exists");
  console.error("labApi error", {
    name: error && error.name,
    code: error && error.code,
    message: error && error.message,
  });
  return {
    ok: false,
    error: {
      code: known
        ? error.code
        : databaseNotReady
          ? "DATABASE_NOT_READY"
          : "INTERNAL_ERROR",
      message: known
        ? error.message
        : databaseNotReady
          ? "云数据库尚未初始化，请联系管理员完成配置"
          : "云端服务暂时不可用，请稍后重试",
    },
  };
}

async function queryState() {
  const result = await db
    .collection(COLLECTION)
    .where({ _id: WORKSPACE_ID })
    .limit(1)
    .get();
  if (!result.data || result.data.length === 0) return null;
  const state = Object.assign({}, result.data[0]);
  delete state._id;
  return ensureState(state);
}

async function ensureStateDocument() {
  let state = await queryState();
  if (state) return state;
  state = createInitialState();
  try {
    await db.collection(COLLECTION).doc(WORKSPACE_ID).set({ data: state });
  } catch (error) {
    const concurrentState = await queryState();
    if (concurrentState) return concurrentState;
    throw error;
  }
  return state;
}

function updatedCount(result) {
  if (!result) return 0;
  if (result.stats && Number.isFinite(result.stats.updated)) {
    return Number(result.stats.updated);
  }
  if (Number.isFinite(result.updated)) return Number(result.updated);
  return 0;
}

async function mutateState(openid, unionid, action, payload) {
  for (let attempt = 0; attempt < MAX_WRITE_RETRIES; attempt += 1) {
    const state = await ensureStateDocument();
    const baseVersion = Number(state.version || 0);
    const mutation = dispatchMutation(
      state,
      openid,
      unionid,
      action,
      payload,
    );
    mutation.state.version = baseVersion + 1;
    const updateData = Object.assign({}, mutation.state);
    const updateResult = await db
      .collection(COLLECTION)
      .where({ _id: WORKSPACE_ID, version: baseVersion })
      .update({ data: updateData });
    if (updatedCount(updateResult) === 1) {
      return {
        result: mutation.result,
        snapshot: createSnapshot(mutation.state, openid),
      };
    }
  }
  throw new DomainError(
    "WRITE_CONFLICT",
    "数据刚被其他成员更新，请刷新后重试",
  );
}

async function createMaterialUrl(state, openid, payload) {
  const material = getMaterial(
    state,
    openid,
    String(payload.projectId || ""),
    String(payload.stageId || ""),
  );
  const response = await cloud.getTempFileURL({
    fileList: [material.fileId],
  });
  const file = response.fileList && response.fileList[0];
  if (!file || file.status !== 0 || !file.tempFileURL) {
    throw new DomainError("FILE_UNAVAILABLE", "材料文件暂时无法下载");
  }
  return {
    fileName: material.fileName,
    url: file.tempFileURL,
  };
}

exports.main = async (event) => {
  const context = cloud.getWXContext();
  const openid = context.OPENID;
  const unionid = context.UNIONID || "";
  const action = String((event && event.action) || "");
  const payload = (event && event.payload) || {};

  if (!openid) {
    return failure(new DomainError("UNAUTHENTICATED", "无法识别微信身份"));
  }

  try {
    if (action === "health") {
      const state = await queryState();
      return success({
        schemaVersion: SCHEMA_VERSION,
        initialized: Boolean(state),
        environment: context.ENV || "",
      });
    }
    if (action === "session") {
      const state = await ensureStateDocument();
      return success(getSession(state, openid));
    }
    if (action === "getMaterialUrl") {
      const state = await ensureStateDocument();
      return success(await createMaterialUrl(state, openid, payload));
    }
    return success(await mutateState(openid, unionid, action, payload));
  } catch (error) {
    return failure(error);
  }
};
