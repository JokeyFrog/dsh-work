import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { Hiklink } from "../src/hiklink.js";
import { OaAuth, oaCredentialAccount } from "../src/oa-auth.js";

async function fixture(t: test.TestContext, options: { rejected?: boolean; networkFailure?: boolean; invalidToken?: boolean } = {}) {
  await mkdir(resolve(".runtime"), { recursive: true });
  const root = await mkdtemp(resolve(".runtime/dsh-oa-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const secrets = new Map<string, string>();
  const storeCalls: string[] = [];
  const entry = (service: string, account: string) => {
    assert.equal(service, "dsh-amr-test-work.oa.v1");
    return {
      getPassword: async () => { storeCalls.push("get"); return secrets.get(account) ?? null; },
      setPassword: async (password: string) => { storeCalls.push("set"); secrets.set(account, password); },
      deletePassword: async () => { storeCalls.push("delete"); return secrets.delete(account); },
    };
  };
  const logins: { url: string; options: RequestInit }[] = [];
  const fetcher: typeof fetch = async (url, init) => {
    logins.push({ url: String(url), options: init! });
    if (options.networkFailure) throw Error("synthetic transport failure");
    return Response.json(options.rejected ? { errcode: 40001 } : {
      errcode: 0, data: { token: "new-token", info: { uid: "synthetic-user" } },
    });
  };
  const requests: string[] = [];
  const server = createServer((req, res) => {
    requests.push(String(req.headers.authorization));
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(req.headers.authorization === "new-token" && !options.invalidToken
      ? { errcode: 0, data: [] } : { errcode: 40030, errmsg: "invalid_token" }));
  });
  await new Promise<void>(r => server.listen(0, "127.0.0.1", r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  // The CLI's documented environment override is confined to this subprocess.
  const env = { HIKLINKCLI_BASE_URL: base };
  const oa = new OaAuth(root, fetcher, entry);
  const cli = new Hiklink(root, resolve("."), process.execPath, oa);
  await cli.writeConfig({ username: "synthetic-user", network: "blue", accessToken: "old-token" });
  // Token verification uses the same read-only CLI path; keep it on our server.
  const oldBase = process.env.HIKLINKCLI_BASE_URL;
  process.env.HIKLINKCLI_BASE_URL = base;
  t.after(() => { if (oldBase === undefined) delete process.env.HIKLINKCLI_BASE_URL; else process.env.HIKLINKCLI_BASE_URL = oldBase; });
  const config = async () => JSON.parse(await readFile(join(root, "config.json"), "utf8"));
  return { root, secrets, storeCalls, logins, requests, env, oa, cli, config };
}

test("OA login uses the official RSA form, verifies its token, and stores the password only in DSH's vault", async t => {
  const f = await fixture(t);
  await f.cli.login("synthetic-user", "synthetic-password", "blue");
  assert.equal(f.logins[0]!.url, "https://moa.hikvision.com/hiklinkcliapi/login/cli");
  const { options } = f.logins[0]!;
  assert.equal(options.redirect, "error");
  const form = new URLSearchParams(String(options.body));
  assert.deepEqual([...form.keys()], ["uid", "password", "pcCode", "deviceType", "needAutoLogin", "rsaVer"]);
  assert.equal(form.get("uid"), "synthetic-user");
  assert.equal(form.get("deviceType"), "pc");
  assert.equal(form.get("rsaVer"), "V2209");
  assert.equal(Buffer.from(form.get("password")!, "base64").length, 256);
  assert.doesNotMatch(String(options.body), /synthetic-password/);
  assert.deepEqual(f.requests, ["new-token"]);
  assert.deepEqual(f.storeCalls, ["set"]);
  assert.equal(await f.oa.password("synthetic-user", "blue"), "synthetic-password");
  assert.doesNotMatch(await readFile(join(f.root, "config.json"), "utf8"), /synthetic-password/);
});

test("concurrent definite authentication failures share one password login and resume the original commands", async t => {
  const f = await fixture(t);
  await f.oa.save("synthetic-user", "blue", "synthetic-password");
  const results = await Promise.all(Array.from({ length: 4 }, () => f.cli.call(["im", "chat-list"], f.env)));
  assert.equal(results.length, 4);
  assert.equal(f.logins.length, 1);
  assert.equal(f.storeCalls.filter(c => c === "get").length, 1);
  assert.equal((await f.config()).accessToken, "new-token");
  assert.equal(f.requests.filter(token => token === "new-token").length, 5, "one verification and four retries");
  // Reconstructing the host reads the same stable vault account after restart.
  const reloaded = new Hiklink(f.root, resolve("."), process.execPath, new OaAuth(f.root, async () => {
    throw Error("valid token must not log in again");
  }));
  await reloaded.call(["im", "chat-list"], f.env);
});

test("a rejected saved password blocks further automatic attempts until a manual login succeeds", async t => {
  const f = await fixture(t, { rejected: true });
  await f.oa.save("synthetic-user", "blue", "synthetic-password");
  await assert.rejects(f.cli.call(["im", "chat-list"], f.env));
  const config = await f.config();
  assert.equal(config.oaAutoLoginBlocked, true);
  await f.cli.writeConfig({ ...config, oaRetryAfter: 0 });
  await assert.rejects(f.cli.call(["im", "chat-list"], f.env));
  assert.equal(f.logins.length, 1);
  assert.equal((await f.config()).accessToken, "old-token");
});

test("network failures retain the token and defer a retry; an unverified fresh token is never committed", async t => {
  for (const options of [{ networkFailure: true }, { invalidToken: true }]) {
    const f = await fixture(t, options);
    await f.oa.save("synthetic-user", "blue", "synthetic-password");
    await assert.rejects(f.cli.call(["im", "chat-list"], f.env));
    assert.equal((await f.config()).accessToken, "old-token");
    assert.ok((await f.config()).oaRetryAfter > Date.now());
    assert.equal((await f.config()).oaAutoLoginBlocked, undefined);
    await assert.rejects(f.cli.call(["im", "chat-list"], f.env));
    assert.equal(f.logins.length, 1);
  }
});

test("MOA and caller-supplied tokens never use the HikLink password; logout removes only this identity's password", async t => {
  const f = await fixture(t);
  await f.oa.save("synthetic-user", "blue", "synthetic-password");
  await f.oa.save("other-user", "blue", "other-password");
  const scopes: Record<string, string>[] = [{ HIKLINK_AUTH_SCOPE: "moa" }, { HIKLINK_TOKEN: "explicit-token" }];
  for (const env of scopes)
    await assert.rejects(f.cli.call(["im", "chat-list"], { ...f.env, ...env }));
  assert.equal(f.logins.length, 0);
  await f.cli.logout();
  assert.equal(await f.oa.password("synthetic-user", "blue"), null);
  assert.equal(await f.oa.password("other-user", "blue"), "other-password");
  assert.deepEqual(await f.config(), {});
  assert.notEqual(oaCredentialAccount(f.root, "synthetic-user", "blue"), oaCredentialAccount(f.root, "synthetic-user", "red"));
  assert.notEqual(oaCredentialAccount(f.root, "synthetic-user", "blue"), oaCredentialAccount(f.root + "-profile", "synthetic-user", "blue"));
});

test("invalid login or business verification never replaces the old login or saves a password", async t => {
  const f = await fixture(t, { invalidToken: true });
  await assert.rejects(f.cli.login("synthetic-user", "synthetic-password", "blue"));
  assert.equal(f.storeCalls.length, 0);
  assert.equal((await f.config()).accessToken, "old-token");
  await assert.rejects(f.oa.token("synthetic-user", "x".repeat(300), "blue"));
  await assert.rejects(f.oa.token("synthetic-user", "password", "unknown"));
  assert.equal(f.logins.length, 1);
});

test("logout during renewal cannot restore the account or its saved password", async t => {
  const f = await fixture(t);
  await f.oa.save("synthetic-user", "blue", "synthetic-password");
  let entered!: () => void, release!: () => void;
  const started = new Promise<void>(r => { entered = r; });
  const gate = new Promise<void>(r => { release = r; });
  t.mock.method(f.oa, "token", async () => { entered(); await gate; return "new-token"; });
  const request = f.cli.call(["im", "chat-list"], f.env);
  const rejected = assert.rejects(request);
  await started;
  await f.cli.logout();
  release();
  await rejected;
  assert.deepEqual(await f.config(), {});
  assert.equal(await f.oa.password("synthetic-user", "blue"), null);
});
