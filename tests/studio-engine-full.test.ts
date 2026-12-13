import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { chmod, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { loadStudioEngine } from '../src/studio-engine-loader.js';

async function makeStubScript(dir: string, name: string, jsBody: string): Promise<string> {
  const jsPath = join(dir, `${name}.mjs`);
  await writeFile(jsPath, jsBody, 'utf8');
  if (process.platform === 'win32') {
    const cmdPath = join(dir, `${name}.cmd`);
    await writeFile(cmdPath, `@echo off\r\n"${process.execPath}" "${jsPath}" %*\r\n`, 'utf8');
    return cmdPath;
  }
  const shPath = join(dir, name);
  await writeFile(shPath, `#!/usr/bin/env sh\nexec "${process.execPath}" "${jsPath}" "$@"\n`, 'utf8');
  await chmod(shPath, 0o755);
  return shPath;
}

test('PNG, QR, asset candidate apply/revert, and share server work end-to-end', async t => {
  const base = await mkdtemp(join(tmpdir(), 'studio-engine-full-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const eng = await loadStudioEngine(resolve('.'));

  const heroPng = await readFile(resolve('studio-engine/template/collector/assets/hero.png'));
  const decoded = eng.png.decodePng(heroPng);
  assert.equal(decoded.width, 256);
  assert.equal(decoded.height, 256);
  const check = eng.png.checkSprite(decoded);
  assert.equal(check.pass, true);
  const reencoded = eng.png.encodePng(eng.png.shrinkToWidth(decoded, 64));
  assert.equal(eng.png.decodePng(reencoded).width, 64);

  const svg = eng.qrcode.qrSvg('https://example.com');
  assert.match(svg, /^<svg /);

  const gameDir = join(base, 'game1');
  await eng.operations.create(gameDir, { template: 'collector', title: '星光试炼' });
  await eng.operations.buildProject(gameDir, 'v1');

  // Asset candidate add -> apply -> revert
  const { prepareGeneration } = eng.generation;
  const gen = await prepareGeneration(gameDir, 'hero', 'test lantern');
  const cand = await eng.assets.addCandidate(gameDir, gen, {
    image: heroPng,
    provider: 'openai',
    model: 'gpt-image-2.5-flare',
    fullPrompt: gen.fullPrompt,
  });
  assert.equal(cand.number, 1);
  const applied = await eng.operations.applyCandidate(gameDir, 'hero', '1');
  assert.equal(applied.slot, 'hero');
  const stateAfterApply = await eng.operations.readState(gameDir);
  assert.equal(stateAfterApply.slots.hero.record.source, 'generated');
  assert.equal(stateAfterApply.slots.hero.history, 1);

  const reverted = await eng.operations.revertSlot(gameDir, 'hero');
  assert.equal(reverted.revertedTo, 'template');

  // Share LAN HTTP + stopShare
  const shareInfo = await eng.operations.shareProjectGame(gameDir, 5, 'lan');
  t.after(() => { eng.share.stopAllShares(); });
  assert.match(shareInfo.url, /^http:\/\//);
  const res = await fetch(shareInfo.url);
  assert.equal(res.status, 200);
  assert.match(await res.text(), /星光试炼/);
  await eng.operations.stopProjectShare(gameDir);
  await assert.rejects(fetch(shareInfo.url));
});

test('GitHub Pages publish, REPO_NOT_OURS guard, and unpublish work via gh CLI', async t => {
  const base = await mkdtemp(join(tmpdir(), 'studio-gh-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const eng = await loadStudioEngine(resolve('.'));

  const gameDir = join(base, 'my-game');
  await eng.operations.create(gameDir, { template: 'collector', title: '云海拾星' });
  await eng.operations.buildProject(gameDir, 'init');

  const stateFile = join(base, 'gh-state.json');
  await writeFile(stateFile, JSON.stringify({ exists: false, files: {} }), 'utf8');

  const ghBin = await makeStubScript(base, 'stub-gh', `
    import { readFileSync, writeFileSync } from 'node:fs';
    const statePath = ${JSON.stringify(stateFile)};
    const state = JSON.parse(readFileSync(statePath, 'utf8'));
    const args = process.argv.slice(2);
    const save = () => writeFileSync(statePath, JSON.stringify(state, null, 2));
    if (args[0] === 'repo' && args[1] === 'create') {
      state.exists = true;
      state.files['.nojekyll'] = '';
      save();
      process.exit(0);
    }
    if (args[0] === 'api') {
      const endpoint = args[1];
      let body = null;
      if (args.includes('--input')) body = JSON.parse(readFileSync(0, 'utf8'));
      if (endpoint === 'user') { console.log(JSON.stringify({ login: 'tester' })); process.exit(0); }
      if (endpoint === 'repos/tester/dsh-games') {
        if (!state.exists) { console.error('HTTP 404: Not Found'); process.exit(1); }
        console.log(JSON.stringify({ default_branch: 'main' })); process.exit(0);
      }
      if (endpoint === 'repos/tester/foreign-repo') {
        console.log(JSON.stringify({ default_branch: 'main' })); process.exit(0);
      }
      if (endpoint.startsWith('repos/tester/foreign-repo/contents/')) {
        if (endpoint.endsWith('/')) { console.log(JSON.stringify([{ name: 'README.md' }])); process.exit(0); }
        console.error('HTTP 404: Not Found'); process.exit(1);
      }
      if (endpoint === 'repos/tester/dsh-games/contents/.dsh-game-studio.json') {
        const raw = state.files['.dsh-game-studio.json'];
        if (!raw) { console.error('HTTP 404: Not Found'); process.exit(1); }
        console.log(JSON.stringify({ content: Buffer.from(raw).toString('base64') })); process.exit(0);
      }
      if (endpoint.endsWith('/git/ref/heads/main')) { console.log(JSON.stringify({ object: { sha: 'commit-1' } })); process.exit(0); }
      if (endpoint.endsWith('/git/commits/commit-1')) { console.log(JSON.stringify({ tree: { sha: 'tree-1' } })); process.exit(0); }
      if (endpoint.includes('/git/trees/tree-1')) {
        console.log(JSON.stringify({ tree: Object.keys(state.files).map(path => ({ type: 'blob', path })) })); process.exit(0);
      }
      if (endpoint.endsWith('/git/blobs')) {
        state.blobs ??= [];
        const sha = 'blob-' + (state.blobs.length + 1);
        state.blobs.push(Buffer.from(body.content, 'base64').toString('utf8'));
        save();
        console.log(JSON.stringify({ sha })); process.exit(0);
      }
      if (endpoint.endsWith('/git/trees')) {
        for (const item of body.tree) {
          if (item.sha === null) delete state.files[item.path];
          else state.files[item.path] = state.blobs[Number(item.sha.split('-')[1]) - 1];
        }
        save();
        console.log(JSON.stringify({ sha: 'tree-2' })); process.exit(0);
      }
      if (endpoint.endsWith('/git/commits')) { console.log(JSON.stringify({ sha: 'commit-2' })); process.exit(0); }
      if (endpoint.endsWith('/git/refs/heads/main')) { console.log(JSON.stringify({ ok: true })); process.exit(0); }
      if (endpoint.endsWith('/pages')) { console.log(JSON.stringify({ status: 'built' })); process.exit(0); }
      if (endpoint.endsWith('/pages/builds/latest')) { console.log(JSON.stringify({ status: 'built' })); process.exit(0); }
    }
    console.error('Unhandled gh args:', args);
    process.exit(1);
  `);

  // Foreign repo without marker is refused
  await assert.rejects(
    eng.operations.publishProjectToPages({ cwd: base, dir: gameDir, githubRepo: 'foreign-repo', ghPath: ghBin }),
    /REPO_NOT_OURS|缺少 \.dsh-game-studio\.json/,
  );

  // Single game publish
  const pub = await eng.operations.publishProjectToPages({ cwd: base, dir: gameDir, ghPath: ghBin });
  assert.equal(pub.status, 'built');
  assert.match(pub.url, /^https:\/\/tester\.github\.io\/dsh-games\//);

  const ghState = JSON.parse(await readFile(stateFile, 'utf8'));
  assert.ok(ghState.files['.dsh-game-studio.json']);
  assert.ok(ghState.files['games.json']);
  assert.ok(ghState.files['index.html']);

  // Unpublish
  const unpub = await eng.operations.publishProjectToPages({ cwd: base, dir: gameDir, remove: true, ghPath: ghBin });
  assert.equal(unpub.removed, true);
});

test('WeChat upload validates AppID/version and handles confirmation token flow', async t => {
  const base = await mkdtemp(join(tmpdir(), 'studio-wx-upload-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const eng = await loadStudioEngine(resolve('.'));

  const gameDir = join(base, 'wx-game');
  await eng.operations.create(gameDir, { template: 'collector', title: '微信上传测' });
  await eng.operations.exportWechat(gameDir);

  await assert.rejects(
    eng.operations.uploadWechat(gameDir, { version: '1.0.0' }),
    /touristappid/,
  );
  await assert.rejects(
    eng.operations.uploadWechat(gameDir, { version: 'bad', appid: 'wx0123456789abcdef' }),
    /WX_BAD_VERSION|语义化版本/,
  );

  const cliBin = await makeStubScript(base, 'wechatide', `
    const args = process.argv.slice(2);
    if (args.includes('upload')) {
      console.log('pending confirmation_upload_abc123');
      process.exit(0);
    }
    if (args.includes('polling_task_result') && args.includes('confirmation_upload_abc123')) {
      console.log('upload success');
      process.exit(0);
    }
    process.exit(1);
  `);

  const step1 = await eng.operations.uploadWechat(gameDir, {
    version: '1.0.0',
    appid: 'wx0123456789abcdef',
    desc: '首版体验验证',
    cliPath: cliBin,
  });
  assert.equal(step1.status, 'confirmation_required');
  assert.equal(step1.confirmationToken, 'confirmation_upload_abc123');

  const step2 = await eng.operations.uploadWechat(gameDir, {
    version: '1.0.0',
    confirmToken: step1.confirmationToken,
    cliPath: cliBin,
  });
  assert.equal(step2.status, 'uploaded');
});

test('removeSolidBackdrop keys outer white backdrop while preserving interior highlights, and Gemini Responses image generation works end-to-end', async t => {
  const base = await mkdtemp(join(tmpdir(), 'studio-gemini-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const eng = await loadStudioEngine(resolve('.'));

  // Synthetic 32x32 opaque white backdrop with a dark ring and white interior highlight
  const w = 32, h = 32;
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const inBox = x >= 8 && x <= 23 && y >= 8 && y <= 23;
      const inInnerWhite = x >= 12 && x <= 19 && y >= 12 && y <= 19;
      const c = inBox && !inInnerWhite ? 30 : 255;
      data[i] = c; data[i + 1] = c; data[i + 2] = c; data[i + 3] = 255;
    }
  }
  const keyed = eng.png.removeSolidBackdrop({ width: w, height: h, data });
  assert.equal(keyed.data[3], 0, 'outer corner should become transparent');
  assert.equal(keyed.data[(15 * w + 15) * 4 + 3], 255, 'interior white highlight must stay opaque');
  assert.equal(eng.png.checkSprite(keyed).pass, true);

  const samplePng = eng.png.encodePng(keyed);
  const requests: any[] = [];
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    requests.push({ url: req.url, auth: req.headers.authorization, body });
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({
      id: 'resp_test',
      status: 'completed',
      output: [{
        type: 'image_generation_call',
        status: 'completed',
        output_format: 'png',
        result: Buffer.from(samplePng).toString('base64'),
      }],
      usage: { input_tokens: 20, output_tokens: 100 },
    }));
  });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  t.after(() => new Promise<void>(done => { server.closeAllConnections(); server.close(() => done()); }));
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const baseUrl = `http://127.0.0.1:${addr.port}/v1`;

  const gameDir = join(base, 'gemini-game');
  await eng.operations.create(gameDir, { template: 'collector', title: '星灯测试' });

  const res = await eng.operations.generateSlotAsset({
    dir: gameDir,
    slot: 'hero',
    prompt: 'glowing lantern',
    count: 1,
    provider: 'auto',
    geminiApiKey: 'gem-test-key',
    geminiBaseUrl: baseUrl,
    geminiModel: 'gemini-3.1-flash-image',
  });
  assert.equal(res.provider, 'gemini');
  assert.equal(res.model, 'gemini-3.1-flash-image');
  assert.equal(res.candidates.length, 1);
  assert.equal(res.candidates[0].checks.pass, true);
  assert.equal(requests[0].url, '/v1/responses');
  assert.equal(requests[0].auth, 'Bearer gem-test-key');
  assert.equal(requests[0].body.model, 'gemini-3.1-flash-image');
  assert.match(requests[0].body.input, /solid pure white/);

  // Reference image edit passes input_image
  const refRes = await eng.operations.generateSlotAsset({
    dir: gameDir,
    slot: 'hero',
    prompt: 'blue lantern',
    count: 1,
    provider: 'gemini',
    referencePath: 'assets/hero.png',
    geminiApiKey: 'gem-test-key',
    geminiBaseUrl: baseUrl,
  });
  assert.equal(refRes.candidates.length, 1);
  assert.equal(Array.isArray(requests[1].body.input), true);
  assert.equal(requests[1].body.input[0].content[1].type, 'input_image');

  const state = await eng.operations.readState(gameDir);
  assert.equal(state.spend.geminiImages, 2);
  assert.equal(state.spend.geminiTokens, 240);
});

test('design confirmation gate and 6-dimension quality rubric catch low FPS, capsule collisions, and reward multi-round polish', async t => {
  const base = await mkdtemp(join(tmpdir(), 'studio-quality-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const eng = await loadStudioEngine(resolve('.'));

  const gameDir = join(base, 'pig-polish');
  await eng.operations.create(gameDir, { template: 'collector', title: '小猪洗白白重构版' });
  await eng.operations.buildProject(gameDir, 'round-1');

  await assert.rejects(
    eng.operations.saveProjectDesign(gameDir, { confirmed: true, coreLoop: '洗猪' }),
    /确认立项单前请先明确/,
  );

  // Unconfirmed design + low FPS + WeChat capsule collision + button wall -> shelf-blocked Grade C
  const poor = await eng.quality.evaluateGameQuality({
    dir: gameDir,
    playtestReport: {
      platform: 'wechat',
      phases: [{ phase: 'title', tMs: 100 }, { phase: 'playing', tMs: 600 }],
      errors: [],
      requests: [],
      fps: { avg: 22, min: 14, samples: 8 },
      uiAudit: {
        playing: {
          buttonCount: 8,
          capsuleCollisions: [{ label: '冲洗模式', rect: { left: 292, top: 16, right: 368, bottom: 44 } }],
          elementOverlaps: [{ a: '泡沫按钮', b: '进度条', area: 120 }],
          hudCoverageRatio: 0.34,
        },
      },
    },
  });
  assert.equal(poor.readyForShelf, false);
  assert.equal(poor.grade, 'C');
  assert.ok(poor.blockers.some((b: string) => /立项确认单/.test(b)));
  assert.ok(poor.blockers.some((b: string) => /胶囊/.test(b)));
  assert.ok(poor.blockers.some((b: string) => /帧率过低/.test(b)));

  // Confirm 5-pillar design, customize slot, build 2nd polish round, and pass clean WeChat playtest
  await eng.operations.saveProjectDesign(gameDir, {
    confirmed: true,
    confirmedBy: 'user',
    coreLoop: '单指搓澡刷出绵密泡沫再冲水擦亮，清除泥点触发闪亮星星连击',
    touchControls: '全屏单指直接涂抹小猪身体，自动按脏污状态切换泡沫与清水',
    artStyle: '暖粉圆润小猪配绵密高光泡沫与清透水珠，木桶暖光浴室背景',
    juiceAndAudio: '刷洗Q弹挤压回弹、泡泡破裂粒子与WebAudio水花清脆音效',
    sessionAndGoal: '45秒洗净3只调皮小猪，右上角严格预留微信胶囊安全间距',
  });
  const heroPng = await readFile(resolve('studio-engine/template/collector/assets/hero.png'));
  const gen = await eng.generation.prepareGeneration(gameDir, 'hero', 'pink chubby pig');
  await eng.assets.addCandidate(gameDir, gen, {
    image: heroPng,
    provider: 'gemini',
    model: 'gemini-3.1-flash-image',
    fullPrompt: gen.fullPrompt,
  });
  await eng.operations.applyCandidate(gameDir, 'hero', '1');
  await eng.operations.buildProject(gameDir, 'round-2-polished');

  const polished = await eng.quality.evaluateGameQuality({
    dir: gameDir,
    playtestReport: {
      platform: 'wechat',
      phases: [{ phase: 'title', tMs: 80 }, { phase: 'playing', tMs: 420 }, { phase: 'won', tMs: 2400 }],
      errors: [],
      requests: [],
      fps: { avg: 59, min: 51, samples: 8 },
      uiAudit: {
        title: { buttonCount: 1, capsuleCollisions: [], elementOverlaps: [], hudCoverageRatio: 0.08 },
        playing: { buttonCount: 1, capsuleCollisions: [], elementOverlaps: [], hudCoverageRatio: 0.06 },
      },
    },
  });
  assert.equal(polished.readyForShelf, true);
  assert.ok(['S', 'A'].includes(polished.grade), `Expected S or A, got ${polished.grade} (${polished.score})`);
  assert.equal(polished.blockers.length, 0);
});

test('weapp-adapter patches WeChat WebAudio chaining, mute-switch bypass, compressor fallback, and previewWechat emits QR PNG', async t => {
  const vm = await import('node:vm');
  const adapterCode = await readFile(resolve('studio-engine/runtime/weapp-adapter.js'), 'utf8');
  let muteOpts: any = null;
  let touchCb: any = null;
  let showCb: any = null;
  let resumeCalls = 0;

  const makeRawNode = (name: string) => ({
    name,
    connectedTo: [] as any[],
    // Simulate real WeChat WebAudio bug: connect() returns undefined!
    connect(target: any) { this.connectedTo.push(target); return undefined; },
  });
  const wxMock: any = {
    createCanvas: () => ({ width: 375, height: 667, style: {}, getContext: () => ({}) }),
    getWindowInfo: () => ({ windowWidth: 375, windowHeight: 812, pixelRatio: 2, statusBarHeight: 47 }),
    getMenuButtonBoundingClientRect: () => ({ top: 51, bottom: 83, left: 276, right: 363, width: 87, height: 32 }),
    setInnerAudioOption: (opts: any) => { muteOpts = opts; },
    onTouchStart: (fn: any) => { touchCb = fn; },
    onShow: (fn: any) => { showCb = fn; },
    createWebAudioContext: () => ({
      state: 'suspended',
      destination: { name: 'destination' },
      resume() { resumeCalls++; this.state = 'running'; },
      createOscillator: () => makeRawNode('osc'),
      createBiquadFilter: () => makeRawNode('filter'),
      createGain: () => makeRawNode('gain'),
      // Simulate real mobile WeChat missing createDynamicsCompressor
    }),
  };
  const sandbox: any = { wx: wxMock, GameGlobal: {}, console, setTimeout, clearTimeout };
  sandbox.window = sandbox.GameGlobal;
  vm.runInNewContext(adapterCode, sandbox);

  assert.deepEqual({ ...muteOpts }, { obeyMuteSwitch: false, mixWithOther: true });
  const ctx = new sandbox.GameGlobal.AudioContext();
  const osc = ctx.createOscillator();
  const filter = ctx.createBiquadFilter();
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -18;
  // Chained .connect().connect().connect() must not throw even when native connect returns undefined!
  const endTarget = osc.connect(filter).connect(comp).connect(ctx.destination);
  assert.equal(endTarget, ctx.destination);

  touchCb?.({ touches: [{ clientX: 10, clientY: 20, identifier: 0 }], changedTouches: [{ clientX: 10, clientY: 20, identifier: 0 }] });
  showCb?.();
  assert.ok(resumeCalls >= 2);

  // Verify previewWechat generates .studio/preview-qr.png and returns qrDataUrl
  const tmp = await mkdtemp(join(tmpdir(), 'wx-preview-qr-'));
  t.after(() => rm(tmp, { recursive: true, force: true }));
  const eng = await loadStudioEngine(resolve('.'));
  const gameDir = join(tmp, 'qr-game');
  await eng.operations.create(gameDir, { template: 'collector', title: '扫码预览测试' });

  const samplePng = eng.png.encodePng({
    width: 4,
    height: 4,
    data: new Uint8Array(4 * 4 * 4).fill(255),
  });
  const fakeCli = join(tmp, process.platform === 'win32' ? 'wechatide.cmd' : 'wechatide');
  const helperMjs = join(tmp, 'fake-preview.mjs');
  await writeFile(helperMjs, `
    import { writeFileSync } from 'node:fs';
    const args = process.argv.slice(2);
    const idx = args.indexOf('--qr-output');
    if (idx >= 0 && args[idx + 1]) {
      writeFileSync(args[idx + 1], Buffer.from(${JSON.stringify(samplePng.toString('base64'))}, 'base64'));
    }
    console.log('preview ok');
  `, 'utf8');
  if (process.platform === 'win32') {
    await writeFile(fakeCli, `@echo off\r\n"${process.execPath}" "${helperMjs}" %*\r\n`, 'utf8');
  } else {
    await writeFile(fakeCli, `#!/bin/sh\nexec "${process.execPath}" "${helperMjs}" "$@"\n`, { mode: 0o755 });
  }

  // Rejects touristappid for preview
  await assert.rejects(
    eng.operations.previewProjectWechat(gameDir, { cliPath: fakeCli }),
    /正式小游戏 AppID|WX_BAD_APPID/,
  );

  const preview = await eng.operations.previewProjectWechat(gameDir, {
    appid: 'wx0123456789abcdef',
    cliPath: fakeCli,
  });
  assert.equal(preview.status, 'preview_ready');
  assert.equal(preview.appid, 'wx0123456789abcdef');
  assert.match(preview.qrDataUrl, /^data:image\/png;base64,/);
  const savedState = await eng.operations.readState(gameDir);
  assert.equal(savedState.wechatPreview?.appid, 'wx0123456789abcdef');
});

test('exportWechat exports openDataContext and custom projectName cleanly', async t => {
  const base = await mkdtemp(join(tmpdir(), 'studio-wx-odc-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const eng = await loadStudioEngine(resolve('.'));

  const gameDir = join(base, 'odc-game');
  await eng.operations.create(gameDir, { template: 'collector', title: '青池测试' });
  const manifestPath = join(gameDir, 'game.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  manifest.projectName = 'qingchi-test-pkg';
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2));
  await mkdir(join(gameDir, 'openDataContext'), { recursive: true });
  await writeFile(join(gameDir, 'openDataContext', 'index.js'), 'wx.onMessage(() => {});\n');

  const first = await eng.operations.exportWechat(gameDir);
  const wxGameJson = JSON.parse(await readFile(join(first.outDir, 'game.json'), 'utf8'));
  const wxCfg = JSON.parse(await readFile(join(first.outDir, 'project.config.json'), 'utf8'));
  assert.equal(wxGameJson.openDataContext, 'openDataContext');
  assert.equal(wxCfg.projectname, 'qingchi-test-pkg');
  assert.ok((await readFile(join(first.outDir, 'openDataContext', 'index.js'), 'utf8')).includes('onMessage'));

  const second = await eng.operations.exportWechat(gameDir);
  assert.equal(second.outDir, first.outDir);
});
