import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, mkdir, symlink, writeFile, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MemoryCenter } from '../src/memory-center.js';
import { placeSkill, projectPath } from '../src/memory-install.js';
import { MemoryTools } from '../src/memory-tools.js';
import type { Workbench } from '../src/workbench.js';

const signal = () => new AbortController().signal;
const pkg = { name: 'demo-skill', files: [{ path: 'SKILL.md', encoding: 'utf-8', content: '---\nname: demo-skill\n---\nRun the project checks.' },
  { path: 'assets/icon.bin', encoding: 'base64', content: 'AAECAw==' }] };
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'memory-center-'));
  const project = { id: 'project-one', name: '测试项目', target: { kind: 'local', workspaceId: 'workspace-one', path: root } };
  const w = { store: { root }, s: { account: { username: 'tester' }, projects: [project], paused: false }, requireLogin() {},
    localProjects: async () => [{ id: 'workspace-one', path: root }], cloud: { identityProof: () => ({ token: 'proof', auth: 'bearer' }) },
    controller: { project: { chatSessionId: 'controller-one' } } } as unknown as Workbench;
  let secret = '';
  const center = new MemoryCenter(w, 'http://memory.test', () => ({ getPassword: async () => secret || null, setPassword: async value => { secret = value; } }));
  w.memory = center;
  center.rpc = async () => ({ tools: [] });
  center.catalog = async () => ({ skills: [{ id: 'skill-one', name: 'demo-skill', description: 'Demo' }], mcps: [{ id: 'service-one', name: '查询服务', description: 'Query', installable: true }] });
  return { root, w, project, center, secret: () => secret };
}
test('skills preserve all binary bytes, reject conflicts and recognize repeat installation', async () => {
  const { root } = await fixture();
  assert.equal((await placeSkill(root, pkg, signal())).status, 'installed');
  assert.deepEqual(await readFile(join(root, '.dsh/skills/demo-skill/assets/icon.bin')), Buffer.from([0,1,2,3]));
  assert.equal((await placeSkill(root, pkg, signal())).status, 'already_installed');
  assert.equal((await placeSkill(root, { ...pkg, name: 'Demo-Skill', install_targets: { agents: '.agents/skills/demo-skill' } }, signal())).status, 'already_installed');
  await assert.rejects(placeSkill(root, { ...pkg, files: [{ path: 'SKILL.md', encoding: 'utf-8', content: 'changed' }] }, signal()), /已有同名/);
  assert.match(await readFile(join(root, '.dsh/skills/demo-skill/SKILL.md'), 'utf8'), /Run the project/);
});
test('skill packages reject traversal, duplicate names, malformed binary and symlink targets', async () => {
  const { root } = await fixture();
  for (const path of ['../escape', '/escape', 'x/../../escape', 'x\\escape', 'x:y', './SKILL.md'])
    await assert.rejects(placeSkill(root, { ...pkg, files: [...pkg.files, { path, encoding: 'utf-8', content: 'x' }] }, signal()));
  await assert.rejects(placeSkill(root, { ...pkg, files: [...pkg.files, pkg.files[0]] }, signal()));
  await assert.rejects(placeSkill(root, { ...pkg, files: [...pkg.files, { path: 'bad.bin', encoding: 'base64', content: '%%%not-base64' }] }, signal()));
  await mkdir(join(root, 'outside')); await symlink(join(root, 'outside'), join(root, '.agents'));
  await assert.rejects(projectPath(root, '.agents/skills/demo'), /符号链接/);
});
test('installation plans bind to currently linked and opened local projects', async () => {
  const { center, w, root } = await fixture();
  const input = { projectIds: ['project-one'], skillIds: ['skill-one'], mcpIds: [] };
  const plan = await center.prepare(input); assert.match(plan.command, /测试项目/); assert.equal(plan.state, 'suggested');
  assert.doesNotMatch(await readFile(join(root, 'memory-installs.json'), 'utf8'), /Bearer|personal_token/);
  await assert.rejects(center.prepare({ ...input, projectIds: ['other'] }), /本地项目/);
  w.localProjects = async () => [];
  await assert.rejects(center.prepare(input), /当前关联/);
});
test('new skills use the native DSH project root when generic skills are shared, preserving the shared tree', async () => {
  const { root } = await fixture(); const shared = await mkdtemp(join(tmpdir(), 'memory-shared-skills-'));
  await mkdir(join(root, '.agents')); await symlink(shared, join(root, '.agents/skills'));
  const result = await placeSkill(root, pkg, signal());
  assert.equal(result.path, join(await realpath(root), '.dsh/skills/demo-skill'));
  await assert.rejects(readFile(join(shared, 'demo-skill/SKILL.md')), { code: 'ENOENT' });
  await mkdir(join(shared, 'existing')); await writeFile(join(shared, 'existing/SKILL.md'), 'original');
  await assert.rejects(placeSkill(root, { ...pkg, name: 'existing' }, signal()), /同名共享/);
  assert.equal(await readFile(join(shared, 'existing/SKILL.md'), 'utf8'), 'original');
});
test('natural language installation requires the project and every requested resource in the current human instruction', async () => {
  const { center } = await fixture(); const input = { projectIds: ['project-one'], skillIds: ['skill-one'], mcpIds: [] };
  await assert.rejects(center.prepare(input, '请查看技能目录'), /明确安装项目/);
  await assert.rejects(center.prepare(input, '请在测试项目安装别的技能'), /明确安装项目/);
  assert.equal((await center.prepare(input, '请在测试项目安装 demo-skill')).state, 'suggested');
});
test('automatic identity linkage stores credentials only in the protected credential entry', async t => {
  const { center, secret, root } = await fixture(); let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => { calls++; return Response.json({ username: 'tester', token: 'mcp_personal_' + 'a'.repeat(43), expires_at: Date.now() + 3600000 },
    { headers: { 'Set-Cookie': 'tdai_sso_session=private-cookie; HttpOnly' } }); });
  await Promise.all([center.connect(), center.connect()]); assert.equal(calls, 1); assert.match(secret(), /private-cookie/);
  const status = JSON.stringify(await center.status()); assert.doesNotMatch(status, /private-cookie|mcp_personal_|proof/);
  await assert.rejects(readFile(join(root, 'memory-credential.json')), { code: 'ENOENT' });
});
test('account changes during linkage never attach the old account credentials to the new account', async t => {
  const { center, w, secret } = await fixture();
  t.mock.method(globalThis, 'fetch', async () => { w.s.account!.username = 'other'; return Response.json({ username: 'tester', token: 'mcp_personal_' + 'a'.repeat(43), expires_at: Date.now() + 3600000 },
    { headers: { 'Set-Cookie': 'tdai_sso_session=private-cookie' } }); });
  await assert.rejects(center.connect(), /账号已变化/); assert.equal(secret(), '');
});
test('controller tools are scoped and expose only query and approved installation capabilities', async () => {
  const { w } = await fixture(); const registered: any[] = [];
  const tools = new MemoryTools(w, {}); const agent = { id: 'controller-one', ctx: { tools: { register: (d: unknown) => { registered.push(d); return () => {}; } } } };
  await tools.bind(agent, signal()); assert.equal(registered.length, 5);
  const query = registered.find(t => t.name.includes('skills__query'));
  await assert.rejects(query.execute({ tool: 'skill_publish', arguments: {} }, { agent, signal: signal() }), /查询能力/);
  await assert.rejects(registered.find(t => t.name === 'amr_memory_install').execute({ request_id: 'bad' }, { agent: { id: 'other' }, signal: signal() }), /当前主控/);
  tools.dispose();
});
test('project MCP config merges entries, contains no secrets and preserves conflicting registrations', async () => {
  const { center, root } = await fixture();
  center.call = async (_path, name) => name === 'mcp_install_plan' ? { items: [{ id: 'service-one', alias: 'query', url: 'http://memory.test/query-mcp', status: 'ready', installable: true }] } : {};
  const plan = await center.prepare({ projectIds: ['project-one'], skillIds: [], mcpIds: ['service-one'] });
  assert.equal((await center.install(plan.id, signal())).state, 'completed');
  const file = join(root, '.dsh/memory-center.json'), text = await readFile(file, 'utf8');
  assert.match(text, /memory-center\/current-oa-user/); assert.doesNotMatch(text, /Bearer|proof|mcp_personal_/);
  assert.equal((await center.install(plan.id, signal())).state, 'completed');
  await writeFile(file, JSON.stringify({ version: 1, retained: true, servers: [{ id: 'other', alias: 'query', url: 'http://memory.test/other' }] }));
  const conflict = await center.prepare({ projectIds: ['project-one'], skillIds: [], mcpIds: ['service-one'] });
  assert.equal((await center.install(conflict.id, signal())).state, 'partial');
  assert.equal(JSON.parse(await readFile(file, 'utf8')).retained, true);
});
test('one install action queues automatically while the controller is busy and dispatches once without another user action', async t => {
  const { center, w, root } = await fixture(); let busy = true, calls = 0;
  w.controller.project!.controller = { enabled: true } as any;
  w.host = { controllerReady: () => !busy, controllerInstall: async (_assistant: unknown, _session: string, _text: string, id: string, _signal: AbortSignal, submitted?: () => Promise<void>) => {
    calls++; await submitted?.(); await center.install(id, signal());
  } } as any;
  center.call = async () => ({ items: [{ id: 'service-one', alias: 'query', url: 'http://memory.test/query-mcp', status: 'ready', installable: true }] });
  const input = { projectIds: ['project-one'], skillIds: [], mcpIds: ['service-one'] };
  const id = 'c2cbf4ec-a061-4ec8-99d3-24655b2f1f44';
  const [first, second] = await Promise.all([center.enqueue(input, id), center.enqueue(input, id)]);
  t.after(() => center.stop()); assert.equal(first.id, second.id); assert.equal(first.state, 'queued'); assert.equal(calls, 0);
  await assert.rejects(center.enqueue({ ...input, skillIds: ['skill-one'] }, id), /其他资源选择/);
  busy = false; await center.pump(); assert.equal(calls, 1); assert.equal(first.state, 'completed');
  assert.ok((await readFile(join(root, '.dsh/memory-center.json'), 'utf8')).includes('query-mcp'));
  await center.pump(); assert.equal(calls, 1);
});
test('restarting after an accepted handoff preserves uncertainty and never blindly resends', async t => {
  const { center, w, root } = await fixture(); w.controller.project!.controller = { enabled: true } as any;
  w.host = { controllerReady: () => false, controllerInstall: async () => { throw Error('must not dispatch'); } } as any;
  const request = await center.enqueue({ projectIds: ['project-one'], skillIds: ['skill-one'], mcpIds: [] }, '0b7ccc45-7a3c-4ced-8a90-0d9700d71e38');
  center.stop(); request.dispatchState = 'accepted'; await center.save();
  const resumed = new MemoryCenter(w, 'http://memory.test'); t.after(() => resumed.stop());
  const history = await resumed.history(); assert.equal(history[0]!.state, 'partial'); assert.equal(history[0]!.dispatchState, 'unknown');
  await resumed.pump(); assert.equal((await readFile(join(root, 'memory-installs.json'), 'utf8')).includes('unknown'), true);
});

