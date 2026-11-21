import test from 'node:test';
import assert from 'node:assert/strict';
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
