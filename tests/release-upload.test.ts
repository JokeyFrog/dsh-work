import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import https from "node:https";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { publishReleaseFiles, uploadReleaseFile } from "../scripts/release-upload.js";
import { packageUrl, RELEASE_MANIFEST } from "../src/plugin-release.js";

async function fixture(t: TestContext, bytes = 2_000_000, status = 201, disconnect = false) {
  const root = await mkdtemp(join(tmpdir(), "release upload "));
  const file = join(root, "包.zip"), payload = Buffer.alloc(bytes, 0x52), received: Buffer[] = [];
  await writeFile(file, payload);
  const started = performance.now();
  let finishedAt = 0, calls = 0;
  const uploaded = new Map<string, Buffer>();
  const server = http.createServer((req, res) => {
    assert.equal(req.method, "PUT");
    assert.equal(req.headers["private-token"], "FIXTURE_ONLY_TOKEN");
    assert.equal(req.headers["content-length"], String(bytes));
    const chunks: Buffer[] = [];
    req.on("data", chunk => { chunks.push(chunk); received.push(chunk); if (disconnect) req.destroy(); });
    req.on("end", () => { uploaded.set(req.url!.split("/").at(-1)!, Buffer.concat(chunks)); finishedAt = performance.now(); res.writeHead(status).end("FIXTURE_ONLY_TOKEN must not appear in failures"); });
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as {port: number};
  t.mock.method(https, "request", (url: string, options: https.RequestOptions) => {
    assert.ok(url.startsWith("https://iris.hikvision.com.cn/api/v4/projects/9123/packages/generic/dsh-amr-test-work/"));
    calls++;
    // Only replace the network destination; retain the real production request/body pipeline.
    return http.request(`http://127.0.0.1:${address.port}${new URL(url).pathname}`, { method: options.method, headers: options.headers, signal: options.signal });
  });
  t.after(async () => {
    server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(root, {recursive:true,force:true,maxRetries:20,retryDelay:50});
  });
  return { root, file, payload, received, started, uploaded, finishedAt: () => finishedAt, calls: () => calls };
}

for (const name of ["dsh-amr-test-work-0.3.3.zip", RELEASE_MANIFEST]) {
  test(`publishing ${name} caps the real streamed body at 8000 kbit/s`, async t => {
    const f = await fixture(t);
    await uploadReleaseFile(f.file, packageUrl("0.3.3", name), {"PRIVATE-TOKEN":"FIXTURE_ONLY_TOKEN"});
    assert.equal(f.calls(), 1);
    assert.deepEqual(Buffer.concat(f.received), f.payload);
    assert.ok(f.finishedAt() - f.started >= 1950, "2,000,000 bytes must take at least two seconds at 8000 kbit/s (50ms tolerance)");
  });
}

for (const status of [302, 403, 500]) {
  test(`HTTP ${status} cannot become upload success or leak response data`, async t => {
    const f = await fixture(t, 1000, status);
    await assert.rejects(uploadReleaseFile(f.file, packageUrl("0.3.3", RELEASE_MANIFEST), {"PRIVATE-TOKEN":"FIXTURE_ONLY_TOKEN"}), error => {
      assert.match((error as Error).message, new RegExp("HTTP " + status));
      assert.ok(!(error as Error).message.includes("FIXTURE_ONLY_TOKEN")); return true;
    });
    assert.equal(f.calls(), 1, "redirects and failures must not send a second request");
  });
}

test("upload destination and credentials are validated before transport", async t => {
  const f = await fixture(t, 1000);
  const valid = packageUrl("0.3.3", RELEASE_MANIFEST);
  for (const url of [valid.replace("https:","http:"), valid.replace("9123","9124"), valid + "?next=outside", valid.replace("iris.hikvision.com.cn","other.invalid")])
    await assert.rejects(uploadReleaseFile(f.file, url, {"PRIVATE-TOKEN":"FIXTURE_ONLY_TOKEN"}));
  for (const token of ["", "fixture\r\nInjected: header"])
    await assert.rejects(uploadReleaseFile(f.file, valid, {"PRIVATE-TOKEN":token}));
  assert.equal(f.calls(), 0);
});

test("a lost upload connection cancels the paced file stream", {timeout:5000}, async t => {
  const f = await fixture(t, 2_000_000, 201, true);
  await assert.rejects(uploadReleaseFile(f.file, packageUrl("0.3.3", RELEASE_MANIFEST), {"PRIVATE-TOKEN":"FIXTURE_ONLY_TOKEN"}), /限速发布上传未完成/);
  assert.ok(Buffer.concat(f.received).length < f.payload.length);
  assert.equal(f.calls(), 1);
});

test("the publish transaction uploads both artifacts, verifies read-back and skips identical retries", async t => {
  const f = await fixture(t, 1000);
  const manifest = {version:"0.3.3",file:"dsh-amr-test-work-0.3.3.zip"};
  for (const name of [manifest.file, RELEASE_MANIFEST]) await writeFile(join(f.root, name), f.payload);
  let credentialCalls = 0;
  const credentials = async () => { credentialCalls++; return {"PRIVATE-TOKEN":"FIXTURE_ONLY_TOKEN"}; };
  const read = async (name: string) => f.uploaded.get(name);
  await publishReleaseFiles(f.root, manifest, read, credentials);
  assert.equal(f.calls(), 2); assert.equal(credentialCalls, 2);
  assert.deepEqual([...f.uploaded.keys()], [manifest.file, RELEASE_MANIFEST]);
  await publishReleaseFiles(f.root, manifest, read, credentials);
  assert.equal(f.calls(), 2); assert.equal(credentialCalls, 2);
  f.uploaded.set(manifest.file, Buffer.from("different published version"));
  await assert.rejects(publishReleaseFiles(f.root, manifest, read, credentials), /不同内容/);
  assert.equal(f.calls(), 2);
});

test("a changed remote read-back stops publication after the first artifact", async t => {
  const f = await fixture(t, 1000), manifest = {version:"0.3.3",file:"dsh-amr-test-work-0.3.3.zip"};
  await writeFile(join(f.root, manifest.file), f.payload);
  let reads = 0;
  await assert.rejects(publishReleaseFiles(f.root, manifest, async () => ++reads === 1 ? undefined : Buffer.from("tampered"),
    async () => ({"PRIVATE-TOKEN":"FIXTURE_ONLY_TOKEN"})), /回读校验失败/);
  assert.equal(f.calls(), 1);
});
