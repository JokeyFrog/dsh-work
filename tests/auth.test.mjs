import test from "node:test";
import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import { join, resolve } from "node:path";
import { PassThrough } from "node:stream";
import { isTokenExpired } from "../vendor/hiklink-cli/src/auth.mjs";
import { main } from "../vendor/hiklink-cli/src/cli.mjs";

const jwt = (exp) =>
  "header." + Buffer.from(JSON.stringify({ exp })).toString("base64url") + ".signature";

test("opaque credentials do not trigger repeated Keychain reads; JWT expiry remains enforced", () => {
  assert.equal(isTokenExpired("opaque-test-token"), false);
  assert.equal(isTokenExpired(""), true);
  assert.equal(isTokenExpired(jwt(1)), true);
  assert.equal(
    isTokenExpired(jwt(Math.floor(Date.now() / 1000) + 3600)),
    false,
  );
});

async function authFixture(t, { token, systemToken = jwt(1), denied = false, platform = "darwin", status = 200, errcode = 40030 } = {}) {
  await mkdir(resolve(".runtime"), { recursive: true });
  const root = await mkdtemp(resolve(".runtime/auth-keychain-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const env = { ...process.env };
  const descriptor = Object.getOwnPropertyDescriptor(process, "platform");
  Object.defineProperty(process, "platform", { value: platform });
  for (const key of Object.keys(process.env)) {
    if (key.startsWith("HIKLINK")) delete process.env[key];
  }
  process.env.HIKLINK_CONFIG_DIR = join(root, "config");
  process.env.HIKLINK_PASSWORD = "synthetic-password";
  t.after(() => {
    Object.defineProperty(process, "platform", descriptor);
    for (const key of Object.keys(process.env)) {
      if (key.startsWith("HIKLINK")) delete process.env[key];
    }
    for (const [key, value] of Object.entries(env)) {
      if (key.startsWith("HIKLINK")) process.env[key] = value;
    }
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  await mkdir(join(root, ".HikLink-cli"));
  await writeFile(join(root, ".HikLink-cli/user-info.json"), JSON.stringify([
    { uid: "other-user", accountId: 1234 },
    { uid: "test-user", accountId: 5098 },
  ]));
  await mkdir(process.env.HIKLINK_CONFIG_DIR);
  const configFile = join(process.env.HIKLINK_CONFIG_DIR, "config.json");
  await writeFile(configFile, JSON.stringify({ username: "test-user", accessToken: token }));
  t.mock.method(os, "homedir", () => root);
  t.mock.method(fs, "existsSync", () => true);
  const spawns = [], requests = [];
  t.mock.method(childProcess, "spawn", (file, args, options) => {
    spawns.push({ file, args, options });
    const child = new EventEmitter();
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = () => true;
    process.nextTick(() => {
      const credentialRead = file === "/usr/bin/security" || file === "powershell";
      if (credentialRead && !denied) child.stdout.write(JSON.stringify({ token: systemToken }));
      child.stdout.end();
      child.stderr.end();
      child.emit("close", credentialRead && denied ? 1 : 0);
    });
    return child;
  });
  syncBuiltinESMExports();
  t.mock.method(globalThis, "fetch", async (url, options) => {
    requests.push({ url: String(url), options });
    return Response.json({ errcode, errmsg: errcode ? "token expired" : "ok", data: [] }, { status });
  });
  t.mock.method(console, "log", () => {});
  t.mock.method(console, "error", () => {});
  const call = () => main(["im", "chat-list", "--base-url=http://hiklink.invalid"]);
  return { spawns, requests, call, config: async () => JSON.parse(await readFile(configFile, "utf8")) };
}

for (const [name, options] of [
  ["locally expired JWT", { token: jwt(1) }],
  ["HTTP 401 on an opaque token", { token: "synthetic-opaque", status: 401, errcode: 401 }],
  ["server rejection before local JWT expiry", { token: jwt(4102444800) }],
  ["denied Keychain access", { token: jwt(1), denied: true }],
]) {
  test(`macOS automatic recovery never opens Keychain after ${name}`, async t => {
    const { spawns, call } = await authFixture(t, options);
    for (let attempt = 0; attempt < 3; attempt++) assert.equal(await call(), 1);
    assert.equal(spawns.length, 0, "repeated background probes must not start an interactive credential reader");
  });
}

test("macOS missing credentials fail without opening Keychain", async t => {
  const { spawns, call } = await authFixture(t);
  await assert.rejects(call(), /未登录|登录态已失效/);
  assert.equal(spawns.length, 0);
});

test("explicit macOS login can read the matching Keychain token and resume API calls", async t => {
  const token = jwt(4102444800);
  const { spawns, requests, call, config } = await authFixture(t, { systemToken: token, errcode: 0 });
  assert.equal(await main(["login", "--username=test-user"]), 0);
  assert.equal(spawns.length, 2);
  assert.match(spawns[0].file, /HikLink-cli-darwin-/);
  assert.deepEqual(spawns[0].args, ["login", "-u", "test-user"]);
  assert.equal(spawns[0].options.env.HIKLINK_PASSWORD, undefined);
  assert.equal(spawns[1].file, "/usr/bin/security");
  assert.deepEqual(spawns[1].args, ["find-generic-password", "-s", "HikLink-cli", "-a", "Global-test-user5098", "-w"]);
  assert.equal((await config()).accessToken, token);
  assert.equal(await call(), 0);
  assert.equal(requests[0].options.headers.Authorization, token);
  assert.equal(spawns.length, 2, "valid stored credentials must not read Keychain again");
});

test("denying explicit macOS login does not allow background Keychain prompts later", async t => {
  const { spawns, call, config } = await authFixture(t, { denied: true, token: jwt(1) });
  await assert.rejects(main(["login", "--username=test-user"]), /钥匙串/);
  assert.equal((await config()).accessToken, jwt(1));
  const loginSpawns = spawns.length;
  for (let attempt = 0; attempt < 3; attempt++) assert.equal(await call(), 1);
  assert.equal(spawns.length, loginSpawns);
});

test("MOA authentication never falls back to HikLink Keychain", async t => {
  const { spawns, call } = await authFixture(t, { token: "synthetic-moa" });
  process.env.HIKLINK_AUTH_SCOPE = "moa";
  assert.equal(await call(), 1);
  assert.equal(spawns.length, 0);
});

test("Windows background credential synchronization remains available", async t => {
  const token = jwt(4102444800);
  const { spawns, call, config } = await authFixture(t, { platform: "win32", token: jwt(1), systemToken: token, errcode: 0 });
  assert.equal(await call(), 0);
  assert.equal(spawns.length, 1);
  assert.equal(spawns[0].file, "powershell");
  assert.equal((await config()).accessToken, token);
});
