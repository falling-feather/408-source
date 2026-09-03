const crypto = require("crypto");

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (!value || typeof value !== "object") return value;
  const result = {};
  Object.keys(value).sort().forEach((key) => {
    result[key] = canonicalize(value[key]);
  });
  return result;
}

function requestFingerprint(action, payload) {
  const serialized = JSON.stringify([
    String(action || ""),
    canonicalize(payload || {}),
  ]);
  return crypto.createHash("sha256").update(serialized).digest("hex");
}

module.exports = {
  canonicalize,
  requestFingerprint,
};
