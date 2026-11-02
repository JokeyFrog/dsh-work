import test from "node:test";
import assert from "node:assert/strict";
import { isTokenExpired } from "../vendor/hiklink-cli/src/auth.mjs";
test("opaque credentials do not trigger repeated Keychain reads; JWT expiry remains enforced", () => {
  assert.equal(isTokenExpired("opaque-test-token"), false);
  assert.equal(isTokenExpired(""), true);
  const jwt = (exp) =>
    "header." +
    Buffer.from(JSON.stringify({ exp })).toString("base64url") +
    ".signature";
  assert.equal(isTokenExpired(jwt(1)), true);
  assert.equal(
    isTokenExpired(jwt(Math.floor(Date.now() / 1000) + 3600)),
    false,
  );
});
