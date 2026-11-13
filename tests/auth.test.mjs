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
import { isTokenExpired, readSystemCredentialPassword, saveSystemCredentialPassword } from "../vendor/hiklink-cli/src/auth.mjs";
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

test("DSH host-managed recovery never reads official credentials or starts the vendor login", async t => {
  for (const token of [jwt(1), jwt(Math.floor(Date.now() / 1000) + 3600)]) {
    const f = await authFixture(t, { token, savedPassword: "synthetic-password" });
    process.env.HIKLINK_AUTH_RECOVERY = "host";
    try { await f.call(); } catch {}
    assert.equal(f.spawns.length, 0);
    assert.equal(f.requests.length, token === jwt(1) ? 0 : 1);
  }
});

async function authFixture(t, { token, systemToken = jwt(1), savedPassword, renewedToken, denied = false, helperMissing = false, platform = "darwin", status = 200, errcode = 40030 } = {}) {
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
  t.mock.method(fs, "existsSync", path => !(helperMissing && String(path).endsWith("/hiklink-keychain")));
  const spawns = [], requests = [], inputs = [];
  let loggedIn = false;
  let storedPassword = savedPassword;
  t.mock.method(childProcess, "spawn", (file, args, options) => {
    spawns.push({ file, args, options });
    const child = new EventEmitter();
    child.stdin = new PassThrough();
    let childInput = "";
    child.stdin.on("data", chunk => { inputs.push(chunk.toString()); childInput += chunk; });
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = () => true;
    process.nextTick(() => {
      const credentialRead = file === "/usr/bin/security" || file === "powershell";
      if (credentialRead && !denied) child.stdout.write(JSON.stringify({ token: systemToken }));
      const passwordWrite = file.endsWith("/hiklink-keychain") && args[0] === "--write-password";
      const silentRead = file.endsWith("/hiklink-keychain") && !passwordWrite;
      let value;
      if (silentRead && !denied) {
        if (args.at(-1).startsWith("pwd-")) value = storedPassword;
        else value = savedPassword === undefined && !args.includes("--interactive") ? undefined : JSON.stringify({ token: loggedIn ? renewedToken || systemToken : systemToken });
        if (value !== undefined) child.stdout.write(value);
      }
      if (passwordWrite && !denied) storedPassword = childInput;
      if (!credentialRead && !silentRead && !passwordWrite) loggedIn = true;
      child.stdout.end();
      child.stderr.end();
      child.emit("close", credentialRead && denied || silentRead && value === undefined || passwordWrite && denied ? 1 : 0);
    });
    return child;
  });
  syncBuiltinESMExports();
  t.mock.method(globalThis, "fetch", async (url, options) => {
    requests.push({ url: String(url), options });
    if (renewedToken && options.headers.Authorization === renewedToken)
      return Response.json({errcode:0, data:[]});
    return Response.json({ errcode, errmsg: errcode ? "token expired" : "ok", data: [] }, { status });
  });
  t.mock.method(console, "log", () => {});
  t.mock.method(console, "error", () => {});
  const call = () => main(["im", "chat-list", "--base-url=http://hiklink.invalid"]);
  return { spawns, requests, inputs, call, config: async () => JSON.parse(await readFile(configFile, "utf8")) };
}

test("explicit macOS login updates the existing saved OA password for later renewal", async t => {
  const {spawns} = await authFixture(t, {savedPassword:"stale-OA-password",systemToken:jwt(4102444800)});
  assert.equal(await main(["login","--username=test-user"]), 0);
  assert.equal(await readSystemCredentialPassword("test-user"), "synthetic-password", "successful login must replace the obsolete cached OA password");
  const writer = spawns.find(s => s.args[0] === "--write-password");
  assert.ok(writer);
  assert.deepEqual(writer.args,["--write-password","pwd-Global-test-user5098"]);
  assert.equal(writer.options.env.HIKLINK_PASSWORD, undefined);
  assert.ok(!writer.args.join(" ").includes("synthetic-password"));
});

test("macOS password update cannot use another OA account or prompt after refusal", async t => {
  const {spawns} = await authFixture(t, {savedPassword:"old-password",denied:true});
  assert.equal(await saveSystemCredentialPassword("unknown-user","new-password"),false);
  assert.equal(spawns.length,0);
  assert.equal(await saveSystemCredentialPassword("test-user","new-password"),false);
  assert.ok(spawns.every(s => s.file.endsWith("/hiklink-keychain") && s.args[0] === "--write-password" && !s.args.includes("--interactive")));
});

test("a valid stored login does not read any system credential", async t => {
  const {call, spawns} = await authFixture(t, {token:jwt(4102444800), errcode:0});
  assert.equal(await call(), 0);
  assert.equal(spawns.length, 0);
});

test("a failed renewal invokes the official login only once per command", async t => {
  const {call, spawns} = await authFixture(t, {token:jwt(1), savedPassword:"synthetic-password"});
  assert.equal(await call(), 1);
  assert.equal(spawns.filter(s => /HikLink-cli-darwin-/.test(s.file)).length, 1);
});

