// Installed DSH registry and real Agent scopes; no live profile, model or business writes.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
const sdk = process.argv[2] ?? '/Applications/DeepSeek Harness.app/Contents/Resources/app.asar/dsh/node_modules';
const load = name => import(pathToFileURL(join(sdk, '@deepseek-ai', name, 'lib/index.js')));
const { Context } = await load('cordis');
const { ToolsService } = await load('dsh-tools');
const { NativeToolExecutor } = await load('dsh-tool-executor-native');
const { SkillRegistry } = await load('dsh-skill');
const fileSkills = await load('dsh-skill-filesystem');
const { createScope } = await load('dsh-scope');
await mkdir('.runtime/memory-center', { recursive: true });
const root = await mkdtemp(resolve('.runtime/memory-center/sdk-'));
try {
  const bundle = join(root, 'bridge.mjs');
  await build({ entryPoints: ['src/memory-tools.ts'], outfile: bundle, bundle: true, platform: 'node', format: 'esm', packages: 'external' });
  const { MemoryTools } = await import(pathToFileURL(bundle));
  const ctx = new Context(); ctx.provide('systemPrompt', { tools() {} });
  const registry = new ToolsService(ctx); registry.setExecutor(new NativeToolExecutor(ctx));
  new SkillRegistry(ctx);
  await mkdir(join(root, '.git'));
  await mkdir(join(root, '.dsh/skills/native-skill'), { recursive: true });
  await writeFile(join(root, '.dsh/skills/native-skill/SKILL.md'), '---\nname: native-skill\ndescription: Native project skill discovery\n---\nUse the project resources.\n');
  fileSkills.apply(ctx, { dshHome: join(root, 'user-dsh'), agentsHome: join(root, 'user-agents'), watch: false });
  const discovered = await ctx.skills.list({ cwd: root });
  assert.ok(discovered.some(skill => skill.name === 'native-skill' && skill.source === 'project-dsh'));
  assert.equal((await ctx.skills.get('native-skill', { cwd: root })).resourceBase.path, join(root, '.dsh/skills/native-skill'));
  ctx.tools.register({ name: 'bash', description: 'fixture global executor', parameters: { type: 'object', properties: {} },
    output: { schema: { type: 'string' }, render: (_, value) => [{ type: 'text', text: value }] }, execute: async () => 'fixture' });
  const controller = { id: 'controller' }, projectAgent = { id: 'project' }, other = { id: 'other' };
  const scopes = [controller, projectAgent, other].map(agent => { const scope = createScope(ctx, agent); agent.ctx = scope.ctx; return scope; });
  controller.ctx.tools.restrict({ allow: [] });
  await mkdir(join(root, '.dsh'), { recursive: true });
  await writeFile(join(root, '.dsh/memory-center.json'), JSON.stringify({ version: 1, servers: [{ id: 'query', alias: 'query', url: 'http://memory.test/query-mcp' }] }));
  let directory = root;
  const project = { id: 'project-one', name: '测试项目', target: { kind: 'local', path: root, workspaceId: 'workspace' } };
  const w = { s: { account: { username: 'tester' }, paused: false, projects: [project] }, controller: { project: { chatSessionId: controller.id } },
    memory: { installedServices: async () => new Map([['query',{id:'query',alias:'query',url:'http://memory.test/query-mcp'}]]), installationSession: async () => undefined, base: 'http://memory.test', catalog: async () => ({ skills: [], mcps: [] }), rpc: async () => ({ tools: [{ name: 'query' }] }) } };
  const bridge = new MemoryTools(w, {workspaceRegistry:{list:()=>[{id:'workspace', sessionIds:[projectAgent.id]}]}, workingDirectory: { ensure: async () => directory } });
  const signal = new AbortController().signal;
  await bridge.bind(controller, signal); await bridge.bind(projectAgent, signal);
  const main = registry.definitions(controller), projectTools = registry.definitions(projectAgent);
  assert.deepEqual(main.map(tool => tool.name), ['mcp__amr-memory-wiki__query', 'mcp__amr-memory-skills__query']);
  const controllerCalls = [];
  w.memory.call = async (path, name, args) => { controllerCalls.push({path,name,args}); return { fixture: true }; };
  const wikiQuery = main.find(tool => tool.name === 'mcp__amr-memory-wiki__query');
  await wikiQuery.execute({tool:'wiki_catalog'}, {agent:controller,signal});
  assert.deepEqual(controllerCalls, [{path:'/mcp',name:'wiki_catalog',args:{}}]);
  await assert.rejects(wikiQuery.execute({tool:'skill_publish'}, {agent:controller,signal}), /查询能力/);
  w.s.account.username = 'changed';
  await assert.rejects(wikiQuery.execute({tool:'wiki_catalog'}, {agent:controller,signal}), /账号已变化/);
  assert.equal(controllerCalls.length, 1);
  w.s.account.username = 'tester';
  assert.equal(registry.definitions().length, 1, 'controller registrations must never enter the global plane');
  assert.deepEqual(registry.definitions(other).map(t => t.name), ['bash']);
  assert.equal(projectTools.filter(t => t.name.startsWith('mcp__amr-memory-')).length, 1);
  assert.ok(!projectTools.some(t => t.name === 'amr_memory_install'));
  await bridge.bind(projectAgent, signal, false);
  assert.equal(registry.definitions(projectAgent).filter(t => t.name.startsWith('mcp__amr-memory-')).length, 0, 'automatic tool-limited workers must not acquire scoped MCP capabilities');
  await bridge.bind(projectAgent, signal);
  const tool = projectTools.find(t => t.name.startsWith('mcp__amr-memory-'));
  assert.deepEqual(JSON.parse(await tool.execute({ tool: 'tools/list' }, { agent: projectAgent, signal })), { tools: [{ name: 'query' }] });
  directory = resolve(root, '..');
  await assert.rejects(tool.execute({ tool: 'tools/list' }, { agent: projectAgent, signal }), /项目或账号已变化/);
  directory = root;
  const resolved = async agent => {
    const set = await registry.resolve({agent, signal, modelSelection:{provider:'fixture',model:'fixture'}});
    try { return registry.definitions(agent, set).map(tool => tool.name); } finally { set.dispose(); }
  };
  await bridge.bind(other, signal);
  assert.deepEqual(await resolved(other), ['bash'], 'same directory without project membership');
  const file = join(root, '.dsh/memory-center.json');
  const config = JSON.stringify({version:1,servers:[{id:'query',alias:'query',url:'http://memory.test/query-mcp'}]});
  await writeFile(file,config.replace('/query-mcp','/other-mcp'));
  assert.deepEqual(await resolved(projectAgent), ['bash'], 'same-origin endpoint is still bound to its install receipt');
  await assert.rejects(tool.execute({tool:'tools/list'},{agent:projectAgent,signal}), /撤销/);
  await rm(file);
  assert.deepEqual(await resolved(projectAgent), ['bash'], 'next model request after removal');
  await bridge.bind(projectAgent, signal);
  assert.deepEqual(registry.definitions(projectAgent).map(t=>t.name), ['bash']);
  await writeFile(file, 'malformed');
  await bridge.bind(projectAgent, signal);
  assert.deepEqual(await resolved(projectAgent), ['bash']);
  await writeFile(file, config);
  await bridge.bind(projectAgent, signal);
  assert.ok((await resolved(projectAgent)).includes(tool.name));
  w.memory.installedServices = async () => new Map();
  assert.deepEqual(await resolved(projectAgent), ['bash'], 'a copied config cannot grant a capability');
  await assert.rejects(tool.execute({ tool:'tools/list' }, {agent:projectAgent,signal}), /撤销/);
  const installationAgent = { id: 'installation' };
  const installationScope = createScope(ctx, installationAgent); installationAgent.ctx = installationScope.ctx;
  const requestId = '41ff3a72-cf54-4dcb-949c-509d87985f23';
  const binding = { request: { id: requestId }, job: { sessionId: installationAgent.id, state: 'running' }, project: { id: project.id, path: root } };
  let installed = 0;
  w.memory.installationSession = async id => id === installationAgent.id ? binding : undefined;
  w.memory.install = async (id,_signal,projectId) => { assert.equal(id,requestId); assert.equal(projectId,project.id); installed++; return {state:'completed'}; };
  await bridge.bind(installationAgent, signal);
  assert.deepEqual(registry.definitions(installationAgent).map(t => t.name), ['amr_memory_install']);
  const result = await registry.execute({ agent: installationAgent, signal, calls: [{type:'tool-call',id:'fixture-install',name:'amr_memory_install',arguments:JSON.stringify({request_id:requestId})}] });
  assert.equal(result.results[0].result.isError,false); assert.equal(installed,1);
  const denied = await registry.execute({ agent: other, signal, calls: [{type:'tool-call',id:'other-install',name:'amr_memory_install',arguments:JSON.stringify({request_id:requestId})}] });
  assert.equal(denied.results[0].result.isError,true); assert.equal(installed,1);
  const controllerDenied = await registry.execute({ agent: controller, signal, calls: [{type:'tool-call',id:'controller-install',name:'amr_memory_install',arguments:JSON.stringify({request_id:requestId})}] });
  assert.equal(controllerDenied.results[0].result.isError,true); assert.equal(installed,1);
  const hostFile = join(root,'host.mjs');
  await build({ entryPoints:['src/dsh.ts'],outfile:hostFile,bundle:true,platform:'node',format:'esm',packages:'external' });
  const { DshHost } = await import(pathToFileURL(hostFile));
  // Rotation creates the next native Agent before publishing it as the active controller.
  const nextController = { id:'next-controller', model:{select() {}} };
  const nextScope = createScope(ctx, nextController); nextController.ctx = nextScope.ctx;
  const rotationHost = new DshHost({
    on(){}, llm:{resolveCallConfig:async selection=>selection},
    agents:{get:id=>id===nextController.id ? nextController : undefined},
    sessionController:{agents:{resolveAgent:async()=>({agent:nextController})},rename:async()=>{}},
  },root,resolve('.'));
  rotationHost.memoryTools = bridge;
  await rotationHost.ensureControllerSession({provider:'fixture',model:'fixture'},nextController.id,async()=>{});
  assert.deepEqual(await resolved(nextController), [], 'future controller must not expose tools before handoff');
  const pendingWiki = registry.definitions(nextController).find(tool => tool.name === 'mcp__amr-memory-wiki__query');
  await assert.rejects(pendingWiki.execute({tool:'tools/list'}, {agent:nextController,signal}), /当前主控/);
  assert.deepEqual((await resolved(controller)).sort(), ['mcp__amr-memory-skills__query','mcp__amr-memory-wiki__query']);
  w.controller.project.chatSessionId = nextController.id;
  assert.deepEqual((await resolved(nextController)).sort(), ['mcp__amr-memory-skills__query','mcp__amr-memory-wiki__query'],
    'first model request of the new active controller must contain both query tools');
  assert.deepEqual(await resolved(controller), [], 'old controller loses tools at handoff');
  await assert.rejects(wikiQuery.execute({tool:'tools/list'}, {agent:controller,signal}), /当前主控/);
  w.s.account.username = 'changed';
  assert.deepEqual(await resolved(nextController), [], 'changing account revokes pending registrations');
  w.s.account.username = 'tester';
  assert.deepEqual(await resolved(other), ['bash'], 'external Agents remain unchanged');
  // Reproduce desktop boot with the controller restored while synchronization is paused.
  bridge.remove(nextController.id);
  w.s.paused = true;
  await rotationHost.ensureControllerSession({provider:'fixture',model:'fixture'},nextController.id,async()=>{});
  await bridge.bind(nextController,signal); // host.ready refreshes live agents before synchronization resumes
  assert.deepEqual(await resolved(nextController),[]);
  w.s.paused = false;
  assert.deepEqual((await resolved(nextController)).sort(), ['mcp__amr-memory-skills__query','mcp__amr-memory-wiki__query'],
    'first request after resuming a paused desktop must expose both controller tools before pre-step');
  w.s.paused = true;
  const pausedQuery=registry.definitions(nextController).find(tool=>tool.name==='mcp__amr-memory-wiki__query');
  await assert.rejects(pausedQuery.execute({tool:'tools/list'}, {agent:nextController,signal}),/当前主控/);
  assert.deepEqual(await resolved(nextController),[]);
  w.s.paused = false;
  await nextScope.dispose();
  await rotationHost.dispose();

  const createCalls = [], prompts = [], models = [], host = new DshHost({on(){},llm:{resolveCallConfig:async selection=>selection},
    agents:{get:id=>id === installationAgent.id ? {...installationAgent,model:{select:value=>models.push(value)}} : undefined},
    workingDirectory:{ensure:async()=>root},sessionController:{create:async input=>{createCalls.push(input);return {sessionId:input.sessionId};},prompt:async input=>{prompts.push(input);}}},root,resolve('.'));
  host.memoryTools = bridge;
  await host.memoryInstallConversation({provider:'fixture',model:'no-model-call'}, {id:project.id,name:project.name,path:root,workspaceId:'target-workspace'}, installationAgent.id,'fixture installation context',requestId,signal);
  assert.equal(await host.codex.enabled(installationAgent.id), false);
  const {readFile} = await import('node:fs/promises');
  assert.deepEqual(JSON.parse(await readFile(join(root,'harness-sessions',installationAgent.id+'.json'),'utf8')), {harness:'dsh'});
  assert.deepEqual(createCalls,[{workspaceId:'target-workspace',sessionId:installationAgent.id}]);
  assert.equal(prompts.length,1); assert.equal(prompts[0].sessionId,installationAgent.id); assert.equal(prompts[0].content[0].text,'fixture installation context');
  assert.equal(models[0].model,'no-model-call');
  await installationScope.dispose();
  bridge.dispose();
  assert.equal(registry.definitions(controller).length, 0);
  await Promise.all(scopes.map(scope => scope.dispose()));
  console.log('PASS: installed DSH scoped tools, isolated installation executor, mocked project conversation creation, native skills, owner/directory isolation; no real model or profile');
} finally { await rm(root, { recursive: true, force: true }); }
