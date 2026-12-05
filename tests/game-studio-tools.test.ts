import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { GameStudioTools } from '../src/game-studio-tools.js';
import { GameCenterTools } from '../src/game-center-tools.js';
import { createGameWorkbenchMcpService } from '../src/game-workbench-mcp.js';

test('GameStudioTools registers all 18 tools, enforces workspace scope, design confirmation gate, and excludes controller/owned agents', async t => {
  const workspace = await mkdtemp(join(tmpdir(), 'studio-agent-tools-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));

  const registered = new Map<string, { def: any; when: (ctx: any) => boolean }>();
  let approveDecision: string | boolean = false;
  const ctx = {
    tools: {
      register(def: any, opts: { when: (c: any) => boolean }) {
        registered.set(def.name, { def, when: opts.when });
        return () => registered.delete(def.name);
      },
    },
    workingDirectory: {
      ensure: async () => workspace,
    },
    approval: {
      request: async () => approveDecision,
    },
  };

  const tools = new GameStudioTools({
    packageRoot: resolve('.'),
    ctx,
    isAllowedAgent: id => id === 'user-agent',
  });
  tools.registerAll();
  t.after(() => tools.dispose());

  assert.equal(registered.size, 18);
  for (const name of [
    'game_studio_create', 'game_studio_save_design', 'game_studio_audit',
    'game_studio_build', 'game_studio_playtest',
    'game_studio_generate_asset', 'game_studio_apply_asset', 'game_studio_revert_asset',
    'game_studio_list', 'game_studio_export_wall', 'game_studio_export',
    'game_studio_export_wechat', 'game_studio_preview_wechat', 'game_studio_upload_wechat', 'game_studio_versions',
    'game_studio_restore_version', 'game_studio_share', 'game_studio_publish',
  ]) {
    const entry = registered.get(name);
    assert.ok(entry, `Missing tool ${name}`);
    assert.equal(entry.when({ agent: { id: 'user-agent' } }), true);
    assert.equal(entry.when({ agent: { id: 'controller-agent' } }), false);
  }

  const execUser = { agent: { id: 'user-agent' }, signal: new AbortController().signal };
  const execController = { agent: { id: 'controller-agent' }, signal: new AbortController().signal };

  // Controller agent is rejected even if execute is called directly
  await assert.rejects(
    registered.get('game_studio_list')!.def.execute({}, execController),
    /不允许/,
  );

  // Workspace user agent can create, build, list, export, export-wechat, restore, share
  const created = JSON.parse(await registered.get('game_studio_create')!.def.execute({
    path: 'lantern', title: '灯影测试', template: 'collector',
  }, execUser));
  assert.equal(created.title, '灯影测试');
  assert.match(created.nextStep, /立项|game_studio_save_design/);

  // Confirming an incomplete design spec is rejected with INCOMPLETE_DESIGN
  await assert.rejects(
    registered.get('game_studio_save_design')!.def.execute({
      path: 'lantern', confirmed: true, coreLoop: '太短',
    }, execUser),
    /确认立项单前请先明确|INCOMPLETE_DESIGN/,
  );

  const built = JSON.parse(await registered.get('game_studio_build')!.def.execute({
    path: 'lantern', note: 'first',
  }, execUser));
  assert.ok(built.buildId);
  assert.match(built.coachHint, /尚未确认立项/);

  const savedDesign = JSON.parse(await registered.get('game_studio_save_design')!.def.execute({
    path: 'lantern',
    confirmed: true,
    confirmedBy: 'user',
    coreLoop: '单指拖拽提灯照亮星屑并收集连击，30秒内冲刺高分',
    touchControls: '全屏任意位置单指按住平滑跟随，零方向按钮堆砌',
    artStyle: '深邃夜空暖金柔光渐变与粒子拖尾，高对比度圆润剪影',
    juiceAndAudio: '拾取瞬间缩放回弹与WebAudio清脆五声音阶上行反馈',
    sessionAndGoal: '45秒单局解压体验，避让右上角微信胶囊安全区',
  }, execUser));
  assert.equal(savedDesign.design.confirmed, true);

  const audited = JSON.parse(await registered.get('game_studio_audit')!.def.execute({
    path: 'lantern',
  }, execUser));
  assert.equal(audited.quality.checks.find((c: any) => c.id === 'design')?.status, 'pass');

  const list = JSON.parse(await registered.get('game_studio_list')!.def.execute({}, execUser));
  assert.equal(list.games.length, 1);

  const wx = JSON.parse(await registered.get('game_studio_export_wechat')!.def.execute({ path: 'lantern' }, execUser));
  assert.ok(wx.packageBytes > 0);

  // Path escape is rejected
  await assert.rejects(
    registered.get('game_studio_build')!.def.execute({ path: '../escape' }, execUser),
    /超出工作区范围/,
  );

  // Approval gate prevents silent public share / asset spend when user declines
  approveDecision = false;
  await assert.rejects(
    registered.get('game_studio_share')!.def.execute({ path: 'lantern', public: true }, execUser),
    /取消/,
  );

  // DSH approval service returns 'allowed-once' when approved
  approveDecision = 'allowed-once';
  await assert.rejects(
    registered.get('game_studio_generate_asset')!.def.execute({ path: 'lantern', slot: 'hero', prompt: 'lantern sprite', provider: 'openai' }, execUser),
    /未找到 OpenAI API Key|NO_KEY/,
  );
});

test('game_studio_generate_asset resolves DSH Gemini provider and credentials from ctx', async t => {
  const workspace = await mkdtemp(join(tmpdir(), 'studio-agent-gemini-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));

  const { createServer } = await import('node:http');
  const { readFile } = await import('node:fs/promises');
  const samplePng = await readFile(resolve('studio-engine/template/collector/assets/hero.png'));
  const geminiServer = createServer(async (req, res) => {
    for await (const _ of req) {}
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({
      id: 'resp_tool',
      status: 'completed',
      output: [{
        type: 'image_generation_call',
        status: 'completed',
        output_format: 'png',
        result: samplePng.toString('base64'),
      }],
      usage: { input_tokens: 12, output_tokens: 60 },
    }));
  });
  await new Promise<void>(done => geminiServer.listen(0, '127.0.0.1', done));
  t.after(() => new Promise<void>(done => { geminiServer.closeAllConnections(); geminiServer.close(() => done()); }));
  const addr = geminiServer.address();
  assert.ok(addr && typeof addr !== 'string');

  const registered = new Map<string, { def: any }>();
  const ctx = {
    tools: {
      register(def: any) {
        registered.set(def.name, { def });
        return () => registered.delete(def.name);
      },
    },
    workingDirectory: { ensure: async () => workspace },
    approval: { request: async () => 'allowed-once' },
    credentials: {
      resolve: async (name: string) => name === 'GEMINI_API_KEY' ? { value: 'gem-ctx-key' } : undefined,
    },
    llm: {
      listConfigurableProviders: () => [{ provider: 'gemini', settingsNs: 'llm-pi-ai', settingsPath: ['providers', 'gemini'] }],
    },
    settings: {
      describe: () => [{
        ns: 'llm-pi-ai',
        value: {
          providers: {
            gemini: {
              api: 'openai-responses',
              baseURL: `http://127.0.0.1:${addr.port}/v1`,
              apiKeyEnv: 'GEMINI_API_KEY',
              models: [{ id: 'gemini-4-hydrogen' }],
            },
          },
        },
      }],
    },
  };

  const tools = new GameStudioTools({
    packageRoot: resolve('.'),
    ctx,
    isAllowedAgent: id => id === 'user-agent',
  });
  tools.registerAll();
  t.after(() => tools.dispose());

  const execUser = { agent: { id: 'user-agent' }, signal: new AbortController().signal };
  await registered.get('game_studio_create')!.def.execute({ path: 'lantern', title: '星灯', template: 'collector' }, execUser);
  const out = JSON.parse(await registered.get('game_studio_generate_asset')!.def.execute({
    path: 'lantern', slot: 'hero', prompt: 'lantern sprite', count: 1,
  }, execUser));
  assert.equal(out.provider, 'gemini');
  assert.equal(out.model, 'gemini-3.1-flash-image');
  assert.equal(out.candidates.length, 1);
});

test('game_studio_generate_asset delegates codex provider to native host adapter', async t => {
  const workspace = await mkdtemp(join(tmpdir(), 'studio-agent-codex-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const samplePng = await readFile(resolve('studio-engine/template/collector/assets/hero.png'));
  const registered = new Map<string, { def: any; options: any }>();
  const codexCalls: Array<{ agent: any; input: any }> = [];
  const ctx = {
    tools: {
      register(def: any, options: any) {
        registered.set(def.name, { def, options });
        return () => registered.delete(def.name);
      },
    },
    workingDirectory: { ensure: async () => workspace },
    approval: { request: async () => 'allowed-once' },
  };
  const tools = new GameStudioTools({
    packageRoot: resolve('.'),
    ctx,
    isAllowedAgent: id => id === 'user-agent',
    generateCodexAsset: async (agent, input) => {
      codexCalls.push({ agent, input });
      return { image: samplePng, tokens: 321, seconds: 1, model: 'codex-responses' };
    },
  });
  tools.registerAll();
  t.after(() => tools.dispose());

  const execUser = { agent: { id: 'user-agent' }, signal: new AbortController().signal };
  await registered.get('game_studio_create')!.def.execute({ path: 'lantern', title: '星灯', template: 'collector' }, execUser);
  const out = JSON.parse(await registered.get('game_studio_generate_asset')!.def.execute({
    path: 'lantern', slot: 'hero', prompt: 'lantern sprite', count: 1, provider: 'codex',
  }, execUser));
  assert.equal(out.provider, 'codex');
  assert.equal(out.model, 'codex-responses');
  assert.equal(out.candidates.length, 1);
  assert.equal(codexCalls.length, 1);
  assert.equal(codexCalls[0].agent.id, 'user-agent');
});

test('amr_game_workbench MCP exposes all 22 tools to Codex workspace agents, resolves opened workspaces safely, and blocks plugin-repo game creation', async t => {
  const cwdRepo = resolve('.');
  const siblingGameWorkspace = await mkdtemp(join(tmpdir(), 'opened-game-ws-'));
  t.after(() => rm(siblingGameWorkspace, { recursive: true, force: true }));

  const studioEvents: any[] = [];
  const ctx = {
    workingDirectory: { ensure: async () => cwdRepo },
    workspaceRegistry: { list: () => [{ id: 'ws-games', path: siblingGameWorkspace }] },
  };
  const studioTools = new GameStudioTools({
    packageRoot: cwdRepo,
    ctx,
    isAllowedAgent: id => id === 'codex-user-session',
    onStudioEvent: ev => { studioEvents.push(ev); },
  });
  t.after(() => studioTools.dispose());
  const centerTools = new GameCenterTools({
    ctx,
    gameCenter: {
      scanWorkspaceGames: async () => [],
      listViewEntries: async () => ({ sync: { enabled: true, intervalMinutes: 15 }, games: [] }),
      registerGame: async (v: any) => v,
      updateGame: async (v: any) => v,
      syncGame: async () => ({}),
      syncAll: async () => ({}),
    } as any,
    isAllowedAgent: id => id === 'codex-user-session',
  });
  t.after(() => centerTools.dispose());

  // Controller agent gets zero MCP services
  assert.equal(createGameWorkbenchMcpService({
    agent: { id: 'controller-session' },
    isAllowedAgent: id => id === 'codex-user-session',
    gameStudioTools: studioTools,
    gameCenterTools: centerTools,
  }).length, 0);

  const services = createGameWorkbenchMcpService({
    agent: { id: 'codex-user-session' },
    isAllowedAgent: id => id === 'codex-user-session',
    gameStudioTools: studioTools,
    gameCenterTools: centerTools,
  });
  assert.equal(services.length, 1);
  assert.equal(services[0]!.name, 'amr_game_workbench');

  const signal = new AbortController().signal;
  const listed = await services[0]!.rpc('tools/list', {}, signal);
  assert.equal(listed.tools.length, 22);

  // Creating inside dsh-work plugin repo itself is blocked with a clear error
  const blockedInRepo = await services[0]!.rpc('tools/call', {
    name: 'game_studio_create',
    arguments: { path: 'accidental-game-in-plugin', title: '误建测试' },
  }, signal);
  assert.equal(blockedInRepo.isError, true);
  assert.match(blockedInRepo.content[0].text, /dsh-work 工作台插件仓库/);

  // Creating inside an opened DSH game workspace succeeds even when session cwd is dsh-work
  const targetGameDir = join(siblingGameWorkspace, 'ranch-sim');
  const created = await services[0]!.rpc('tools/call', {
    name: 'game_studio_create',
    arguments: { path: targetGameDir, title: '阳光牧场', template: 'voxel' },
  }, signal);
  assert.ok(!created.isError, created.content?.[0]?.text);
  assert.equal(JSON.parse(created.content[0].text).title, '阳光牧场');
  assert.ok(studioEvents.some(e => e.kind === 'created' && e.title === '阳光牧场'));

  // Escaping outside all opened workspaces is still strictly rejected
  const escaped = await services[0]!.rpc('tools/call', {
    name: 'game_studio_create',
    arguments: { path: join(tmpdir(), 'unopened-outside-ws-' + Date.now()), title: '越界测试' },
  }, signal);
  assert.equal(escaped.isError, true);
});
