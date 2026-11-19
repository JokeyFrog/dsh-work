import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createServer, type RequestListener } from "node:http";
import { Readable } from "node:stream";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { retryAt } from "../src/codex-503.js";
import { captureRequestBody, cleanDeadRequestBodies } from "../src/codex-request-body.js";
import { codexRelay } from "../src/codex-relay.js";
import { CodexRuntime } from "../src/codex-runtime.js";
import { findCodex } from "../src/host-platform.js";
import { installCodex, supportsCodexInstall } from "../src/codex-install.js";

async function localRelay(t: TestContext, serve: RequestListener, enabled: boolean) {
  const server = createServer(serve);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address === "object");
  const disabled = new AbortController(), reports: boolean[] = [];
  const relay = await codexRelay({ model: "fixture", baseURL: "http://127.0.0.1:" + address.port, headers: {} },
    t.signal, undefined, () => enabled ? { disabled: disabled.signal, intervalSeconds: () => 0,
      stop() {}, report(waiting) { reports.push(waiting); } } : undefined);
  t.after(async () => { relay.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); });
  const post = (body: RequestInit["body"]) => fetch(relay.url + "/responses", { method: "POST",
    headers: { Authorization: "Bearer " + relay.token }, body, duplex: "half", signal: t.signal } as RequestInit);
  return { reports, disabled, post };
}

