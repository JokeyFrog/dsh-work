// Explicit live acceptance entry: real personal HTTP access, isolated local project, no contacts or cloud tasks.
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { homedir } from 'node:os';
import { memoryResource } from '../src/memory-resources.js';
import { Store } from '../src/store.js';
import { Cloud } from '../src/cloud.js';
import { Workbench } from '../src/workbench.js';
import { createHandler } from '../src/http.js';
import type { Host } from '../src/types.js';
if (process.env.MEMORY_LIVE_ACCEPTANCE !== '1') throw Error('Set MEMORY_LIVE_ACCEPTANCE=1 for authorized live acceptance');
const root = resolve('.runtime/memory-center/live-acceptance');
const project = join(root, 'project'); await mkdir(join(project, '.git'), { recursive: true });
const cloud = new Cloud(join(homedir(), '.dsh/hikwork')); await cloud.load();
const identity = await cloud.request('/auth/me');
if (identity.auth_source !== 'robot-sso' || !identity.is_active) throw Error('A real active OA identity is required');
let w: Workbench;
const host: Host = { available: true, projects: async () => [{ id: 'live-isolated-workspace', name: '记忆中心隔离验收', path: project }],
  models: async () => [], openWorkspace: async () => 'live-isolated-workspace', triage: async () => [], start: async () => '', observe: async () => ({ state: 'unknown' }),
  memoryInstallConversation: async () => { throw Error('Real conversations are disabled in read-only acceptance'); },
};
w = new Workbench(new Store(root), { call: async () => ({}), login: async () => {}, logout: async () => {}, importToken: async () => {} }, host, cloud, resolve('.'));
await w.init();
w.s.account = { username: identity.username, network: 'blue', status: 'verified' };
w.bots.authenticated = () => true; // Synthetic host login only; all center identity and resource calls remain real.
const assistant = { name: '隔离验收', provider: 'acceptance', model: 'no-model-call', path: project, workspaceId: 'acceptance-assistant' };
w.s.projects = [{ id: 'live-project', createdAt: Date.now(), memory: '', name: '记忆中心隔离验收', target: { kind: 'local', name: '记忆中心隔离验收', workspaceId: 'live-isolated-workspace', path: project }, assistant, policies: [], botMessages: [] },
  { id: 'live-controller', createdAt: Date.now(), memory: '', name: '主控隔离验收', target: { kind: 'local', name: '主控隔离验收', workspaceId: 'acceptance-controller', path: root }, assistant,
    chatSessionId: 'acceptance-controller', policies: [], botMessages: [], controller: { enabled: true } as any }];
await w.memory.connect();
const catalog = await w.memory.catalog();
const wiki = await memoryResource(w.memory, { action: 'knowledge/catalog' });
const services = await memoryResource(w.memory, { action: 'mcp/services' });
const files = await memoryResource(w.memory, { action: 'files/list' });
let pages = 0, documentRead = false, fullTree = 0;
if (wiki.items?.length) {
  fullTree = (await memoryResource(w.memory, { action: 'knowledge/tree', wikiId: wiki.items[0].id })).items.length;
  const list = await memoryResource(w.memory, { action: 'knowledge/pages', wikiId: wiki.items[0].id }); pages = list.total;
  if (list.items?.length) { const doc = await memoryResource(w.memory, { action: 'knowledge/read', wikiId: wiki.items[0].id, path: list.items[0].path }); documentRead = typeof doc.content === 'string'; }
}
if (catalog.skills.length) await memoryResource(w.memory, { action: 'skills/content', id: catalog.skills[0].id });
const report = { identity: identity.username, knowledgeCatalogRead: Boolean(wiki), pages, fullTree, documentRead, skills: catalog.skills.length,
  mcps: services.items.length, files: files.page.total, conversations: 'NOT RUN: explicit user confirmation required' };
await import('node:fs/promises').then(fs => fs.writeFile(join(root, 'report.json'), JSON.stringify(report, null, 2), { mode: 0o600 }));
console.log(JSON.stringify(report));
const handler = createHandler(w, resolve('.'));
const server = createServer((req, res) => {
  if (req.url === '/memory-live-info') { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ mode: 'isolated-live-memory', base: w.memory.base })); return; }
  void handler(req, res);
});
server.listen(Number(process.env.MEMORY_LIVE_PORT || 4338), '127.0.0.1', () => console.log('Live memory acceptance preview listening on loopback'));
