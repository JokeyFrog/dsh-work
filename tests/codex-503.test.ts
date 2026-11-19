import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createServer, type RequestListener } from "node:http";
import { Readable } from "node:stream";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