test("503 retry is opt-in, persisted separately from shell configuration and validated", async t => {
  const root = await mkdtemp(join(tmpdir(), "amr-retry-config-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const first = new CodexRuntime(root);
  assert.deepEqual((await first.status()).retry, { enabled: false, intervalSeconds: 15 });
  await first.configureRetry({ enabled: true, intervalSeconds: 17 });
  const second = new CodexRuntime(root);
  assert.deepEqual((await second.status()).retry, { enabled: true, intervalSeconds: 17 });
  const { disabled } = second.retry;
  await assert.rejects(second.configureRetry({ enabled: false, intervalSeconds: 0 }));
  assert.equal(disabled.aborted, false);
  await second.configureRetry({ enabled: false, intervalSeconds: 17 });
  assert.equal(disabled.aborted, true);
});

test("relay forwards disabled 503 and other statuses without replay", async t => {
  for (const [enabled, status] of [[false,503], [true,401], [true,429], [true,502]] as const) {
    let calls = 0;
    const relay = await localRelay(t, (_req,res) => { calls++; res.writeHead(status, { "Retry-After": "2" }).end('{"error":{"message":"fixture"}}'); }, enabled);
    const response = await relay.post("input");
    assert.equal(response.status, status); assert.equal(response.headers.get("retry-after"), "2");
    await response.text(); assert.equal(calls, 1); assert.deepEqual(relay.reports, []);
  }
});

test("chunked model uploads survive a 503 byte-for-byte, honor Retry-After and stream the recovered response", async t => {
  const payload = Buffer.alloc(2_500_000, 65), attempts: number[] = [];
  let finish!: () => void;
  const relay = await localRelay(t, async (req,res) => {
    const parts: Buffer[] = [];
    for await (const chunk of req) parts.push(chunk);
    assert.ok(Buffer.concat(parts).equals(payload)); attempts.push(Date.now());
    if (attempts.length === 1) { res.writeHead(503, { "Retry-After": "1" }).end("busy"); return; }
    res.writeHead(200, { "Content-Type": "text/event-stream" }); res.write("started\n");
    finish = () => res.end("done\n");
  }, true);
  const response = await relay.post(Readable.toWeb(Readable.from([payload])) as ReadableStream<Uint8Array>);
  assert.equal(response.status, 200); assert.ok(attempts[1] - attempts[0] >= 990);
  relay.disabled.abort(); finish();
  assert.equal(await response.text(), "started\ndone\n");
  assert.deepEqual(relay.reports, [true,false]); assert.equal(attempts.length, 2);
});

test("a broken 200 stream after output is never replayed by the relay", async t => {
  let calls = 0;
  const relay = await localRelay(t, (_req, res) => {
    calls++; res.writeHead(200, { "Content-Type": "text/event-stream" }); res.write("partial\n");
    setTimeout(() => res.destroy(), 70);
  }, true);
  const response = await relay.post("input");
  await assert.rejects(response.text());
  assert.equal(calls, 1); assert.deepEqual(relay.reports, []);
});

test("automatic installation uses supported host OS and CPU pairs", () => {
  for (const os of ["darwin","win32"]) for (const arch of ["arm64","x64"]) assert.ok(supportsCodexInstall(os,arch));
  assert.equal(supportsCodexInstall("linux","x64"), false);
  assert.equal(supportsCodexInstall("win32","ia32"), false);
});

test("an invalid installation package is discarded and can be retried", async t => {
  const root = await mkdtemp(join(tmpdir(), "amr-cli-install-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const requests: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    requests.push(url);
    return new Response("damaged");
  });
  for (const os of ["darwin", "win32"]) {
    await assert.rejects(installCodex(root, os, "arm64"), /安装包校验失败/);
    assert.deepEqual(await readdir(root), []);
    assert.ok(requests.at(-1)?.endsWith(os + "-arm64.tgz"));
  }
});

test("a malformed retry preference leaves native runs available and can be repaired in settings", async t => {
  const root = await mkdtemp(join(tmpdir(), "amr-cli-config-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, "codex-retry.json"), "{");
  const runtime = new CodexRuntime(root, {platform:"darwin"});
  assert.ok((await runtime.status()).retryError);
  assert.equal(runtime.retry.enabled, false);
  await runtime.launch();
  assert.equal((await runtime.configureRetry({enabled:true,intervalSeconds:3})).retryError, undefined);
});

test("an unavailable explicit CLI can be repaired by installing the managed executable", async () => {
  const managed = "/profile/codex-cli/bin/codex", explicit = "/custom/codex";
  const lookup = { managedRoot: "/profile", platform: "darwin", env: { AMR_CODEX_BIN: explicit } };
  assert.equal(await findCodex({ ...lookup, exists: async file => file === managed }), managed);
  assert.equal(await findCodex({ ...lookup, exists: async () => true }), explicit);
});

test("backoff is bounded, jittered and respects both Retry-After forms", () => {
  const now = Date.UTC(2026, 0, 1);
  assert.equal(retryAt(null, 15, 1, now, 0), now + 15_000);
  assert.equal(retryAt(null, 15, 3, now, 0.5), now + 45_000);
  assert.equal(retryAt("invalid", 15, 30, now, 1), now + 300_000);
  assert.equal(retryAt("900", 15, 30, now, 1), now + 900_000);
  assert.equal(retryAt(new Date(now + 600_000).toUTCString(), 15, 1, now), now + 600_000);
  assert.equal(retryAt(null, 3600, 30, now, 0), now + 3_600_000);
});

test("small chunked uploads stay in memory and startup deletes only abandoned encrypted spills", async t => {
  const root = await mkdtemp(join(tmpdir(), "amr-model-body-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const small = await captureRequestBody(Readable.from(["small", " request"]), root, t.signal);
  assert.equal(Buffer.from(small.bytes!).toString(), "small request");
  assert.deepEqual(await readdir(root), []);
  await small.dispose();

  const marker = "synthetic private text ".repeat(108_000);
  const live = await captureRequestBody(Readable.from([marker]), root, t.signal);
  const directories = await readdir(root);
  assert.equal(directories.length, 1);
  assert.equal((await readFile(join(root, directories[0]!, "body"))).includes("synthetic private text"), false);
  const moduleURL = new URL("../src/codex-request-body.ts", import.meta.url).href;
  execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", `
    import { Readable } from "node:stream";
    import { captureRequestBody } from ${JSON.stringify(moduleURL)};
    await captureRequestBody(Readable.from([Buffer.alloc(3_000_000, 65)]), process.argv[1], new AbortController().signal);
    process.exit(0);
  `, root]);
  assert.equal((await readdir(root)).length, 2);
  await cleanDeadRequestBodies(root);
  assert.deepEqual(await readdir(root), directories);
  await live.dispose();
  assert.deepEqual(await readdir(root), []);
});

test("wait controls target a single live request and expire independently", () => {
  const runtime = new CodexRuntime(tmpdir());
  const ids = [randomUUID(), randomUUID()];
  const stopped: string[] = [];
  const done = ids.map(id => runtime.registerWait(id, () => stopped.push(id)));
  done[0]!();
  assert.equal(runtime.stopWait(ids[0]!).stopped, false);
  assert.equal(runtime.hasWait(ids[1]!), true);
  assert.equal(runtime.stopWait(ids[1]!).stopped, true);
  assert.deepEqual(stopped, [ids[1]]);
  done[1]!();
});

test("deduplication uses a distinct key per eligible request and none for an unlisted provider", async t => {
  const keys: (string | undefined)[] = [];
  const server = createServer((req, res) => {
    keys.push(req.headers["idempotency-key"] as string | undefined);
    req.resume(); res.writeHead(keys.length === 1 ? 503 : 200).end("ok");
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address === "object");
  const model = {provider: "opted", model: "fixture", baseURL: "http://127.0.0.1:" + address.port, headers: {}};
  const relay = await codexRelay(model, t.signal, undefined, (_thread, _turn, selected) => ({
    idempotent: selected.provider === "opted", disabled: t.signal, intervalSeconds: () => 0, stop() {}, report() {},
  }));
  t.after(async () => { relay.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); });
  const post = async () => {
    const response = await fetch(relay.url + "/responses", { method: "POST", headers: { Authorization: "Bearer " + relay.token }, body: "fixture" });
    assert.equal(await response.text(), "ok");
  };
  await post(); await post();
  relay.updateModel({ ...model, provider: "unlisted" }); await post();
  assert.ok(keys[0]); assert.equal(keys[0], keys[1]); assert.notEqual(keys[0], keys[2]); assert.ok(keys[2]); assert.equal(keys[3], undefined);
});
