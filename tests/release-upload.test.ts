import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import https from "node:https";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { publishReleaseFiles, releaseUploadUrl, uploadReleaseFile } from "../scripts/release-upload.js";
import { RELEASE_MANIFEST } from "../src/plugin-release.js";

const releaseId = 42;
const token = "FIXTURE_ONLY_TOKEN";
const manifest = {version: "0.3.3", file: "dsh-amr-test-work-0.3.3.zip"};
async function fixture(t: TestContext, bytes = 2_000_000, status = 201, disconnect = false) {
  const root = await mkdtemp(join(tmpdir(), "release upload "));
  const file = join(root, "包.zip"), payload = Buffer.alloc(bytes, 0x52), received: Buffer[] = [];
  await writeFile(file, payload);
  const started = performance.now();
  let finishedAt = 0, calls = 0;
  const uploaded = new Map<string, Buffer>();
  const server = http.createServer((req, res) => {
    assert.equal(req.method, "POST");
    assert.equal(req.headers.authorization, `Bearer ${token}`);
    assert.equal(req.headers["content-length"], String(bytes));
    const chunks: Buffer[] = [];
    req.on("data", chunk => { chunks.push(chunk); received.push(chunk); if (disconnect) req.destroy(); });
    req.on("end", () => {
      uploaded.set(new URL(req.url!, "http://localhost").searchParams.get("name")!, Buffer.concat(chunks));
      finishedAt = performance.now();
      res.writeHead(status).end("FIXTURE_ONLY_TOKEN must not appear in failures");
    });
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as {port: number};
  t.mock.method(https, "request", (url: string, options: https.RequestOptions) => {
    assert.ok(url.startsWith(`https://uploads.github.com/repos/JokeyFrog/dsh-work/releases/${releaseId}/assets?name=`));
    assert.equal(options.rejectUnauthorized, true);
    calls++;
    // Replace just the network destination; retain the real request/body pipeline.
    const target = new URL(url);
    return http.request(`http://127.0.0.1:${address.port}${target.pathname}${target.search}`, { method: options.method, headers: options.headers, signal: options.signal });
  });
  t.after(async () => {
    server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(root, {recursive:true,force:true,maxRetries:20,retryDelay:50});
  });
  return { root, file, payload, received, started, uploaded, finishedAt: () => finishedAt, calls: () => calls };
}

for (const name of [manifest.file, RELEASE_MANIFEST]) {
  test(`publishing ${name} caps the real streamed body at 8000 kbit/s`, async t => {
    const f = await fixture(t);
    await uploadReleaseFile(f.file, releaseUploadUrl(releaseId, name), token);
    assert.equal(f.calls(), 1);
    assert.deepEqual(Buffer.concat(f.received), f.payload);
    assert.ok(f.finishedAt() - f.started >= 1950, "2,000,000 bytes must take at least two seconds at 8000 kbit/s (50ms tolerance)");
  });
}

for (const status of [200, 302, 403, 500]) {
  test(`HTTP ${status} cannot become upload success or leak response data`, async t => {
    const f = await fixture(t, 1000, status);
    await assert.rejects(uploadReleaseFile(f.file, releaseUploadUrl(releaseId, RELEASE_MANIFEST), token), error => {
      assert.match((error as Error).message, new RegExp("HTTP " + status));
      assert.ok(!(error as Error).message.includes(token)); return true;
    });
    assert.equal(f.calls(), 1, "redirects and failures must not send a second request");
  });
}

test("upload destination and credentials are validated before transport", async t => {
  const f = await fixture(t, 1000);
  const valid = releaseUploadUrl(releaseId, RELEASE_MANIFEST);
  for (const url of [valid.replace("https:","http:"), valid.replace("JokeyFrog", "other"), valid + "&next=outside", valid.replace("uploads.github.com", "other.invalid")])
    await assert.rejects(uploadReleaseFile(f.file, url, token));
  for (const invalid of ["", "fixture\r\nInjected: header"])
    await assert.rejects(uploadReleaseFile(f.file, valid, invalid));
  assert.equal(f.calls(), 0);
});

test("a lost upload connection cancels the paced file stream", {timeout: 5000}, async t => {
  const f = await fixture(t, 2_000_000, 201, true);
  await assert.rejects(uploadReleaseFile(f.file, releaseUploadUrl(releaseId, RELEASE_MANIFEST), token), /限速发布上传未完成/);
  assert.ok(Buffer.concat(f.received).length < f.payload.length);
  assert.equal(f.calls(), 1);
});

test("the publish transaction uploads both draft assets, verifies read-back and skips identical retries", async t => {
  const f = await fixture(t, 1000);
  const draft = { id: releaseId, draft: true };
  for (const name of [manifest.file, RELEASE_MANIFEST]) await writeFile(join(f.root, name), f.payload);
  const read = async (name: string) => f.uploaded.get(name);
  await publishReleaseFiles(f.root, manifest, draft, read, token);
  assert.equal(f.calls(), 2);
  assert.deepEqual([...f.uploaded.keys()], [manifest.file, RELEASE_MANIFEST]);
  await publishReleaseFiles(f.root, manifest, draft, read, token);
  assert.equal(f.calls(), 2);
  f.uploaded.set(manifest.file, Buffer.from("different published version"));
  await assert.rejects(publishReleaseFiles(f.root, manifest, draft, read, token), /不同内容/);
  assert.equal(f.calls(), 2);
});

test("a changed remote read-back stops publication after the first draft asset", async t => {
  const f = await fixture(t, 1000);
  await writeFile(join(f.root, manifest.file), f.payload);
  let reads = 0;
  await assert.rejects(publishReleaseFiles(f.root, manifest, {id: releaseId, draft: true}, async () => ++reads === 1 ? undefined : Buffer.from("tampered"), token), /回读校验失败/);
  assert.equal(f.calls(), 1);
});

test("an existing published release is never modified to fill a missing asset", async t => {
  const f = await fixture(t, 1000);
  await writeFile(join(f.root, manifest.file), f.payload);
  await assert.rejects(publishReleaseFiles(f.root, manifest, {id: releaseId, draft: false}, async () => undefined, token), /不修改已发布版本/);
  assert.equal(f.calls(), 0);
});
