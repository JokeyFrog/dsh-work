import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { createHandler } from "../src/http.js";
import { Store } from "../src/store.js";
import { Workbench } from "../src/workbench.js";
import { Cloud } from "../src/cloud.js";
import { dshCredentialEntries, type DshCredentialProvider } from "../src/dsh-credential-store.js";
import { GameCenterTools } from "../src/game-center-tools.js";
import { GameStudioTools } from "../src/game-studio-tools.js";
import { clearWechatTokenCache } from "../src/wechat-minigame-sync.js";
import type { Host } from "../src/types.js";

function memoryCredentialProvider(): { provider: DshCredentialProvider; records: Map<string, any> } {
  const records = new Map<string, any>();
  return {
    records,
    provider: {
      readRecord: async key => records.get(key),
      modifyRecord: async (key, mutate) => {
        const next = await mutate(records.get(key));
        if (next === undefined) records.delete(key);
        else records.set(key, next);
        return next;
      },
      deleteRecord: async key => { records.delete(key); },
    },
  };
}

async function createTestWorkbench(t: test.TestContext, workspace: string) {
  const dataDir = await mkdtemp(join(tmpdir(), "gc-data-"));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const { provider, records } = memoryCredentialProvider();
  const host: Host = {
    available: true,
    projects: async () => [{ id: "ws-1", name: "星灯项目", path: workspace }],
    models: async () => [{ id: "m1", provider: "p1", name: "Model 1" }],
    openWorkspace: async () => "ws-1",
    triage: async () => [],
    start: async () => "s1",
    observe: async () => ({ state: "done" }),
  };
  const wb = new Workbench(
    new Store(dataDir),
    undefined,
    host,
    new Cloud(dataDir),
    resolve("."),
    dshCredentialEntries(provider),
  );
  await wb.init();
  t.after(() => wb.stop());
  await wb.createProject({
    id: "11111111-1111-4111-8111-111111111111",
    target: { kind: "local", workspaceId: "ws-1", name: "星灯项目", path: workspace },
    provider: "p1",
    model: "m1",
    chatIds: [],
  });
  return { wb, dataDir, records };
}