test("a missing macOS helper fails without falling back to interactive readers", async t => {
  const {call, spawns} = await authFixture(t, {token:jwt(1), helperMissing:true});
  assert.equal(await call(), 1);
  assert.equal(spawns.length, 0);
});

for (const [stored, expected] of [
  ["123456", "123456"], [" p@ss中文 ", " p@ss中文 "],
  [JSON.stringify({password:"synthetic-password"}), "synthetic-password"],
  [JSON.stringify("synthetic-password"), "synthetic-password"],
  [JSON.stringify({token:"synthetic-token"}), null], ["unsafe\ninput", null],
]) {
  test(`macOS saved password preserves its format (${JSON.stringify(expected)})`, async t => {
    await authFixture(t, {savedPassword:stored});
    assert.equal(await readSystemCredentialPassword("test-user"), expected);
  });
}

test("macOS password lookup never falls back to another OA identity", async t => {
  const {spawns} = await authFixture(t, {savedPassword:"synthetic-password"});
  assert.equal(await readSystemCredentialPassword("unknown-user"), null);
  assert.equal(spawns.length, 0);
});

for (const [name, token] of [["local expiry", jwt(1)], ["server invalidation before expiry", jwt(4102444800)]]) {
  test(`macOS uses the existing OA Keychain password after ${name}`, async t => {
    const renewedToken = jwt(4102444900);
    const {spawns, inputs, call, config, requests} = await authFixture(t,
      {token, systemToken:token, savedPassword:"synthetic-saved-password", renewedToken});
    assert.equal(await call(), 0, "expired login must recover using the saved OA password");
    assert.equal((await config()).accessToken, renewedToken);
    assert.equal(requests.at(-1).options.headers.Authorization, renewedToken);
    assert.equal(spawns.filter(s => /HikLink-cli-darwin-/.test(s.file)).length, 1);
    assert.ok(spawns.some(s => s.args[0] === "pwd-Global-test-user5098"));
    assert.deepEqual(inputs, ["synthetic-saved-password\n"]);
    assert.ok(spawns.every(s => s.file !== "/usr/bin/security"), "background recovery must not open Keychain UI");
    assert.ok(spawns.every(s => !s.args.join(" ").includes("synthetic-saved-password")));
    assert.ok(spawns.every(s => s.options.env?.HIKLINK_PASSWORD === undefined));
  });
}

for (const [name, options] of [
  ["locally expired JWT", { token: jwt(1) }],
  ["HTTP 401 on an opaque token", { token: "synthetic-opaque", status: 401, errcode: 401 }],
  ["server rejection before local JWT expiry", { token: jwt(4102444800) }],
  ["denied Keychain access", { token: jwt(1), denied: true }],
]) {
  test(`macOS automatic recovery never prompts for Keychain access after ${name}`, async t => {
    const { spawns, call } = await authFixture(t, options);
    for (let attempt = 0; attempt < 3; attempt++) assert.equal(await call(), 1);
    assert.ok(spawns.length > 0);
    assert.ok(spawns.every(s => s.file.endsWith("/hiklink-keychain") && !s.args.includes("--interactive")), "background probes must only use the reader with system UI disabled");
  });
}

test("macOS missing credentials fail without opening Keychain", async t => {
  const { spawns, call } = await authFixture(t);
  await assert.rejects(call(), /未登录|登录态已失效/);
  assert.ok(spawns.every(s => s.file.endsWith("/hiklink-keychain") && !s.args.includes("--interactive")));
});

test("explicit macOS login can read the matching Keychain token and resume API calls", async t => {
  const token = jwt(4102444800);
  const { spawns, requests, call, config } = await authFixture(t, { systemToken: token, errcode: 0 });
  assert.equal(await main(["login", "--username=test-user"]), 0);
  assert.equal(spawns.length, 3);
  assert.match(spawns[0].file, /HikLink-cli-darwin-/);
  assert.deepEqual(spawns[0].args, ["login", "-u", "test-user"]);
  assert.equal(spawns[0].options.env.HIKLINK_PASSWORD, undefined);
  assert.ok(spawns[1].file.endsWith("/hiklink-keychain"));
  assert.deepEqual(spawns[1].args, ["--interactive", "Global-test-user5098"]);
  assert.deepEqual(spawns[2].args,["--write-password","pwd-Global-test-user5098"]);
  assert.equal(spawns.filter(s => s.args.includes("--interactive")).length, 1, "explicit login only needs token consent; it must not reread the submitted OA password");
  assert.equal((await config()).accessToken, token);
  assert.equal(await call(), 0);
  assert.equal(requests[0].options.headers.Authorization, token);
  assert.equal(spawns.length, 3, "valid stored credentials must not read Keychain again");
});

test("denying explicit macOS login does not allow background Keychain prompts later", async t => {
  const { spawns, call, config } = await authFixture(t, { denied: true, token: jwt(1) });
  await assert.rejects(main(["login", "--username=test-user"]), /钥匙串/);
  assert.equal((await config()).accessToken, jwt(1));
  const loginSpawns = spawns.length;
  for (let attempt = 0; attempt < 3; attempt++) assert.equal(await call(), 1);
  assert.ok(spawns.slice(loginSpawns).every(s => s.file.endsWith("/hiklink-keychain") && !s.args.includes("--interactive")));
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
