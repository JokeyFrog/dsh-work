import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { GameStudioTools } from '../src/game-studio-tools.js';

test('GameStudioTools registers all 15 tools, enforces workspace scope and excludes controller/owned agents', async t => {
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

  assert.equal(registered.size, 15);
  for (const name of [
    'game_studio_create', 'game_studio_build', 'game_studio_playtest',
    'game_studio_generate_asset', 'game_studio_apply_asset', 'game_studio_revert_asset',
    'game_studio_list', 'game_studio_export_wall', 'game_studio_export',
    'game_studio_export_wechat', 'game_studio_upload_wechat', 'game_studio_versions',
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

  const built = JSON.parse(await registered.get('game_studio_build')!.def.execute({
    path: 'lantern', note: 'first',
  }, execUser));
  assert.ok(built.buildId);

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
