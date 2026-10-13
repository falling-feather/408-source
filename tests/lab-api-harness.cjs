const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");

// 使用实际云函数入口和领域代码，仅替换云 SDK 的数据库、身份与存储传输。
function createLabApi(initialState) {
  let state = structuredClone(initialState);
  let openid = "";
  const calls = [];
  const cloud = {
    DYNAMIC_CURRENT_ENV: "fixture", init() {},
    getWXContext: () => ({ OPENID: openid, ENV: "fixture" }),
    database: () => ({ collection: () => ({
      where: (predicate) => ({
        limit() { return this; },
        async get() { return { data: [{ _id: "primary", ...structuredClone(state) }] }; },
        async update({ data }) {
          if (predicate.version !== state.version) return { stats: { updated: 0 } };
          state = structuredClone(data);
          return { stats: { updated: 1 } };
        },
      }),
    }) }),
    async getTempFileURL({ fileList }) {
      calls.push({ kind: "sign", fileIds: Array.from(fileList) });
      return { fileList: fileList.map((fileID) => ({ fileID, status: 0,
        tempFileURL: `https://storage.example/${encodeURIComponent(fileID)}` })) };
    },
    async deleteFile({ fileList }) {
      calls.push({ kind: "delete", fileIds: Array.from(fileList) });
      return { fileList: fileList.map((fileID) => ({ fileID, status: 0 })) };
    },
  };
  const sourcePath = path.resolve(__dirname, "../cloudfunctions/labApi/index.js");
  const realRequire = createRequire(sourcePath);
  const module = { exports: {} };
  const run = vm.runInNewContext(`(function(exports, require, module) {${fs.readFileSync(sourcePath, "utf8")}\n})`, {
    Buffer, process: { env: {} }, console: { warn() {}, error() {} },
  }, { filename: sourcePath });
  run(module.exports, (name) => name === "wx-server-sdk" ? cloud : realRequire(name), module);
  return {
    calls,
    get state() { return state; },
    async invoke(identity, action, payload = {}, requestId = "") {
      openid = identity;
      const response = await module.exports.main({ action, payload, requestId });
      if (!response.ok) {
        const error = new Error(response.error.message);
        error.code = response.error.code;
        throw error;
      }
      return response.data;
    },
  };
}

module.exports = { createLabApi };
