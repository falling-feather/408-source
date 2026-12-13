const { createHash, randomBytes, scrypt, timingSafeEqual } = require("node:crypto");
const { promisify } = require("node:util");
const { DomainError, PASSWORD_MEMBER_PREFIX, isPasswordMember } = require("./domain");

const COLLECTION = "lab_android_identity";
const ACCESS_MS = 24 * 60 * 60 * 1000;
const CODE_MS = 5 * 60 * 1000;
const ATTEMPT_WINDOW_MS = 15 * 60 * 1000;
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const CODE_RE = /^[A-Za-z0-9_-]{24}$/;
const derive = promisify(scrypt);
const SCRYPT = { N: 1 << 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const dummySalt = randomBytes(16);
const dummyHash = randomBytes(32);

const digest = (value) => createHash("sha256").update(value).digest("hex");
const tokenId = (token) => "session-" + digest(token);
const accessDenied = () => new DomainError("UNAUTHENTICATED", "请重新登录实验室");
const badCredentials = () => new DomainError("INVALID_CREDENTIALS", "账号或密码不正确");

function isMissingDocument(error) {
  return /document with _id [^\r\n]+ does not exist/i.test(String(error && (error.errMsg || error.message) || ""));
}

function createCloudIdentityStore(db) {
  const at = (driver, id) => driver.collection(COLLECTION).doc(id);
  const adapter = (driver) => ({
    async read(id) {
      try {
        const result = await at(driver, id).get();
        const row = Array.isArray(result.data) ? result.data[0] : result.data;
        return row || null;
      } catch (error) {
        if (isMissingDocument(error)) return null;
        throw error;
      }
    },
    async set(id, data) {
      await at(driver, id).set({ data });
    },
    async remove(id) {
      await at(driver, id).remove();
    },
  });
  return {
    read: adapter(db).read,
    transact: (callback) => db.runTransaction((transaction) => callback(adapter(transaction))),
  };
}

function withExpiry(row, expiresAt) {
  return { ...row, expiresAt, deleteAfter: new Date(expiresAt) };
}

function normalizeAccount(raw) {
  if (typeof raw !== "string" || !/^[a-z0-9_.-]{4,32}$/i.test(raw.trim())) {
    throw new DomainError("VALIDATION_ERROR", "账号须为 4 至 32 位字母、数字、点、下划线或短横线");
  }
  return raw.trim().toLowerCase();
}

function validatePassword(password) {
  if (typeof password !== "string" || [...password].length < 12 || Buffer.byteLength(password, "utf8") > 256) {
    throw new DomainError("VALIDATION_ERROR", "密码至少 12 个字符，UTF-8 长度最多 256 字节");
  }
  return password;
}

async function matchesPassword(row, password) {
  const salt = row ? Buffer.from(row.salt, "base64") : dummySalt;
  const expected = row ? Buffer.from(row.passwordHash, "base64") : dummyHash;
  const hash = await derive(password, salt, 32, SCRYPT);
  return timingSafeEqual(hash, expected) && Boolean(row);
}

function createAndroidAuth({ store, getMember, registerMember, now = Date.now }) {
  const attempts = async (scope, key, limit) => {
    const id = "limit-" + digest(scope + ":" + key);
    const timestamp = now();
    await store.transact(async (tx) => {
      const row = await tx.read(id);
      const expiresAt = row && row.expiresAt > timestamp ? row.expiresAt : timestamp + ATTEMPT_WINDOW_MS;
      const count = row && row.expiresAt > timestamp ? row.count : 0;
      if (count >= limit) {
        throw new DomainError("RATE_LIMITED", "尝试过于频繁，请稍后重试");
      }
      await tx.set(id, withExpiry({ count: count + 1 }, expiresAt));
    });
  };

  const session = (member, provider) => {
    const token = randomBytes(32).toString("base64url");
    const expiresAt = now() + ACCESS_MS;
    const row = withExpiry({ openid: member.openid, memberId: member.id, provider }, expiresAt);
    return { token, expiresAt, row };
  };

  async function saveSession(member, provider) {
    const issued = session(member, provider);
    await store.transact((tx) => tx.set(tokenId(issued.token), issued.row));
    return { token: issued.token, expiresAt: issued.expiresAt, provider };
  }

  async function issueSession(openid, provider) {
    const member = await getMember(openid);
    if (!member) throw accessDenied();
    return saveSession(member, provider);
  }

  async function createWechatCode(openid) {
    const member = openid && !isPasswordMember(openid) && await getMember(openid);
    if (!member || !["active", "pending"].includes(member.status)) {
      throw new DomainError("FORBIDDEN", "请先用微信完成成员登录");
    }
    await attempts("wechat-issue", openid, 6);
    const code = randomBytes(18).toString("base64url");
    const expiresAt = now() + CODE_MS;
    await store.transact((tx) => tx.set("wxcode-" + digest(code), withExpiry({ openid, memberId: member.id }, expiresAt)));
    return { code, expiresAt };
  }

  async function redeemWechatCode(input, source) {
    await attempts("wechat-source", source, 40);
    const code = typeof input === "string" ? input.trim() : "";
    if (!CODE_RE.test(code)) throw new DomainError("INVALID_CODE", "授权码无效或已过期");
    const id = "wxcode-" + digest(code);
    const codeRow = await store.read(id);
    const member = codeRow && codeRow.expiresAt > now() && await getMember(codeRow.openid);
    if (!member || member.id !== codeRow.memberId || !["active", "pending"].includes(member.status)) {
      throw new DomainError("INVALID_CODE", "授权码无效或已过期");
    }
    const issued = session(member, "wechat");
    await store.transact(async (tx) => {
      const row = await tx.read(id);
      if (!row || row.expiresAt <= now() || row.memberId !== member.id) {
        throw new DomainError("INVALID_CODE", "授权码无效或已过期");
      }
      await tx.set(tokenId(issued.token), issued.row);
      await tx.remove(id);
    });
    return { token: issued.token, expiresAt: issued.expiresAt, provider: "wechat" };
  }

  async function passwordSession({ account: raw, password, nickname }, source, register) {
    await attempts("password-source", source, 45);
    const account = normalizeAccount(raw);
    const supplied = validatePassword(password);
    await attempts("password-account", account, 10);
    const id = "account-" + digest(account);
    let row = await store.read(id);
    if (register && !row) {
      await attempts("registration-source", source, 8);
      const salt = randomBytes(16);
      const hash = await derive(supplied, salt, 32, SCRYPT);
      const candidate = {
        openid: PASSWORD_MEMBER_PREFIX + randomBytes(16).toString("hex"),
        salt: salt.toString("base64"),
        passwordHash: hash.toString("base64"),
        createdAt: now(),
      };
      row = await store.transact(async (tx) => {
        const existing = await tx.read(id);
        if (existing) return existing;
        await tx.set(id, candidate);
        return candidate;
      });
    }
    if (!await matchesPassword(row, supplied)) throw badCredentials();
    let member = await getMember(row.openid);
    if (!member && register) {
      // A retry after a failed workspace write completes the reservation with the same credentials.
      await registerMember(row.openid, nickname);
      member = await getMember(row.openid);
    }
    if (!member) throw new DomainError("REGISTRATION_PENDING", "请再次提交注册申请");
    return saveSession(member, "password");
  }

  async function resolve(token) {
    if (!TOKEN_RE.test(token)) throw accessDenied();
    const row = await store.read(tokenId(token));
    const member = row && row.expiresAt > now() && await getMember(row.openid);
    if (!member || member.id !== row.memberId) throw accessDenied();
    return row;
  }

  async function revoke(token) {
    if (!TOKEN_RE.test(token)) throw accessDenied();
    const id = tokenId(token);
    await store.transact(async (tx) => {
      if (await tx.read(id)) await tx.remove(id);
    });
  }

  return { createWechatCode, redeemWechatCode, passwordSession, resolve, revoke, issueSession };
}

module.exports = { createAndroidAuth, createCloudIdentityStore, isPasswordMember, withExpiry, digest };
