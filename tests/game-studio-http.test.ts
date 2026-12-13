import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { zipSync, unzipSync } from 'fflate';
import { createHandler } from '../src/http.js';
import type { Workbench } from '../src/workbench.js';

test('Work admission precedes game routes; kits, embedded demos and project files have distinct boundaries', async t => {
  const base = await mkdtemp(join(tmpdir(), 'work-studio-http-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const root = join(base, 'dist');
  await mkdir(root);
  const source = resolve('templates/wechat-minigame');
  const workspace = join(base, 'workspace');
  await mkdir(workspace);

  let target: { kind: 'local'; path: string; workspaceId: string } = { kind: 'local', path: source, workspaceId: 'open' };
  let opened = true;
  const assistant = { name: 'fixture', provider: 'responses', model: 'image-model', path: workspace };
  const image = await readFile(resolve('studio-engine/template/collector/assets/hero.png'));
  const generated: unknown[] = [];
  const work = {
    host: {
      studioCodexAvailable: async (selected: unknown) => selected === assistant,
      generateStudioAsset: async (selected: unknown, input: unknown) => {
        generated.push({ selected, input });
        return { image, model: 'image-model', tokens: null, seconds: 1 };
      },
    },
    s: {
      account: { username: 'owner' },
      projects: [
        { id: 'game', assistant, get target() { return target; } },
        { id: 'control', controller: {}, target },
        { id: 'cloud', target: { kind: 'cloud' } },
      ],
    },
    validateTarget: async (value: unknown) => {
      assert.equal(value, target);
      if (!opened) throw Error('目标项目已关闭');
    },
    requireLogin: () => {},
  };
  const archive = zipSync({ 'README.md': Buffer.from('game') });
  for (const file of ['wechat-minigame.zip', 'studio-engine.zip', 'collector.zip', 'voxel.zip']) {
    await writeFile(join(root, file), archive);
  }
  await writeFile(join(root, 'collector.html'), '<canvas></canvas>');
  const server = createServer(createHandler(work as unknown as Workbench, base, req => req.headers.authorization === 'owner' ? undefined : 403));
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  t.after(() => new Promise<void>(done => { server.closeAllConnections(); server.close(() => done()); }));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const url = `http://127.0.0.1:${address.port}/amr-test-work/`;
  const hdr = { Authorization: 'owner', 'X-Hikwork-Client': '1' };

  assert.equal((await fetch(url + 'examples/collector.html')).status, 403);
  const trusted = await fetch(url + 'examples/collector.html', { headers: { Authorization: 'owner' } });
  assert.equal(trusted.status, 200);
  assert.match(trusted.headers.get('Content-Security-Policy')!, /sandbox allow-scripts;/);
  assert.equal((await trusted.text()), '<canvas></canvas>');
  assert.equal((await fetch(url + 'examples/private.html', { headers: hdr })).status, 404);
  assert.equal((await fetch(url + 'api/game-studio/starter.zip', { headers: { Authorization: 'owner' } })).status, 403);
  for (const kit of ['engine', 'starter', 'collector', 'voxel']) {
    const r = await fetch(url + `api/game-studio/${kit}.zip`, { headers: hdr });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'application/zip');
    assert.ok(unzipSync(new Uint8Array(await r.arrayBuffer()))['README.md']);
  }

  const post = (route: string, input: object) => fetch(url + 'api/game-studio/' + route, { headers: hdr, method: 'POST', body: JSON.stringify(input) });
  const report = await post('preflight', { projectId: 'game' });
  assert.equal(report.status, 200);
  assert.equal((await report.json()).verdict, 'warn');
  assert.equal((await post('preflight', { projectId: 'game', path: base })).ok, false);
  for (const id of ['control', 'cloud', 'unknown']) assert.equal((await post('preflight', { projectId: id })).ok, false);
  opened = false;
  assert.equal((await post('preflight', { projectId: 'game' })).ok, false);
  for (const route of ['upload', 'execute', '../../publish']) assert.equal((await post(route, { projectId: 'game' })).status, 404);

  // Studio full workspace routes under an open local project
  opened = true;
  target = { kind: 'local', path: workspace, workspaceId: 'open' };
  const created = await post('create', { projectId: 'game', gamePath: 'lantern', title: '提灯测试', template: 'collector', orientation: 'portrait' });
  assert.equal(created.status, 200);
  const createdJson = await created.json();
  assert.equal(createdJson.relativePath, 'lantern');

  const listed = await post('list', { projectId: 'game' });
  assert.equal(listed.status, 200);
  const listedJson = await listed.json();
  assert.equal(listedJson.games.length, 1);
  assert.equal(listedJson.games[0].title, '提灯测试');
  assert.equal(listedJson.env.codex, true);
  const asset = await post('generate-asset', { projectId: 'game', gamePath: 'lantern', slot: 'hero', prompt: '提灯精灵', count: 1, provider: 'codex' });
  assert.equal(asset.status, 200);
  assert.equal((await asset.json()).model, 'image-model');
  assert.equal(generated.length, 1);
  assert.equal((generated[0] as any).selected, assistant);

  // Design spec confirmation and shelf quality audit HTTP routes
  assert.equal((await post('save-design', { projectId: 'game', gamePath: 'lantern', confirmed: true, coreLoop: '短' })).ok, false);
  const savedDesign = await post('save-design', {
    projectId: 'game',
    gamePath: 'lantern',
    confirmed: true,
    confirmedBy: 'user',
    coreLoop: '单指牵引提灯收集星屑并在30秒内点亮灯塔连击',
    touchControls: '全屏任意位置单指按住平滑跟随，无多余悬浮按钮',
    artStyle: '夜空暖金柔光渐变与圆润角色剪影，颗粒光晕分明',
    juiceAndAudio: '拾取回弹粒子与WebAudio清脆音阶上行反馈',
    sessionAndGoal: '45秒单局体验，右上角预留微信胶囊安全区',
  });
  assert.equal(savedDesign.status, 200);
  const savedDesignJson = await savedDesign.json();
  assert.equal(savedDesignJson.design.confirmed, true);
  assert.equal(savedDesignJson.state.design.confirmed, true);

  const audited = await post('audit', { projectId: 'game', gamePath: 'lantern' });
  assert.equal(audited.status, 200);
  const auditedJson = await audited.json();
  assert.equal(auditedJson.quality.checks.find((c: any) => c.id === 'design')?.status, 'pass');

  const built = await post('build', { projectId: 'game', gamePath: 'lantern', note: '第二版' });
  assert.equal(built.status, 200);

  // Studio playable API and sandboxed frame route (avoids parent CSP blocking srcDoc inline scripts)
  const playableMeta = await post('playable', { projectId: 'game', gamePath: 'lantern', metaOnly: true });
  assert.equal(playableMeta.status, 200);
  const playableMetaJson = await playableMeta.json();
  assert.equal(playableMetaJson.html, undefined);
  assert.ok(playableMetaJson.bytes > 0);
  assert.equal(playableMetaJson.url, './studio-playable?projectId=game&gamePath=lantern');
  const playableFull = await post('playable', { projectId: 'game', gamePath: 'lantern' });
  assert.equal(playableFull.status, 200);
  const playableFullJson = await playableFull.json();
  assert.equal(playableFullJson.url, playableMetaJson.url);
  assert.match(playableFullJson.html, /提灯测试/);
  assert.equal((await fetch(url + 'studio-playable?projectId=game&gamePath=lantern')).status, 403);
  const studioFrame = await fetch(url + 'studio-playable?projectId=game&gamePath=lantern&v=1', { headers: { Authorization: 'owner' } });
  assert.equal(studioFrame.status, 200);
  assert.match(studioFrame.headers.get('Content-Security-Policy')!, /sandbox allow-scripts;.*script-src 'unsafe-inline'.*font-src data:/);
  assert.match(await studioFrame.text(), /提灯测试/);
  assert.equal((await fetch(url + 'studio-playable?projectId=game&gamePath=..%2Foutside', { headers: { Authorization: 'owner' } })).status, 404);
  opened = false;
  assert.equal((await fetch(url + 'studio-playable?projectId=game&gamePath=lantern', { headers: { Authorization: 'owner' } })).status, 404);
  opened = true;
  const exported = await post('export', { projectId: 'game', gamePath: 'lantern' });
  assert.equal(exported.status, 200);
  assert.match((await exported.json()).html, /提灯测试/);

  const wall = await post('export-wall', { projectId: 'game' });
  assert.equal(wall.status, 200);
  assert.equal((await wall.json()).games, 1);

  const wx = await post('export-wechat', { projectId: 'game', gamePath: 'lantern' });
  assert.equal(wx.status, 200);
  const wxJson = await wx.json();
  assert.equal(wxJson.state.wxExported, true);
  assert.ok(wxJson.preflight, 'export-wechat should auto-run and return preflight report');
  assert.ok(Array.isArray(wxJson.preflight.checks));

  const shared = await post('share', { projectId: 'game', gamePath: 'lantern', action: 'start', scope: 'lan', minutes: 5 });
  assert.equal(shared.status, 200);
  const shareJson = await shared.json();
  assert.ok(shareJson.share.url);
  assert.match(shareJson.share.qrSvg, /^<svg /);
  const previewRes = await fetch(shareJson.share.url);
  assert.equal(previewRes.status, 200);
  assert.match(await previewRes.text(), /提灯测试/);
  const stopped = await post('share', { projectId: 'game', gamePath: 'lantern', action: 'stop' });
  assert.equal(stopped.status, 200);

  // Path escape is rejected on create, preflight, publish
  assert.equal((await post('create', { projectId: 'game', gamePath: '../escape', title: '坏路径' })).ok, false);
  assert.equal((await post('publish', { projectId: 'game', gamePath: '../escape' })).ok, false);
});

test('game-studio HTTP routes expose host Gemini image config in env and generate-asset', async t => {
  const base = await mkdtemp(join(tmpdir(), 'work-studio-gemini-http-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const workspace = join(base, 'workspace');
  await mkdir(workspace);

  const samplePng = await import('node:fs/promises').then(fs => fs.readFile(resolve('studio-engine/template/collector/assets/hero.png')));
  const geminiServer = createServer(async (req, res) => {
    for await (const _ of req) {}
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({
      id: 'resp_http',
      status: 'completed',
      output: [{
        type: 'image_generation_call',
        status: 'completed',
        output_format: 'png',
        result: samplePng.toString('base64'),
      }],
      usage: { input_tokens: 10, output_tokens: 50 },
    }));
  });
  await new Promise<void>(done => geminiServer.listen(0, '127.0.0.1', done));
  t.after(() => new Promise<void>(done => { geminiServer.closeAllConnections(); geminiServer.close(() => done()); }));
  const gAddr = geminiServer.address();
  assert.ok(gAddr && typeof gAddr !== 'string');

  const target = { kind: 'local' as const, path: workspace, workspaceId: 'open' };
  const work = {
    s: { account: { username: 'owner' }, projects: [{ id: 'game', target }] },
    host: {
      studioImageConfig: async () => ({
        geminiApiKey: 'gem-http-key',
        geminiBaseUrl: `http://127.0.0.1:${gAddr.port}/v1`,
        geminiModel: 'gemini-3.1-flash-image',
      }),
    },
    validateTarget: async () => {},
    requireLogin: () => {},
  };
  const server = createServer(createHandler(work as unknown as Workbench, base, () => undefined));
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  t.after(() => new Promise<void>(done => { server.closeAllConnections(); server.close(() => done()); }));
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const post = (route: string, body: unknown) => fetch(`http://127.0.0.1:${addr.port}/amr-test-work/api/game-studio/${route}`, {
    method: 'POST',
    headers: { 'X-Hikwork-Client': '1', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  assert.equal((await post('create', { projectId: 'game', gamePath: 'lantern', title: '星灯', template: 'collector' })).status, 200);
  const listed = await (await post('list', { projectId: 'game' })).json();
  assert.equal(listed.env.gemini, true);

  const genRes = await post('generate-asset', { projectId: 'game', gamePath: 'lantern', slot: 'hero', prompt: 'lantern', count: 1 });
  assert.equal(genRes.status, 200);
  const genJson = await genRes.json();
  assert.equal(genJson.provider, 'gemini');
  assert.equal(genJson.candidates.length, 1);
  assert.match(genJson.state.slots.hero.candidates[0].preview, /^data:image\/png;base64,/);
});
