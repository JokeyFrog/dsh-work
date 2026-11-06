import test from "node:test";
import assert from "node:assert/strict";
import { ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, mkdir, writeFile, rm, readFile, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createServer } from "node:http";
import { connect, type Socket } from "node:net";
import { existsSync } from "node:fs";
import { WebSocket } from "ws";
import { WonderCastDriver } from "../src/wondercast.js";
import { CAST_PACKAGE, CastError, castInstallDir, castSupported, extractCastZip, verifyCastZipChecksum, gitlabCredential } from "../src/cast-package.js";
import { createHandler } from "../src/http.js";
import { Workbench } from "../src/workbench.js";
import { Cloud } from "../src/cloud.js";
import { Store } from "../src/store.js";

const user = { userName: "fixture", shortName: "fixture" };
async function root(t: test.TestContext) {
  await mkdir(resolve(".runtime/cast-tests"), { recursive: true });
  const dir = await mkdtemp(resolve(".runtime/cast-tests/run-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}
function pe() {
  const bytes = Buffer.alloc(256);
  bytes.write("MZ"); bytes.writeUInt32LE(128, 0x3c); bytes.writeUInt32LE(0x4550, 128); bytes.writeUInt16LE(0x14c, 132);
  return bytes;
}
const required = ["Qt5Core.dll", "Qt5Gui.dll", "Qt5Widgets.dll", "platforms/qwindows.dll"];
async function installed(dir: string) {
  const target = castInstallDir(dir);
  await mkdir(join(target, "platforms"), { recursive: true });
  await writeFile(join(target, "HikWonderCast.exe"), pe());
  for (const name of required) await writeFile(join(target, name), "fixture");
  await writeFile(join(target, "installed.json"), JSON.stringify({ version: CAST_PACKAGE.version, sha256: CAST_PACKAGE.sha256 }));
}
function helper(messages: string[], opens: { value: number; received?: () => void }) {
  return (_file: string, args: string[]) => {
    const child = new ChildProcess();
    let socket: WebSocket | undefined;
    child.kill = () => { socket?.terminate(); return true; };
    queueMicrotask(() => {
      socket = new WebSocket(`ws://127.0.0.1:${args[0].split("_").at(-1)}/hiklinkWonderCastrelease`);
      socket.on("error", () => {});
      socket.on("message", data => {
        const message = JSON.parse(data.toString()); messages.push(message.msgName);
        if (message.msgName === "startHikWonderCast") { opens.value++; opens.received?.(); }
      });
    });
    return child;
  };
}
// Minimal uncompressed ZIP fixture generator, not used for production extraction.
function zip(entries: { name: string; data?: Buffer; mode?: number }[]) {
  let offset = 0;
  const local: Buffer[] = [], central: Buffer[] = [];
  for (const entry of entries) {
    const name = Buffer.from(entry.name), data = entry.data ?? Buffer.alloc(0);
    let crc = 0xffffffff;
    for (const byte of data) { crc ^= byte; for (let b = 0; b < 8; b++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0); }
    crc = (crc ^ 0xffffffff) >>> 0;
    const header = Buffer.alloc(30); header.writeUInt32LE(0x04034b50); header.writeUInt16LE(20, 4);
    header.writeUInt32LE(crc, 14); header.writeUInt32LE(data.length, 18); header.writeUInt32LE(data.length, 22); header.writeUInt16LE(name.length, 26);
    const directory = Buffer.alloc(46); directory.writeUInt32LE(0x02014b50); directory.writeUInt16LE(0x0314, 4); directory.writeUInt16LE(20, 6);
    directory.writeUInt32LE(crc, 16); directory.writeUInt32LE(data.length, 20); directory.writeUInt32LE(data.length, 24); directory.writeUInt16LE(name.length, 28);
    directory.writeUInt32LE(((entry.mode ?? 0o100600) << 16) >>> 0, 38); directory.writeUInt32LE(offset, 42);
    local.push(header, name, data); central.push(directory, name); offset += header.length + name.length + data.length;
  }
  const index = Buffer.concat(central), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(index.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, index, end]);
}
const fixtureEntries = () => [
  { name: "./", mode: 0o40700 },
  { name: "./win32/HikWonderCast/HikWonderCast.exe", data: pe() },
  ...required.map(name => ({ name: "./win32/HikWonderCast/" + name, data: Buffer.from("fixture") })),
  { name: "./darwin/HikWonderCast.app/README.txt", data: Buffer.from("placeholder") },
];

test("casting missing install is deterministic and does not depend on local vendor files", async t => {
  const dir = await root(t), cast = new WonderCastDriver(dir, { platform: "win32", arch: "x64" });
  t.after(() => cast.stop());
  assert.equal(cast.status().installed, false);
  await assert.rejects(cast.openProjection(user), { code: "MISSING_PACKAGE" });
  assert.deepEqual(await readdir(dir), []);
});

test("only verified Windows x86 on Windows x86/x64 is offered; Mac placeholder is never runnable", async t => {
  const dir = await root(t);
  for (const [platform, arch] of [["darwin", "arm64"], ["darwin", "x64"], ["linux", "x64"], ["win32", "arm64"]]) {
    const cast = new WonderCastDriver(dir, { platform, arch });
    assert.equal(cast.status().supported, false); assert.equal(cast.status().downloadAvailable, false);
    await assert.rejects(cast.downloadAndInstallOnline(), { code: "UNSUPPORTED_PLATFORM" });
    cast.stop();
  }
  assert.ok(castSupported("win32", "ia32")); assert.ok(castSupported("win32", "x64"));
});

test("download and open is single-flight, handshakes, starts once, and reuses the installed component", async t => {
  let received!: () => void;
  const delivered = new Promise<void>(resolve => { received = resolve; });
  const dir = await root(t), messages: string[] = [], opens = { value: 0, received };
  let installs = 0, release!: () => void;
  const barrier = new Promise<void>(resolve => { release = resolve; });
  const cast = new WonderCastDriver(dir, { platform: "win32", arch: "x64",
    install: async () => { installs++; await barrier; await installed(dir); }, launch: helper(messages, opens) });
  t.after(() => cast.stop());
  const a = cast.downloadAndOpen(user), b = cast.downloadAndOpen(user); release();
  assert.deepEqual(await Promise.all([a, b]), [{ ok: true }, { ok: true }]);
  await delivered;
  assert.equal(installs, 1); assert.equal(messages[0], "getUserInfo"); assert.equal(opens.value, 1);
  assert.equal(cast.status().installed, true); assert.equal(cast.isConnected, true);
  await cast.downloadAndInstallOnline(); assert.equal(installs, 1);
  cast.stop(); cast.stop(); assert.equal(cast.isConnected, false);
});

test("installation errors do not mark installed, are retryable, and stop cancels the installer", async t => {
  const dir = await root(t); let attempts = 0;
  const cast = new WonderCastDriver(dir, { platform: "win32", arch: "x64", install: async (_root, signal) => {
    attempts++;
    if (attempts === 1) throw new CastError("CHECKSUM", "fixture checksum failure");
    await new Promise<void>((_resolve, reject) => signal!.addEventListener("abort", () => reject(new Error("aborted")), { once: true }));
  } });
  t.after(() => cast.stop());
  await assert.rejects(cast.downloadAndInstallOnline(), { code: "CHECKSUM" });
  assert.equal(cast.status().installed, false);
  const retry = cast.downloadAndInstallOnline(); cast.stop(); await assert.rejects(retry, /aborted/);
  assert.equal(attempts, 2);
});

test("early process exit, timeout and stop reject startup and release server resources", async t => {
  const dir = await root(t); await installed(dir);
  for (const mode of ["exit", "timeout", "stop"]) {
    const cast = new WonderCastDriver(dir, { platform: "win32", arch: "x64", startupTimeoutMs: 30,
      launch: () => { const child = new ChildProcess(); child.kill = () => true;
        if (mode === "exit") queueMicrotask(() => child.emit("exit", 1, null));
        if (mode === "stop") queueMicrotask(() => cast.stop());
        return child; } });
    await assert.rejects(cast.ensureStarted(user), { code: mode === "exit" ? "COMPONENT_EXITED" : mode === "stop" ? "STOPPED" : "START_TIMEOUT" });
    assert.equal(cast.isConnected, false); cast.stop();
  }
});

test("native loopback handshake rejects browser-origin websocket attempts", async t => {
  const dir = await root(t); await installed(dir);
  let rejected: Promise<unknown> | undefined;
  const messages: string[] = [], opens = { value: 0 };
  const cast = new WonderCastDriver(dir, { platform: "win32", arch: "x64", launch: (file, args, options) => {
    const malicious = new WebSocket(`ws://127.0.0.1:${args[0].split("_").at(-1)}/hiklinkWonderCastrelease`, { origin: "https://example.invalid" });
    malicious.on("error", () => {});
    rejected = new Promise(resolve => malicious.once("close", resolve));
    return helper(messages, opens)(file, args);
  } });
  t.after(() => cast.stop()); await cast.ensureStarted(user); await rejected;
  assert.equal(cast.isConnected, true);
});

test("startup timeout closes accepted sockets with incomplete HTTP headers", { timeout: 3000 }, async t => {
  const dir = await root(t); await installed(dir);
  let socket: Socket | undefined, closed: Promise<unknown> | undefined;
  const cast = new WonderCastDriver(dir, { platform: "win32", arch: "x64", startupTimeoutMs: 150,
    launch: (_file, args) => {
      socket = connect(Number(args[0].split("_").at(-1)), "127.0.0.1");
      socket.on("error", () => {});
      closed = new Promise(resolve => socket!.once("close", resolve));
      socket.once("connect", () => socket!.write("GET / HTTP/1.1\r\nHost: 127.0.0.1\r\n"));
      const child = new ChildProcess(); child.kill = () => true; return child;
    } });
  t.after(async () => { socket?.destroy(); await cast.stop(); });
  await assert.rejects(cast.ensureStarted(user), { code: "START_TIMEOUT" });
  await closed; assert.equal(socket?.destroyed, true);
});

test("credential lookup disables inherited askpass without reading real saved credentials", async t => {
  const dir = await root(t), marker = join(dir, "askpass-called"), askpass = join(dir, process.platform === "win32" ? "askpass.cmd" : "askpass.sh");
  await writeFile(askpass, process.platform === "win32" ? `@echo off\r\necho called>"${marker}"\r\necho synthetic\r\n` : `#!/bin/sh\necho called > '${marker}'\necho synthetic\n`, { mode: 0o700 });
  const values = { GIT_CONFIG_COUNT: "2", GIT_CONFIG_KEY_0: "credential.helper", GIT_CONFIG_VALUE_0: "", GIT_CONFIG_KEY_1: "core.askPass", GIT_CONFIG_VALUE_1: askpass, GIT_ASKPASS: askpass, SSH_ASKPASS: askpass };
  for (const [key, value] of Object.entries(values)) {
    const previous = process.env[key]; process.env[key] = value;
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
  }
  assert.deepEqual(await gitlabCredential(AbortSignal.timeout(3000)), {});
  assert.equal(existsSync(marker), false);
});

test("ZIP extraction accepts the real ./ layout, installs Windows only and checks PE/dependencies", async t => {
  const dir = await root(t), archive = join(dir, "fixture.zip"), target = join(dir, "payload");
  await writeFile(archive, zip(fixtureEntries())); await mkdir(target);
  await extractCastZip(archive, target);
  assert.deepEqual(await readFile(join(target, "HikWonderCast.exe")), pe());
  assert.equal((await readdir(target)).includes("darwin"), false);
  assert.equal(await verifyCastZipChecksum(archive), false);
});

for (const bad of ["../escape", "/absolute", "C:/host", "win32/HikWonderCast/../../escape", "win32/HikWonderCast/evil.exe:stream", "win32/HikWonderCast/NUL.txt", "win32/HikWonderCast/trailing. ", "win32\\HikWonderCast\\evil"]) {
  test(`ZIP rejects unsafe entry ${bad}`, async t => {
    const dir = await root(t), archive = join(dir, "bad.zip"), target = join(dir, "payload"); await mkdir(target);
    await writeFile(archive, zip([{ name: bad, data: Buffer.from("bad") }, ...fixtureEntries()]));
    await assert.rejects(extractCastZip(archive, target));
  });
}
test("ZIP rejects symlinks, case-colliding duplicates, missing DLLs and non-PE executable", async t => {
  const dir = await root(t);
  const cases = [
    [{ name: "./win32/HikWonderCast/link", mode: 0o120777, data: Buffer.from("../../escape") }, ...fixtureEntries()],
    [...fixtureEntries(), { name: "./win32/HikWonderCast/hikwondercast.exe", data: pe() }],
    fixtureEntries().filter(entry => !entry.name.includes("Qt5Core.dll")),
    fixtureEntries().map(entry => entry.name.endsWith(".exe") ? { ...entry, data: Buffer.from("README") } : entry),
  ];
  for (let i = 0; i < cases.length; i++) {
    const path = join(dir, `${i}.zip`), target = join(dir, `payload-${i}`); await mkdir(target); await writeFile(path, zip(cases[i]));
    await assert.rejects(extractCastZip(path, target));
  }
});

test("casting HTTP status/missing/install-and-start enforce same-origin, JSON shape and structured error", async t => {
  const dir = await root(t);
  const workbench = new Workbench(new Store(dir), { call: async () => ({}), login: async () => {}, logout: async () => {}, importToken: async () => {} },
    { available: false, projects: async () => [], models: async () => [], openWorkspace: async () => "", triage: async () => [], start: async () => "", observe: async () => ({ state: "done" }) }, new Cloud(dir), resolve("."));
  let calls = 0;
  workbench.s.account = { username: "fixture", network: "blue" };
  workbench.wondercast = new WonderCastDriver(dir, { platform: "win32", arch: "x64" });
  workbench.wondercast.downloadAndOpen = async () => { calls++; return { ok: true }; };
  const server = createServer(createHandler(workbench, resolve("."))); server.listen(0, "127.0.0.1"); await once(server, "listening");
  t.after(() => { workbench.wondercast.stop(); server.closeAllConnections(); server.close(); });
  const addr = server.address(); assert.ok(addr && typeof addr !== "string");
  const base = `http://127.0.0.1:${addr.port}/amr-test-work/api/`;
  const headers = { "x-hikwork-client": "1", "Content-Type": "application/json" };
  const status = await fetch(base + "cast/status", { headers }); assert.equal((await status.json()).installed, false);
  const missing = await fetch(base + "cast/start", { method: "POST", headers, body: "{}" });
  assert.equal(missing.status, 422); assert.deepEqual(await missing.json(), { code: "MISSING_PACKAGE", missingPackage: true, error: "未安装会议投屏组件，请点击“下载并投屏”。" });
  const forbidden = await fetch(base + "cast/download-online", { method: "POST", headers: { ...headers, Origin: "https://evil.invalid" }, body: "{}" }); assert.equal(forbidden.status, 403);
  const bad = await fetch(base + "cast/download-online", { method: "POST", headers, body: '{"url":"https://evil.invalid"}' }); assert.equal(bad.status, 400);
  const good = await fetch(base + "cast/download-online", { method: "POST", headers, body: "{}" }); assert.deepEqual(await good.json(), { ok: true }); assert.equal(calls, 1);
  const old = await fetch(base + "cast/import-package", { method: "POST", headers, body: '{"zipPath":"C:/some-file"}' }); assert.equal(old.status, 404);
});
