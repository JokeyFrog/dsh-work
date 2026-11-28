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
const flush = () => new Promise<void>(resolve => setImmediate(resolve));
const identityResponse = (username = 'tester') => Response.json({ username, token: 'mcp_personal_' + 'a'.repeat(43), expires_at: Date.now() + 3600000 },
  { headers: { 'Set-Cookie': 'tdai_sso_session=private-cookie; HttpOnly' } });
const pkg = { name: 'demo-skill', files: [{ path: 'SKILL.md', encoding: 'utf-8', content: '---\nname: demo-skill\n---\nRun the project checks.' },
  { path: 'assets/icon.bin', encoding: 'base64', content: 'AAECAw==' }] };
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'memory-center-'));
  const project = { id: 'project-one', name: '测试项目', target: { kind: 'local', workspaceId: 'workspace-one', path: root } };
  const w = { store: { root }, s: { account: { username: 'tester' }, projects: [project], paused: false }, requireLogin() {},
    localProjects: async () => [{ id: 'workspace-one', path: root }], cloud: { identityProof: () => ({ token: 'proof', auth: 'bearer' }) },
    controllerSignal: new AbortController().signal,
    controller: { project: { chatSessionId: 'controller-one' } } } as unknown as Workbench;
  let secret = '';
  const center = new MemoryCenter(w, 'http://memory.test', () => ({ getPassword: async () => secret || null, setPassword: async value => { secret = value; } }));
  w.memory = center;
  center.rpc = async () => ({ tools: [] });
  center.catalog = async () => ({ skills: [{ id: 'skill-one', name: 'demo-skill', description: 'Demo' }], mcps: [{ id: 'service-one', name: '查询服务', description: 'Query', installable: true }] });
  return { root, w, project, center, secret: () => secret };
}
test('project capability admission requires a successful receipt for this owner and workspace', async () => {
  const {root, project, center} = await fixture();
  const target = {id:project.id, path:root, workspaceId:project.target.workspaceId};
  const result = {projectId:project.id, kind:'mcp',status:'installed',id:'wiki',alias:'wiki',url:'http://memory.test/mcp'};
  const request = {id:'one',owner:'tester',state:'completed',mcpIds:['wiki','other'],projects:[target],results:[result,{...result,id:'other',status:'failed'}]};
  await writeFile(join(root,'memory-installs.json'), JSON.stringify([request]));
  assert.deepEqual([...(await center.installedServices(project.id,target.workspaceId,root,'tester')).keys()], ['wiki']);
  for (const [workspace, path, owner] of [['another',root,'tester'],[target.workspaceId,root+'-copy','tester'],[target.workspaceId,root,'another']])
    assert.equal((await center.installedServices(project.id,workspace!,path!,owner!)).size, 0);
});
test('legacy receipts acquire trusted service addresses from the center in the background', async () => {
  const {root, project, center} = await fixture();
  const target = {id:project.id,path:root,workspaceId:project.target.workspaceId};
  const result = {projectId:project.id,kind:'mcp',status:'installed',id:'wiki'};
  await writeFile(join(root,'memory-installs.json'), JSON.stringify([{id:'legacy',owner:'tester',state:'completed',projects:[target],mcpIds:['wiki'],results:[result]}]));
  const read = () => center.installedServices(project.id,target.workspaceId,root,'tester');
  assert.equal((await read()).size,0);
  center.call = async () => ({items:[{id:'wiki',alias:'wiki',url:'http://memory.test/mcp',installable:true,status:'ready'}]});
  await (center as any).upgradeInstallReceipts('tester',0);
  assert.equal((await read()).get('wiki')?.url,'http://memory.test/mcp');
  assert.equal(JSON.parse(await readFile(join(root,'memory-installs.json'),'utf8'))[0].results[0].alias,'wiki');
});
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
  center.stop(); w.host = { memoryInstallConversation: async () => {} } as any;
  const input = { projectIds: ['project-one'], skillIds: ['skill-one'], mcpIds: [] };
  const plan = await center.enqueue(input, 'selection'); assert.match(plan.command, /测试项目/); assert.equal(plan.state, 'queued');
  assert.doesNotMatch(await readFile(join(root, 'memory-installs.json'), 'utf8'), /Bearer|personal_token/);
  await assert.rejects(center.enqueue({ ...input, projectIds: ['other'] }, 'invalid-project'), /本地项目/);
  w.localProjects = async () => [];
  await assert.rejects(center.enqueue(input, 'closed-project'), /当前关联/);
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
test('legacy controller requests remain history and cannot execute installation without a project conversation', async () => {
  const { center, root, project } = await fixture();
  const legacy = { id: 'legacy-request', owner: 'tester', createdAt: 1, command: '旧主控安装请求', state: 'suggested',
    projectIds: [project.id], skillIds: ['skill-one'], mcpIds: [],
    projects: [{ id: project.id, name: project.name, workspaceId: project.target.workspaceId, path: root }] };
  await writeFile(join(root, 'memory-installs.json'), JSON.stringify([legacy]));
  center.call = async () => pkg;
  assert.equal((await center.history())[0].id, legacy.id);
  await assert.rejects(center.install(legacy.id, signal(), project.id), /安装对话/);
  assert.equal((await center.history())[0].state, 'suggested');
  await assert.rejects(readFile(join(root, '.dsh/skills/demo-skill/SKILL.md')), { code: 'ENOENT' });
});
test('automatic identity linkage stores credentials only in the protected credential entry', async t => {
  const { center, secret, root } = await fixture(); let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => { calls++; return Response.json({ username: 'tester', token: 'mcp_personal_' + 'a'.repeat(43), expires_at: Date.now() + 3600000 },
    { headers: { 'Set-Cookie': 'tdai_sso_session=private-cookie; HttpOnly' } }); });
  await Promise.all([center.connect(), center.connect()]); assert.equal(calls, 1); assert.match(secret(), /private-cookie/);
  const status = JSON.stringify(await center.status()); assert.doesNotMatch(status, /private-cookie|mcp_personal_|proof/);
  await assert.rejects(readFile(join(root, 'memory-credential.json')), { code: 'ENOENT' });
});
test('starting a logged-in workbench associates memory without a manual connect', async t => {
  const { center } = await fixture(); let calls = 0;
  t.after(() => center.stop());
  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    return Response.json({ username: 'tester', token: 'mcp_personal_' + 'a'.repeat(43), expires_at: Date.now() + 3600000 },
      { headers: { 'Set-Cookie': 'tdai_sso_session=private-cookie; HttpOnly' } });
  });
  center.start();
  for (let i = 0; i < 20 && !(await center.status()).connected; i++)
    await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal((await center.status()).connected, true, '已登录，记忆中心仍待连接');
  assert.equal(calls, 1);
});
test('restart automatically restores the current OA native credential without exchanging it again', async t => {
  const { center } = await fixture(); let calls = 0;
  t.after(() => center.stop());
  t.mock.method(globalThis, 'fetch', async () => { calls++; return identityResponse(); });
  await center.connect();
  center.stop(); center.start();
  await flush();
  assert.equal((await center.status()).connected, true);
  assert.equal(calls, 1);
});
test('background association retries failures and renews expiring sessions without manual actions', async t => {
  const { center } = await fixture(); let calls = 0;
  t.after(() => center.stop());
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    return calls === 1 ? new Response(null, { status: 503 }) : Response.json({ username: 'tester', token: 'mcp_personal_' + 'a'.repeat(43), expires_at: Date.now() + 90000 },
      { headers: { 'Set-Cookie': 'tdai_sso_session=renewed-cookie' } });
  });
  center.associate(); await flush();
  assert.equal((await center.status()).connected, false);
  assert.match((await center.status()).error, /身份关联失败/);
  t.mock.timers.tick(29999); await flush(); assert.equal(calls, 1);
  t.mock.timers.tick(1); await flush(); assert.equal(calls, 2);
  assert.equal((await center.status()).connected, true);
  assert.equal((await center.status()).error, '');
  t.mock.timers.tick(30000); await flush(); assert.equal(calls, 3);
  assert.equal((await center.status()).connected, true);
});
test('invalid native cache is repaired through the current OA identity exchange', async t => {
  const { w } = await fixture(); let stored = 'invalid-json', calls = 0;
  const center = new MemoryCenter(w, 'http://memory.test', () => ({ getPassword: async () => stored, setPassword: async value => { stored = value; } }));
  t.after(() => center.stop());
  t.mock.method(globalThis, 'fetch', async () => { calls++; return identityResponse(); });
  center.associate(); await flush();
  assert.equal((await center.status()).connected, true);
  assert.equal(JSON.parse(stored).username, 'tester');
  assert.equal(calls, 1);
});
test('logout and login to the same OA account discard late linkage and preserve the new pending request', async t => {
  const { center, w } = await fixture();
  const responses: ((value: Response) => void)[] = [], signals: AbortSignal[] = [];
  t.after(() => center.stop());
  t.mock.method(globalThis, 'fetch', async (_url: Parameters<typeof fetch>[0], options?: RequestInit) => {
    signals.push(options!.signal! as AbortSignal);
    return new Promise<Response>(resolve => responses.push(resolve));
  });
  const old = assert.rejects(center.connect(), /连接已取消/); await flush();
  center.resetConnection(); w.s.account = undefined;
  assert.equal(signals[0].aborted, true);
  w.s.account = { username: 'tester', network: 'blue', status: 'verified' };
  const current = center.connect(); await flush();
  responses[0](identityResponse()); await old;
  assert.equal((await center.status()).connecting, true);
  assert.equal((await center.status()).error, '');
  responses[1](identityResponse()); await current;
  assert.equal((await center.status()).connected, true);
});
test('stopping cancels background linkage and prevents later retries or stale connected state', async t => {
  const { center } = await fixture(); let calls = 0;
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(globalThis, 'fetch', async (_url: Parameters<typeof fetch>[0], options?: RequestInit) => {
    calls++;
    return new Promise<Response>((_resolve, reject) => options!.signal!.addEventListener('abort', () => reject(Error('cancelled')), { once: true }));
  });
  center.associate(); await flush(); center.stop(); await flush();
  t.mock.timers.tick(90000); await flush();
  const status = await center.status();
  assert.equal(calls, 1);
  assert.equal(status.connecting, false);
  assert.equal(status.connected, false);
  assert.equal(status.error, '');
});
test('account changes during linkage never attach the old account credentials to the new account', async t => {
  const { center, w, secret } = await fixture();
  t.mock.method(globalThis, 'fetch', async () => { w.s.account!.username = 'other'; return Response.json({ username: 'tester', token: 'mcp_personal_' + 'a'.repeat(43), expires_at: Date.now() + 3600000 },
    { headers: { 'Set-Cookie': 'tdai_sso_session=private-cookie' } }); });
  await assert.rejects(center.connect(), /账号已变化/); assert.equal(secret(), '');
});
test('controller exposes only the two read-only memory queries; installation belongs to project conversations', async () => {
  const { w } = await fixture(); const registered: any[] = [];
  const tools = new MemoryTools(w, {}); const agent = { id: 'controller-one', ctx: { tools: { register: (d: unknown) => { registered.push(d); return () => {}; } } } };
  await tools.bind(agent, signal());
  assert.deepEqual(registered.map(t => t.name), ['mcp__amr-memory-wiki__query', 'mcp__amr-memory-skills__query']);
  const query = registered.find(t => t.name.includes('skills__query'));
  await assert.rejects(query.execute({ tool: 'skill_publish', arguments: {} }, { agent, signal: signal() }), /查询能力/);
  await assert.rejects(query.execute({ tool: 'mcp_install_plan' }, { agent, signal: signal() }), /查询能力/);
  await assert.rejects(query.execute({ tool: 'skill_list' }, { agent: { id: 'other' }, signal: signal() }), /当前主控/);
  tools.dispose();
});
test('project MCP config merges entries, contains no secrets and preserves conflicting registrations', async () => {
  const { center, w, root } = await fixture();
  center.stop(); w.host = { memoryInstallConversation: async () => {} } as any;
  center.call = async (_path, name) => name === 'mcp_install_plan' ? { items: [{ id: 'service-one', alias: 'query', url: 'http://memory.test/query-mcp', status: 'ready', installable: true }] } : {};
  const plan = await center.enqueue({ projectIds: ['project-one'], skillIds: [], mcpIds: ['service-one'] }, 'mcp-first');
  plan.jobs![0].state = 'running';
  assert.equal((await center.install(plan.id, signal(), 'project-one')).state, 'completed');
  const file = join(root, '.dsh/memory-center.json'), text = await readFile(file, 'utf8');
  assert.match(text, /memory-center\/current-oa-user/); assert.doesNotMatch(text, /Bearer|proof|mcp_personal_/);
  assert.equal((await center.install(plan.id, signal(), 'project-one')).state, 'completed');
  await writeFile(file, JSON.stringify({ version: 1, retained: true, servers: [{ id: 'other', alias: 'query', url: 'http://memory.test/other' }] }));
  const conflict = await center.enqueue({ projectIds: ['project-one'], skillIds: [], mcpIds: ['service-one'] }, 'mcp-conflict');
  conflict.jobs![0].state = 'running';
  assert.equal((await center.install(conflict.id, signal(), 'project-one')).state, 'partial');
  assert.equal(JSON.parse(await readFile(file, 'utf8')).retained, true);
});
test('install creates a project conversation without a controller and deduplicates repeated clicks', async t => {
  const { center, w } = await fixture(); t.after(() => center.stop());
  let calls = 0; (w.controller as any).project = undefined;
  let notify!: () => void; const started = new Promise<void>(resolve => { notify = resolve; });
  center.connect = async () => ({ username: 'tester', token: 'personal', cookie: '', expiresAt: Date.now()+100000 });
  w.host = { memoryInstallConversation: async (_a: unknown, project: any, sessionId: string, text: string, id: string) => {
    calls++; notify(); assert.equal(project.id, 'project-one'); assert.match(sessionId, /^session-/); assert.match(text, /个人凭据/); assert.doesNotMatch(text, /personal/);
    const binding = await center.installationSession(sessionId); assert.equal(binding?.request.id, id);
  } } as any;
  const input = { projectIds: ['project-one'], skillIds: ['skill-one'], mcpIds: [] };
  const [first, second] = await Promise.all([center.enqueue(input, 'click-one'), center.enqueue(input, 'click-one')]);
  assert.equal(first.id, second.id); await started;
  while (first.jobs?.[0].state === 'creating') await new Promise(resolve => setTimeout(resolve,5));
  assert.equal(calls, 1); assert.equal(first.jobs?.[0].state, 'running');
  await assert.rejects(center.enqueue({ ...input, mcpIds: ['service-one'] }, 'click-one'), /其他资源选择/);
  await center.finishConversation(first.jobs![0].sessionId); assert.equal(first.state, 'partial');
  await center.pump(); assert.equal(calls,1);
});
test('restarting after an unknown project conversation handoff never creates another conversation', async t => {
  const { center, w } = await fixture(); center.stop();
  w.host = { memoryInstallConversation: async () => { throw Error('must not dispatch'); } } as any;
  const request = await center.enqueue({ projectIds: ['project-one'], skillIds: ['skill-one'], mcpIds: [] }, 'restart');
  request.jobs![0].state = 'creating'; request.state = 'running'; request.dispatchState = 'sending'; await center.save();
  const resumed = new MemoryCenter(w, 'http://memory.test'); t.after(() => resumed.stop());
  const history = await resumed.history(); assert.equal(history[0].state,'partial'); assert.equal(history[0].jobs![0].state,'partial');
  assert.equal(history[0].jobs![0].sessionId, request.jobs![0].sessionId); await resumed.pump();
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
test('project installation tools bind the session, owner, directory and request; ordinary agents never receive them', async t => {
  const { center, w, root } = await fixture(); center.stop(); t.after(() => center.stop());
  w.host = { memoryInstallConversation: async () => {} } as any;
  center.call = async () => pkg;
  const request = await center.enqueue({ projectIds: ['project-one'], skillIds: ['skill-one'], mcpIds: [] }, 'scoped');
  const job = request.jobs![0]; job.state = 'running';
  let cwd = root; const registered: any[] = [];
  const tools = new MemoryTools(w, { workingDirectory: { ensure: async () => cwd } });
  const agent = { id: job.sessionId, ctx: { tools: { register: (d: any) => { registered.push(d); return () => {}; }, restrict() {}, guard() {} } } };
  await tools.bind(agent, signal()); assert.equal(registered.length,1);
  await assert.rejects(registered[0].execute({ request_id: request.id }, { agent: { id: 'other' }, signal: signal() }), /不匹配/);
  await assert.rejects(registered[0].execute({ request_id: '00000000-0000-4000-8000-000000000000' }, { agent, signal: signal() }), /不匹配/);
  cwd = join(root,'..'); await assert.rejects(registered[0].execute({ request_id: request.id }, { agent, signal: signal() }), /不匹配/);
  cwd = root; assert.equal((JSON.parse(await registered[0].execute({ request_id: request.id }, { agent, signal: signal() }))).state,'completed');
  assert.equal(job.state,'completed'); await center.finishConversation(job.sessionId); assert.equal(request.state,'completed');
  tools.dispose();
});
test('manual pause defers project conversations independently of controller availability', async t => {
  const { center, w } = await fixture(); t.after(() => center.stop()); w.s.paused = true;
  let calls = 0;
  center.connect = async () => ({ username: 'tester', token: '', cookie: '', expiresAt: Date.now()+100000 });
  w.host = { memoryInstallConversation: async () => { calls++; } } as any;
  const request = await center.enqueue({ projectIds: ['project-one'], skillIds: ['skill-one'], mcpIds: [] }, 'pause');
  await center.pump(); assert.equal(calls,0); assert.equal(request.state,'queued');
  w.s.authRecovery = { nextAttemptAt: Date.now()+100000 }; await center.pump(); assert.equal(calls,1);
});
test('platform resource access owns the session headers and rejects account changes without exposing upstream diagnostics', async t => {
  const { center, w } = await fixture(); const calls: any[] = [];
  center.connect = async () => ({username:'tester',cookie:'center-only',token:'personal-secret',expiresAt:Date.now()+100000});
  t.mock.method(globalThis,'fetch',async (url: any, init: any) => {
    calls.push({url:String(url),...init});
    if (String(url).endsWith('/auth/robot-simple/me')) return Response.json({user:{username:'tester'},instance_id:'instance-one'});
    return Response.json({code:0,data:{items:[]}});
  });
  assert.deepEqual(await center.panel('/knowledge/git-wiki/catalog',{}),{items:[]});
  assert.equal(calls[1].headers.Cookie,'tdai_sso_session=center-only'); assert.equal(calls[1].headers.Authorization,undefined);
  assert.equal(calls[1].headers['X-Tdai-Service-Id'],'instance-one');
  t.mock.method(globalThis,'fetch',async () => { w.s.account!.username = 'other'; return Response.json({code:0,data:{private:'old-owner'}}); });
  await assert.rejects(center.panel('/knowledge/git-wiki/catalog',{}),/账号已变化/);
});
test('each selected project receives its own installation conversation and workspace without requiring a primary controller', async t => {
  const { center, w, project } = await fixture(); t.after(() => center.stop()); w.s.paused = true;
  const second = {...project,id:'project-two',name:'第二项目',target:{kind:'local',workspaceId:'workspace-two',path:project.target.path+'/two'}} as any;
  w.s.projects.push(second); w.localProjects = async () => w.s.projects.map(p => ({id:(p.target as any).workspaceId,path:(p.target as any).path})) as any;
  (w.controller as any).project = undefined;
  const calls: any[] = []; center.connect = async () => ({username:'tester',cookie:'',token:'',expiresAt:Date.now()+10000});
  w.host = {memoryInstallConversation:async (_a: unknown,p: any,id: string) => { calls.push({p,id}); }} as any;
  const request = await center.enqueue({projectIds:['project-one','project-two'],skillIds:['skill-one'],mcpIds:[]},'two-projects');
  w.s.paused = false; await center.pump();
  assert.deepEqual(calls.map(c=>c.p.workspaceId),['workspace-one','workspace-two']);
  assert.equal(new Set(calls.map(c=>c.id)).size,2); assert.equal(request.jobs?.length,2);
});

test('Codex native MCP checks both the workbench user and platform identity on every request', async t => {
  const { center, w, project, root } = await fixture();
  center.stop();
  t.after(() => center.stop());
  Object.assign(w, { memoryOwner: 'platform-user' });
  const target = { id: project.id, workspaceId: project.target.workspaceId, path: root };
  const server = { id: 'wiki', alias: 'wiki', url: 'http://memory.test/mcp' };
  await mkdir(join(root, '.dsh'), { recursive: true });
  await writeFile(join(root, '.dsh/memory-center.json'), JSON.stringify({ version: 1, servers: [server] }));
  await writeFile(join(root, 'memory-installs.json'), JSON.stringify([{ id: 'one', owner: 'platform-user', state: 'completed', projects: [target], mcpIds: ['wiki'], results: [{ projectId: project.id, kind: 'mcp', status: 'installed', ...server }] }]));
  const agent = { id: 'conversation' };
  const ctx = { agents: { get: () => agent }, workspaceRegistry: { list: () => [{ id: 'workspace-one', sessionIds: [agent.id] }] }, workingDirectory: { ensure: async () => root } };
  const tools = new MemoryTools(w, ctx);
  const calls: unknown[] = [];
  center.rpc = async (...args: any[]) => { calls.push(args); return { tools: [] }; };
  const services = await tools.nativeServices(agent, signal());
  assert.equal(services.length, 1);
  assert.deepEqual(await services[0]!.rpc('tools/list', {}, signal()), { tools: [] });
  assert.equal((calls[0] as any[])[5], 'platform-user');
  Object.assign(w, { memoryOwner: 'different-user' });
  await assert.rejects(services[0]!.rpc('tools/list', {}, signal()), /账号已变化/);
  Object.assign(w, { memoryOwner: 'platform-user' });
  w.s.account!.username = 'different-local-user';
  await assert.rejects(services[0]!.rpc('tools/list', {}, signal()), /授权已撤销/);
  assert.equal(calls.length, 1);
});
