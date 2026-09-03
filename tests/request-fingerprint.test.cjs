const test = require("node:test");
const assert = require("node:assert/strict");

const { requestFingerprint } = require(
  "../cloudfunctions/labApi/request-fingerprint",
);

test("idempotency fingerprints ignore object key order but detect changed intent", () => {
  const first = requestFingerprint("saveNotice", {
    title: "通知",
    nested: { priority: "urgent", users: ["u1", "u2"] },
  });
  const reordered = requestFingerprint("saveNotice", {
    nested: { users: ["u1", "u2"], priority: "urgent" },
    title: "通知",
  });
  const changedPayload = requestFingerprint("saveNotice", {
    nested: { users: ["u1", "u3"], priority: "urgent" },
    title: "通知",
  });
  const changedAction = requestFingerprint("revokeNotice", {
    nested: { users: ["u1", "u2"], priority: "urgent" },
    title: "通知",
  });
  assert.equal(first, reordered);
  assert.notEqual(first, changedPayload);
  assert.notEqual(first, changedAction);
  assert.match(first, /^[a-f0-9]{64}$/);
});
