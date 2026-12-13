const { randomUUID } = require("node:crypto");
const https = require("node:https");
const { DomainError } = require("./domain");
const { digest, withExpiry } = require("./android-auth");

const MAX_BYTES = 20 * 1024 * 1024;
const READY_MS = 24 * 60 * 60 * 1000;
const STAGING_MS = 15 * 60 * 1000;
const LEASE_MS = 75 * 1000;
const kinds = Object.freeze({
  task: "lab-task-submissions",
  stage: "lab-submissions",
  avatar: "lab-avatars",
});
const unavailable = () => new DomainError("FILE_UNAVAILABLE", "文件还未上传完成，请重试");
const forbidden = () => new DomainError("FORBIDDEN", "文件不属于当前成员或当前操作");

function readLimitedHttps(url, expectedSize) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    if (target.protocol !== "https:" || target.username || target.password) {
      reject(unavailable());
      return;
    }
    const request = https.get(target, (response) => {
      if (response.statusCode !== 200 || Number(response.headers["content-length"]) !== expectedSize) {
        response.resume();
        reject(unavailable());
        return;
      }
      let size = 0;
      const buffers = [];
      response.on("data", (chunk) => {
        size += chunk.length;
        if (size > expectedSize || size > MAX_BYTES) {
          response.destroy(unavailable());
        } else {
          buffers.push(chunk);
        }
      });
      response.on("error", reject);
      response.on("end", () => size === expectedSize
        ? resolve(Buffer.concat(buffers, size)) : reject(unavailable()));
    });
    request.setTimeout(20000, () => request.destroy(unavailable()));
    request.on("error", reject);
  });
}

function createCloudUploadProvider(cloud) {
  let storage;
  return {
    async sign(cloudPath) {
      if (!storage) {
        const cloudbase = require("@cloudbase/node-sdk");
        storage = cloudbase.init({ env: cloudbase.SYMBOL_CURRENT_ENV });
      }
      const { data } = await storage.getUploadMetadata({ cloudPath });
      if (!data || typeof data.url !== "string" || !data.url.startsWith("https:") ||
          typeof data.fileId !== "string" || !data.fileId.endsWith("/" + cloudPath) ||
          typeof data.authorization !== "string" || typeof data.token !== "string" ||
          typeof data.cosFileId !== "string") {
        throw unavailable();
      }
      return {
        fileId: data.fileId,
        url: data.url,
        headers: {
          authorization: data.authorization,
          Signature: data.authorization,
          key: encodeURIComponent(cloudPath),
          "x-cos-security-token": data.token,
          "x-cos-meta-fileid": data.cosFileId,
        },
      };
    },
    async read(fileId, expectedSize) {
      const { fileList } = await cloud.getTempFileURL({ fileList: [fileId] });
      const file = fileList && fileList[0];
      if (!file || file.status !== 0 || !file.tempFileURL) throw unavailable();
      return readLimitedHttps(file.tempFileURL, expectedSize);
    },
    save: (cloudPath, fileContent) => cloud.uploadFile({ cloudPath, fileContent }),
    remove: (fileId) => cloud.deleteFile({ fileList: [fileId] }),
  };
}

function assertUploadAccess(member, kind) {
  if (!member || !(member.status === "active" || kind === "avatar" && member.status === "pending")) {
    throw forbidden();
  }
}

