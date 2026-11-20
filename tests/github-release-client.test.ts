import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import https from "node:https";
import { githubAssetUrl, githubBytes, githubReleaseListUrl, githubReleaseToken } from "../src/github-release-client.js";

const token = "FIXTURE_ONLY_TOKEN";
const cdn = "https://release-assets.githubusercontent.com/signed/opaque?exp=1";

async function transport(t: test.TestContext, location: string, secondRedirect = false) {
  const calls: { source: string; headers: https.RequestOptions["headers"]; tls: boolean | undefined }[] = [];
  const server = http.createServer((req, res) => {
    if (req.url!.startsWith("/api/")) res.writeHead(302, { location }).end();
    else if (secondRedirect) res.writeHead(302, { location: cdn }).end();
    else res.end("fake asset");
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as { port: number };
  t.mock.method(https, "request", (source: URL, options: https.RequestOptions, receive: (res: http.IncomingMessage) => void) => {
    calls.push({source: String(source), headers: options.headers, tls: options.rejectUnauthorized});
    const route = source.hostname === "api.github.com" ? "/api/" : "/cdn/";
    return http.request(`http://127.0.0.1:${address.port}${route}`, { headers: options.headers, signal: options.signal }, receive);
  });
  t.after(async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); });
  return calls;
}

test("GitHub sends the token to its API, then follows only the credential-free signed asset redirect", async t => {
  const calls = await transport(t, cdn);
  const counts: number[] = [];
  const asset = githubAssetUrl(5);
  assert.equal((await githubBytes(asset, 16, undefined, bytes => counts.push(bytes), token)).toString(), "fake asset");
  assert.deepEqual(calls.map(call => call.source), [asset, cdn]);
  assert.deepEqual(calls.map(call => call.tls), [true, true]);
  assert.equal((calls[0].headers as Record<string, string>).authorization, `Bearer ${token}`);
  assert.equal((calls[0].headers as Record<string, string>).accept, "application/octet-stream");
  assert.equal(calls[1].headers, undefined);
  assert.equal(counts.at(-1), 10);
});

test("GitHub metadata never redirects, even to an official asset host", async t => {
  const calls = await transport(t, cdn);
  await assert.rejects(githubBytes(githubReleaseListUrl(1), 1024, undefined, undefined, token), /HTTP 302/);
  assert.equal(calls.length, 1);
});

test("GitHub asset transport rejects redirects to other domains", async t => {
  const calls = await transport(t, "https://release-assets.githubusercontent.com.evil.test/wrong");
  await assert.rejects(githubBytes(githubAssetUrl(4), 1024, undefined, undefined, token), /不受信任/);
  assert.equal(calls.length, 1);
});

test("GitHub asset transport does not follow a second redirect", async t => {
  const calls = await transport(t, cdn, true);
  await assert.rejects(githubBytes(githubAssetUrl(4), 1024, undefined, undefined, token), /HTTP 302/);
  assert.equal(calls.length, 2);
});

test("GitHub asset transport enforces download size at the CDN", async t => {
  const calls = await transport(t, cdn);
  await assert.rejects(githubBytes(githubAssetUrl(4), 1, undefined, undefined, token), { code: "UPDATE_SIZE" });
  assert.equal(calls.length, 2);
});

test("GitHub honors GH_TOKEN then GITHUB_TOKEN and rejects header injection", async t => {
  for (const name of ["GH_TOKEN", "GITHUB_TOKEN"]) {
    const previous = process.env[name];
    t.after(() => { if (previous === undefined) delete process.env[name]; else process.env[name] = previous; });
  }
  process.env.GH_TOKEN = "preferred-fixture";
  process.env.GITHUB_TOKEN = "fallback-fixture";
  assert.equal(await githubReleaseToken(), "preferred-fixture");
  delete process.env.GH_TOKEN;
  assert.equal(await githubReleaseToken(), "fallback-fixture");
  process.env.GH_TOKEN = "bad\r\nInjected: header";
  await assert.rejects(githubReleaseToken(), { code: "GITHUB_AUTH" });
});
