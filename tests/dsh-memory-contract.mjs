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
const { createScope } = await load('dsh-scope');
await mkdir('.runtime/memory-center', { recursive: true });
const root = await mkdtemp(resolve('.runtime/memory-center/sdk-'));
try {
  const bundle = join(root, 'bridge.mjs');
  await build({ entryPoints: ['src/memory-tools.ts'], outfile: bundle, bundle: true, platform: 'node', format: 'esm', packages: 'external' });
  const { MemoryTools } = await import(pathToFileURL(bundle));
  const ctx = new Context(); ctx.provide('systemPrompt', { tools() {} });
  const registry = new ToolsService(ctx);
  ctx.tools.register({ name: 'bash', description: 'fixture global executor', parameters: { type: 'object', properties: {} },
    output: { schema: { type: 'string' }, render: (_, value) => [{ type: 'text', text: value }] }, execute: async () => 'fixture' });
  const controller = { id: 'controller' }, projectAgent = { id: 'project' }, other = { id: 'other' };
  const scopes = [controller, projectAgent, other].map(agent => { const scope = createScope(ctx, agent); agent.ctx = scope.ctx; return scope; });
  controller.ctx.tools.restrict({ allow: [] });
  await mkdir(join(root, '.dsh'));
  await writeFile(join(root, '.dsh/memory-center.json'), JSON.stringify({ version: 1, servers: [{ id: 'query', alias: 'query', url: 'http://memory.test/query-mcp' }] }));
  let directory = root;
  const project = { id: 'project-one', name: '测试项目', target: { kind: 'local', path: root, workspaceId: 'workspace' } };
  const w = { s: { account: { username: 'tester' }, paused: false, projects: [project] }, controller: { project: { chatSessionId: controller.id } },
    memory: { base: 'http://memory.test', catalog: async () => ({ skills: [], mcps: [] }), rpc: async () => ({ tools: [{ name: 'query' }] }) } };
  const bridge = new MemoryTools(w, { workingDirectory: { ensure: async () => directory } });
  const signal = new AbortController().signal;
  await bridge.bind(controller, signal); await bridge.bind(projectAgent, signal);
  const main = registry.definitions(controller), projectTools = registry.definitions(projectAgent);
  assert.equal(main.length, 5); assert.ok(main.every(tool => tool.name !== 'bash'));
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
  bridge.dispose();
  assert.equal(registry.definitions(controller).length, 0);
  await Promise.all(scopes.map(scope => scope.dispose()));
  console.log('PASS: installed DSH scoped registry, controller global-tool restriction, project isolation, directory recheck and disposal');
} finally { await rm(root, { recursive: true, force: true }); }