test("Game Center tracks complete 8-stage lifecycle from ideation through archived", async t => {
  const workspace = await mkdtemp(join(tmpdir(), "gc-ws-"));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const { wb } = await createTestWorkbench(t, workspace);

  const server = createServer(createHandler(wb, resolve("."), () => undefined));
  await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
  t.after(() => new Promise<void>(done => { server.closeAllConnections(); server.close(() => done()); }));
  const addr = server.address();
  assert.ok(addr && typeof addr !== "string");
  const base = `http://127.0.0.1:${addr.port}/amr-test-work/api`;
  const get = (route: string) => fetch(`${base}/${route}`, { headers: { "X-Hikwork-Client": "1" } });
  const post = (route: string, body: unknown) => fetch(`${base}/${route}`, {
    method: "POST",
    headers: { "X-Hikwork-Client": "1", "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  const projectId = "11111111-1111-4111-8111-111111111111";

  // 1. Register ideation game -> starts in ideation
  const ideaRes = await (await post("game-center/create", {
    mode: "register", title: "立项新游", compliance: { monetization: "ads" },
  })).json();
  assert.equal(ideaRes.game.stage, "ideation");
  assert.equal(ideaRes.game.stages.length, 8);

  // 2. Create Studio game -> auto-registers in design stage
  const created = await post("game-studio/create", {
    projectId, gamePath: "lantern", title: "提灯草甸", template: "collector", orientation: "portrait",
  });
  assert.equal(created.status, 200);

  let list = await (await get("game-center/games")).json();
  const lantern = list.games.find((g: any) => g.title === "提灯草甸");
  assert.ok(lantern);
  const gameId = lantern.id;
  assert.equal(lantern.stage, "design");
  assert.equal(lantern.stages.length, 8);
  assert.equal(lantern.timeline[0].kind, "created");

  // 3. Second build -> advances automatically to developing
  await writeFile(join(workspace, "lantern", "game.js"), "// v0.2\n" + await readFile(join(workspace, "lantern", "game.js"), "utf8"));
  await post("game-studio/build", { projectId, gamePath: "lantern", note: "核心玩法迭代" });
  list = await (await get("game-center/games")).json();
  assert.equal(list.games.find((g: any) => g.id === gameId).stage, "developing");

  // 4. Export WeChat package & record QA -> advances automatically to testing
  const wx = await post("game-studio/export-wechat", { projectId, gamePath: "lantern" });
  assert.equal(wx.status, 200);
  await post("game-center/update", {
    gameId,
    qa: { iosTested: true, androidTested: true, coldStartOk: true, capsuleSafeOk: true },
  });
  list = await (await get("game-center/games")).json();
  const tested = list.games.find((g: any) => g.id === gameId);
  assert.equal(tested.stage, "testing");
  assert.equal(tested.qa.iosTested, true);

  // 5. Record compliance & audit pending -> advances to review
  await post("game-center/update", {
    gameId,
    compliance: { icpNumber: "浙ICP备20260001号", privacyChecked: true, copyrightChecked: true, antiAddictionChecked: true, ageRating: "8+", monetization: "ads" },
    audit: { status: "pending", version: "1.0.0", auditId: "audit-101" },
  });
  list = await (await get("game-center/games")).json();
  const reviewed = list.games.find((g: any) => g.id === gameId);
  assert.equal(reviewed.stage, "review");
  assert.equal(reviewed.compliance.icpNumber, "浙ICP备20260001号");

  // 6. Record release live -> advances to released
  await post("game-center/update", {
    gameId,
    audit: { status: "approved", version: "1.0.0", auditId: "audit-101" },
    release: { status: "live", version: "1.0.0" },
  });
  list = await (await get("game-center/games")).json();
  assert.equal(list.games.find((g: any) => g.id === gameId).stage, "released");

  // 7. New build after release -> advances to iterating
  await writeFile(join(workspace, "lantern", "game.js"), "// v1.1.0\n" + await readFile(join(workspace, "lantern", "game.js"), "utf8"));
  await post("game-studio/build", { projectId, gamePath: "lantern", note: "v1.1.0 迭代" });
  wb.s.gameCenter!.games.find(g => g.id === gameId)!.wechat.release!.releasedAt = Date.now() - 60_000;
  await post("game-center/update", { gameId, stageMode: "auto" });
  list = await (await get("game-center/games")).json();
  assert.equal(list.games.find((g: any) => g.id === gameId).stage, "iterating");

  // 8. Archive / offline -> advances to archived
  await post("game-center/update", {
    gameId,
    release: { status: "offline", version: "1.0.0" },
    archived: true,
    archivedReason: "活动期结束下架归档",
    stageMode: "auto",
  });
  list = await (await get("game-center/games")).json();
  const archived = list.games.find((g: any) => g.id === gameId);
  assert.equal(archived.stage, "archived");
  assert.equal(archived.archivedReason, "活动期结束下架归档");
});

test("Game Center scans native WeChat mini-games and syncs version, audit, visit trend, D1/D7 retention, and QR code without leaking secrets", async t => {
  clearWechatTokenCache();
  const workspace = await mkdtemp(join(tmpdir(), "gc-wx-"));
  t.after(() => rm(workspace, { recursive: true, force: true }));

  await writeFile(join(workspace, "game.js"), "console.log('native');\n");
  await writeFile(join(workspace, "game.json"), JSON.stringify({ deviceOrientation: "portrait" }));
  await writeFile(join(workspace, "project.config.json"), JSON.stringify({
    compileType: "game",
    appid: "wx1234567890abcdef",
    projectname: "星港引航原生版",
  }));

  const samplePng = await readFile(resolve("studio-engine/template/collector/assets/hero.png"));
  let mode: "full" | "unauthorized" = "full";
  const wxServer = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    for await (const _ of req) {}
    if (url.pathname === "/wxa/get_qrcode") {
      if (mode === "unauthorized") {
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ errcode: 48001, errmsg: "api unauthorized" }));
      } else {
        res.setHeader("Content-Type", "image/png");
        res.end(samplePng);
      }
      return;
    }
    res.setHeader("Content-Type", "application/json");
    if (url.pathname === "/cgi-bin/stable_token") {
      res.end(JSON.stringify({ access_token: "wx-tok-123", expires_in: 7200 }));
      return;
    }
    if (url.pathname === "/wxa/getversioninfo") {
      if (mode === "unauthorized") {
        res.end(JSON.stringify({ errcode: 48001, errmsg: "api unauthorized" }));
      } else {
        res.end(JSON.stringify({
          errcode: 0,
          exp_info: { exp_time: 1795188000, exp_version: "1.2.0", exp_desc: "体验版优化" },
          release_info: { release_time: 1795100000, release_version: "1.1.0", release_desc: "正式上线" },
        }));
      }
      return;
    }
    if (url.pathname === "/wxa/get_latest_auditstatus") {
      if (mode === "unauthorized") {
        res.end(JSON.stringify({ errcode: 48001, errmsg: "api unauthorized" }));
      } else {
        res.end(JSON.stringify({ errcode: 0, auditid: 998877, status: 2 }));
      }
      return;
    }
    if (url.pathname === "/datacube/getweanalysisappiddailysummarytrend") {
      res.end(JSON.stringify({
        list: [{ ref_date: "20261123", visit_total: 1280, share_pv: 52, share_uv: 38 }],
      }));
      return;
    }
    if (url.pathname === "/datacube/getweanalysisappiddailyvisittrend") {
      res.end(JSON.stringify({
        list: [{ ref_date: "20261123", session_cnt: 610, visit_pv: 1420, visit_uv: 420, visit_uv_new: 95, stay_time_uv: 64.5, stay_time_session: 44.2 }],
      }));
      return;
    }
    if (url.pathname === "/datacube/getweanalysisappiddailyretaininfo") {
      res.end(JSON.stringify({
        ref_date: "20261122",
        visit_uv_new: [{ key: 0, value: 100 }, { key: 1, value: 42 }, { key: 7, value: 18 }],
      }));
      return;
    }
    res.statusCode = 404;
    res.end("{}");
  });
  await new Promise<void>(done => wxServer.listen(0, "127.0.0.1", done));
  t.after(() => new Promise<void>(done => { wxServer.closeAllConnections(); wxServer.close(() => done()); }));
  const wxAddr = wxServer.address();
  assert.ok(wxAddr && typeof wxAddr !== "string");

  const { wb, dataDir } = await createTestWorkbench(t, workspace);
  wb.gameCenter.wechatApiBase = `http://127.0.0.1:${wxAddr.port}`;

  const server = createServer(createHandler(wb, resolve("."), () => undefined));
  await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
  t.after(() => new Promise<void>(done => { server.closeAllConnections(); server.close(() => done()); }));
  const addr = server.address();
  assert.ok(addr && typeof addr !== "string");
  const base = `http://127.0.0.1:${addr.port}/amr-test-work/api`;
  const get = (route: string) => fetch(`${base}/${route}`, { headers: { "X-Hikwork-Client": "1" } });
  const post = (route: string, body: unknown) => fetch(`${base}/${route}`, {
    method: "POST",
    headers: { "X-Hikwork-Client": "1", "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  const initial = await (await get("game-center/games")).json();
  assert.equal(initial.games.length, 1);
  const game = initial.games[0];
  assert.equal(game.title, "星港引航原生版");
  assert.equal(game.template, "native");

  const cfgRes = await post("game-center/wechat-config", {
    gameId: game.id,
    appid: "wx1234567890abcdef",
    appSecret: "super-secret-wx-key",
    syncEnabled: true,
    syncIntervalMinutes: 5,
  });
  assert.equal(cfgRes.status, 200);
  const stateJson = await readFile(join(dataDir, "state.json"), "utf8");
  assert.doesNotMatch(stateJson, /super-secret-wx-key/);

  const syncRes = await (await post("game-center/sync", { gameId: game.id })).json();
  const synced = syncRes.games[0];
  assert.equal(synced.hasSecret, true);
  assert.equal(synced.wechat.lastSyncStatus, "ok");
  assert.equal(synced.wechat.experience.version, "1.2.0");
  assert.equal(synced.wechat.release.version, "1.1.0");
  assert.equal(synced.wechat.audit.status, "pending");
  assert.equal(synced.wechat.analytics.visitUv, 420);
  assert.equal(synced.wechat.analytics.sessionCnt, 610);
  assert.equal(synced.wechat.analytics.retainD1, 42);
  assert.equal(synced.wechat.analytics.retainD7, 18);
  assert.match(synced.qrCodePreview, /^data:image\/png;base64,/);
  assert.equal(synced.stage, "iterating");

  // QR code bytes stay out of state.json
  const stateAfterSync = await readFile(join(dataDir, "state.json"), "utf8");
  assert.doesNotMatch(stateAfterSync, /data:image\/png;base64/);

  mode = "unauthorized";
  clearWechatTokenCache();
  wb.s.gameCenter!.games[0]!.wechat.lastSyncAt = Date.now() - 10 * 60_000;
  const scheduled = await wb.gameCenter.syncAll({ scheduledOnly: true });
  assert.equal(scheduled.synced, 1);
  const afterPartial = (await (await get("game-center/games")).json()).games[0];
  assert.equal(afterPartial.wechat.lastSyncStatus, "partial");
  assert.equal(afterPartial.wechat.apiCapabilities.versionInfoStatus, "unauthorized");
  assert.equal(afterPartial.wechat.apiCapabilities.auditStatus, "unauthorized");
  assert.equal(afterPartial.wechat.apiCapabilities.analyticsStatus, "ok");
});

test("GameCenterTools and GameStudioTools enforce workspace scope and auto-register games", async t => {
  const workspace = await mkdtemp(join(tmpdir(), "gc-tools-"));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const { wb } = await createTestWorkbench(t, workspace);

  const registered = new Map<string, { def: any; when: (ctx: any) => boolean }>();
  const ctx = {
    tools: {
      register(def: any, opts: { when: (c: any) => boolean }) {
        registered.set(def.name, { def, when: opts.when });
        return () => registered.delete(def.name);
      },
    },
    workingDirectory: { ensure: async () => workspace },
  };

  const studioTools = new GameStudioTools({
    packageRoot: resolve("."),
    ctx,
    isAllowedAgent: id => id === "user-agent",
    onStudioEvent: ev => wb.gameCenter.recordStudioEvent(ev),
  });
  const centerTools = new GameCenterTools({
    ctx,
    gameCenter: wb.gameCenter,
    isAllowedAgent: id => id === "user-agent",
  });
  studioTools.registerAll();
  centerTools.registerAll();
  t.after(() => { studioTools.dispose(); centerTools.dispose(); });

  const execUser = { agent: { id: "user-agent" }, signal: new AbortController().signal };
  const execController = { agent: { id: "controller-agent" }, signal: new AbortController().signal };

  await assert.rejects(
    registered.get("game_center_list")!.def.execute({}, execController),
    /不允许/,
  );

  await registered.get("game_studio_create")!.def.execute({
    path: "star-harbor", title: "星港测试", template: "collector",
  }, execUser);

  const listed = JSON.parse(await registered.get("game_center_list")!.def.execute({}, execUser));
  assert.equal(listed.games.length, 1);
  assert.equal(listed.games[0].title, "星港测试");
  assert.equal(listed.games[0].stage, "design");

  const updated = JSON.parse(await registered.get("game_center_update")!.def.execute({
    gameId: listed.games[0].id,
    designBrief: "单手接星屑，30秒一局",
    qa: { iosTested: true, capsuleSafeOk: true },
    compliance: { icpNumber: "浙ICP备20260002号", privacyChecked: true },
    note: "完成立项与真机核对",
  }, execUser));
  assert.equal(updated.designBrief, "单手接星屑，30秒一局");
  assert.equal(updated.qa.iosTested, true);
  assert.equal(updated.compliance.icpNumber, "浙ICP备20260002号");
});