function createAndroidUploads({ store, provider, getMember, now = Date.now, logger = console }) {
  async function prepare(openid, { kind, name, size }) {
    if (!Object.prototype.hasOwnProperty.call(kinds, kind) ||
        !Number.isInteger(size) || size < 1 || size > MAX_BYTES) {
      throw new DomainError("VALIDATION_ERROR", "请选择不超过 20 MB 的有效文件");
    }
    const member = await getMember(openid);
    assertUploadAccess(member, kind);
    const fileName = (String(name || "材料").replace(/[\x00-\x1f\\/]/g, "_").trim() || "材料").slice(0, 120);
    const extension = (fileName.match(/\.[A-Za-z0-9]{1,10}$/) || [""])[0].toLowerCase();
    const uploadId = randomUUID();
    const stagingPath = "lab-android-staging/" + member.id + "/" + uploadId;
    const cloudPath = kinds[kind] + "/" + member.id + "/" + uploadId + extension;
    const signed = await provider.sign(stagingPath);
    const expiresAt = now() + STAGING_MS;
    await store.transact((tx) => tx.set("upload-" + uploadId, withExpiry({
      openid, kind, fileName, fileSize: size, stagingFileId: signed.fileId, cloudPath, leaseUntil: 0,
    }, expiresAt)));
    return { uploadId, url: signed.url, headers: signed.headers, expiresAt };
  }

  async function complete(openid, uploadId) {
    if (typeof uploadId !== "string" || !/^[0-9a-f-]{36}$/.test(uploadId)) throw unavailable();
    const id = "upload-" + uploadId;
    const member = await getMember(openid);
    const lease = randomUUID();
    const row = await store.transact(async (tx) => {
      const current = await tx.read(id);
      if (!current || current.openid !== openid || current.expiresAt <= now()) throw unavailable();
      assertUploadAccess(member, current.kind);
      if (current.file) return current;
      if (current.leaseUntil > now()) {
        throw new DomainError("UPLOAD_BUSY", "文件正在保存，请稍后重试");
      }
      const reserved = { ...current, lease, leaseUntil: now() + LEASE_MS };
      delete reserved._id;
      await tx.set(id, reserved);
      return reserved;
    });
    if (row.file) return row.file;
    let file;
    try {
      const content = await provider.read(row.stagingFileId, row.fileSize);
      if (!Buffer.isBuffer(content) || content.length !== row.fileSize) throw unavailable();
      const { fileID } = await provider.save(row.cloudPath, content);
      if (typeof fileID !== "string" || !fileID.startsWith("cloud://") || !fileID.endsWith("/" + row.cloudPath)) {
        throw unavailable();
      }
      file = { fileId: fileID, cloudPath: row.cloudPath, fileName: row.fileName, fileSize: row.fileSize };
      const expiresAt = now() + READY_MS;
      await store.transact(async (tx) => {
        const current = await tx.read(id);
        if (!current || current.lease !== lease) throw unavailable();
        await tx.set("asset-" + digest(fileID), withExpiry({ openid, kind: row.kind, file }, expiresAt));
        await tx.set(id, withExpiry({ openid, kind: row.kind, file }, expiresAt));
      });
    } catch (error) {
      try {
        await store.transact(async (tx) => {
          const current = await tx.read(id);
          if (current && current.lease === lease && !current.file) {
            const reset = { ...current, leaseUntil: 0 };
            delete reset._id;
            await tx.set(id, reset);
          }
        });
      } catch (resetError) {
        logger.warn("android upload lease reset failed", { code: resetError.code || resetError.errCode });
      }
      throw error;
    }
    try { await provider.remove(row.stagingFileId); }
    catch (error) { logger.warn("android staging cleanup failed", { code: error.code || error.errCode }); }
    return file;
  }

  async function verify(openid, kind, input) {
    if (!input || typeof input.fileId !== "string" || input.fileId.length > 512) throw forbidden();
    const receipt = await store.read("asset-" + digest(input.fileId));
    if (!receipt || receipt.openid !== openid || receipt.kind !== kind ||
        receipt.expiresAt <= now() || receipt.file.fileId !== input.fileId) throw forbidden();
    if (kind !== "avatar" &&
        (receipt.file.cloudPath !== input.cloudPath || receipt.file.fileSize !== input.fileSize ||
         receipt.file.fileName !== input.fileName)) throw forbidden();
  }

  return { prepare, complete, verify };
}

module.exports = { createAndroidUploads, createCloudUploadProvider };