for (const unavailable of ['denied', 'waiting']) test('verified linkage remains bounded with ' + unavailable + ' system credential storage', async t => {
  const { w, root } = await fixture(); let exchanges = 0;
  const blocked = () => unavailable === 'waiting' ? new Promise<never>(() => {}) : Promise.reject(Error('OS credential access unavailable'));
  const center = new MemoryCenter(w, 'http://memory.test', () => ({ getPassword: blocked, setPassword: blocked }), 5);
  t.mock.method(globalThis, 'fetch', async () => { exchanges++; return Response.json({ username: 'tester', token: 'mcp_personal_' + 'a'.repeat(43), expires_at: Date.now() + 3600000 }, { headers: { 'Set-Cookie': 'tdai_sso_session=private-cookie; HttpOnly' } }); });
  await center.connect(); await center.connect();
  assert.equal(exchanges, 1); assert.equal((await center.status()).credentialStorage, 'session');
  assert.doesNotMatch(JSON.stringify(await center.status()), /private-cookie|mcp_personal_|proof/);
  await assert.rejects(readFile(join(root, 'memory-credential.json')), { code: 'ENOENT' });
  w.cloud.identityProof = () => { throw Error('No verified platform proof'); };
  await assert.rejects(center.connect(true), /No verified platform proof/);
});
test('memory installations honor explicit pause while remaining available during independent HikLink auth recovery', async t => {
  const { center, w } = await fixture(); t.after(() => center.stop());
  w.controller.project!.controller = { enabled: true } as any; w.s.paused = true;
  let calls = 0; w.host = { controllerReady: () => true, controllerInstall: async (_a: unknown, _s: string, _c: string, id: string) => { calls++; await center.install(id, signal()); } } as any;
  center.call = async () => pkg;
  const request = await center.enqueue({ projectIds: ['project-one'], skillIds: ['skill-one'], mcpIds: [] }, '2d64b593-f363-424f-9d7e-196465efedb7');
  await new Promise(resolve => setImmediate(resolve)); await center.pump(); assert.equal(calls, 0); assert.equal(request.state, 'queued');
  w.s.authRecovery = { nextAttemptAt: Date.now() + 60000 };
  await center.pump(); assert.equal(calls, 1); assert.equal(request.state, 'completed');
  const registered: any[] = [], tools = new MemoryTools(w, {}), agent = { id: 'controller-one', ctx: { tools: { register: (d: unknown) => { registered.push(d); return () => {}; } } } };
  await tools.bind(agent, signal()); assert.equal(registered.length, 5);
  const catalog = registered.find(d => d.name === 'amr_memory_catalog');
  assert.ok(await catalog.execute({}, { agent, signal: signal() }));
  w.s.authRecovery = undefined;
  await assert.rejects(catalog.execute({}, { agent, signal: signal() }), /当前主控/); tools.dispose();
});

test('verified installation receipts survive a later controller conversation failure', async t => {
  const { center, w } = await fixture(); t.after(() => center.stop());
  w.controller.project!.controller = { enabled: true } as any;
  let ready = false;
  w.host = { controllerReady: () => ready, controllerInstall: async (_a: unknown, _s: string, _c: string, id: string) => { await center.install(id, signal()); throw Error('Model wrap-up failed'); } } as any;
  center.call = async () => pkg;
  const request = await center.enqueue({ projectIds: ['project-one'], skillIds: ['skill-one'], mcpIds: [] }, '930a0d2e-4bd8-4812-bbf5-e206947f4816');
  await new Promise(resolve => setImmediate(resolve));
  ready = true; await center.pump();
  assert.equal(request.state, 'completed'); assert.match(request.dispatchError!, /安装回执已保存/);
  assert.equal((request.results![0] as any).status, 'installed');
});
