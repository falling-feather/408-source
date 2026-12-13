const { DomainError } = require("./domain");

const MAX_REQUEST_BYTES = 256 * 1024;
const requestIdPattern = /^[A-Za-z0-9_.:-]{1,128}$/;
const methodPattern = /^(GET|POST|DELETE|PUT|PATCH|HEAD|OPTIONS)$/;
const internalActions = new Set(["login", "registerAndroidPasswordMember", "createAndroidWechatCode", "health", "recordAttendanceExport"]);

const statusFor = (code) => {
  if (code === "UNAUTHENTICATED" || code === "INVALID_CREDENTIALS" || code === "INVALID_CODE") return 401;
  if (code === "FORBIDDEN") return 403;
  if (code === "NOT_FOUND" || code === "APP_SERVER_DISABLED") return 404;
  if (code === "RATE_LIMITED") return 429;
  if (code === "INTERNAL_ERROR" || code === "DATABASE_NOT_READY") return 500;
  return 400;
};

function reply(document) {
  return {
    statusCode: document.ok ? 200 : statusFor(document.error.code),
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
    isBase64Encoded: false,
    body: JSON.stringify(document),
  };
}

const ok = (data) => reply({ ok: true, data });
const invalid = (message) => new DomainError("VALIDATION_ERROR", message);

function isHttpEvent(event) {
  return Boolean(event && typeof event.httpMethod === "string" && methodPattern.test(event.httpMethod) &&
    typeof event.path === "string" && event.requestContext && typeof event.requestContext === "object");
}

function readBody(event) {
  if (typeof event.body !== "string" || event.body.length > MAX_REQUEST_BYTES * 2) {
    throw invalid("请求正文格式或长度不正确");
  }
  const text = event.isBase64Encoded ? Buffer.from(event.body, "base64").toString("utf8") : event.body;
  if (Buffer.byteLength(text, "utf8") > MAX_REQUEST_BYTES) throw invalid("请求长度超过限制");
  try {
    const value = JSON.parse(text);
    if (!value || typeof value !== "object" || Array.isArray(value)) throw invalid("请求正文格式不正确");
    return value;
  } catch (error) {
    throw invalid("请求正文格式不正确");
  }
}

function bearer(event) {
  const headers = event.headers || {};
  const key = Object.keys(headers).find((name) => name.toLowerCase() === "authorization");
  if (!key) return "";
  const value = headers[key];
  if (typeof value !== "string" || !/^Bearer [A-Za-z0-9_-]{43}$/.test(value)) {
    throw new DomainError("UNAUTHENTICATED", "请重新登录实验室");
  }
  return value.slice(7);
}

function sourceOf(event) {
  const context = event.requestContext || {};
  const ip = context.identity?.sourceIp || context.http?.sourceIp || context.sourceIp;
  return typeof ip === "string" && /^[0-9a-f:.]{1,64}$/i.test(ip) ? ip : "gateway";
}

function createAndroidGateway({ auth, uploads, publicSession, dispatch, logger = console }) {
  async function run(event) {
    const match = String(event.path).match(/(?:^|\/)(v1\/(?:session|action|uploads\/(?:prepare|complete)))\/?$/);
    if (!match) throw new DomainError("NOT_FOUND", "接口不存在");
    const route = match[1];
    const method = event.httpMethod;
    const token = bearer(event);
    if (route === "v1/session" && method === "DELETE") {
      if (token) await auth.revoke(token);
      return ok({});
    }
    if (method !== "POST") throw new DomainError("NOT_FOUND", "接口不存在");
    const data = readBody(event);

    if (route === "v1/session") {
      const source = sourceOf(event);
      if (data.mode === "wechat") return ok(await auth.redeemWechatCode(data.code, source));
      if (data.mode === "password" || data.mode === "register") {
        return ok(await auth.passwordSession(data, source, data.mode === "register"));
      }
      throw invalid("请选择微信授权或账号密码登录");
    }

    if (route === "v1/action") {
      const { action, payload = {}, requestId } = data;
      if (typeof action !== "string" || !/^[A-Za-z][A-Za-z0-9]{0,63}$/.test(action) ||
          typeof requestId !== "string" || !requestIdPattern.test(requestId) ||
          !payload || typeof payload !== "object" || Array.isArray(payload)) {
        throw invalid("缺少有效的操作、参数或请求标识");
      }
      if (internalActions.has(action)) throw new DomainError("FORBIDDEN", "该操作由对应平台入口处理");
      if (!token && action === "session") return ok(await publicSession());
      const { openid } = await auth.resolve(token);
      if (action === "submitTask") {
        if (!Array.isArray(payload.materials) || payload.materials.length < 1 || payload.materials.length > 6) {
          throw invalid("请选择 1 至 6 份任务材料");
        }
        await Promise.all(payload.materials.map((file) => uploads.verify(openid, "task", file)));
      }
      if (action === "submitStage") await uploads.verify(openid, "stage", payload.material);
      if (action === "updateProfile" && payload.avatarUrl) {
        await uploads.verify(openid, "avatar", { fileId: payload.avatarUrl });
      }
      return reply(await dispatch(openid, { action, payload, requestId }));
    }

    const { openid } = await auth.resolve(token);
    return route === "v1/uploads/prepare"
      ? ok(await uploads.prepare(openid, data))
      : ok(await uploads.complete(openid, data.uploadId));
  }

  return {
    async handle(event) {
      try {
        return await run(event);
      } catch (error) {
        if (error instanceof DomainError) {
          return reply({ ok: false, error: { code: error.code, message: error.message } });
        }
        logger.error("android gateway request failed", { code: error.code || error.errCode, name: error.name });
        return reply({ ok: false, error: { code: "INTERNAL_ERROR", message: "云服务暂时不可用，请稍后重试" } });
      }
    },
  };
}

const disabled = () => reply({ ok: false, error: { code: "APP_SERVER_DISABLED", message: "此云环境尚未开启安卓接入" } });

module.exports = { createAndroidGateway, isHttpEvent, disabled };
