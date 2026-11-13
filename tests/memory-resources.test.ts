import test from 'node:test';
import assert from 'node:assert/strict';
import { memoryResource } from '../src/memory-resources.js';
import type { MemoryCenter } from '../src/memory-center.js';
import { memoryRoute } from '../src/memory-http.js';

test('resource API permits explicit read actions and bounds pagination without accepting upstream URLs', async () => {
  const calls: any[] = [];
  const center = { panel: async (...args: any[]) => { calls.push(args); return { items: [] }; } } as unknown as MemoryCenter;
  await memoryResource(center, { action: 'knowledge/pages', wikiId: 'wiki-one', offset: 200 });
  assert.deepEqual(calls[0], ['/knowledge/git-wiki/list', { wiki_id: 'wiki-one', offset: 200, limit: 200 }]);
  await memoryResource(center, { action: 'skills/content', id: 'repository:demo' });
  assert.deepEqual(calls[1], ['/skillhub/skills/repository%3Ademo/content']);
  for (const input of [{ action: 'knowledge/delete', wikiId: 'wiki-one' }, { action: 'knowledge/pages', wikiId: 'wiki-one', offset: -1 },
    { action: 'mcp/services', url: 'http://attacker.test' }, { action: 'files/list', query: 'x'.repeat(181) }])
    await assert.rejects(memoryResource(center, input));
  assert.equal(calls.length, 2);
});
test('resource response strips platform credential examples, internal storage paths and admin secrets', async () => {
  const center = { panel: async (path: string) => path.startsWith('/mcp') ? { items: [{ id: 'service', name: 'Demo', description: 'Read', category: 'custom', status: 'active',
    transport: 'http', entrypoint: '/mcp', tags: [], tools: [], configs: { token: 'hidden' } }] } : {
      files: [{ id: 'file', name: 'demo.txt', size: 1, state: 'ready', created_at: 'now', file_type: 'text', sha256: 'hash', token: 'hidden' }],
      nodes: [{ id: 'node', name: 'Storage', role: 'primary', state: 'ready', directory: '/private', username: 'root', password: 'hidden' }], jobs: [{ credential: 'hidden' }],
    } } as unknown as MemoryCenter;
  const services = await memoryResource(center, { action: 'mcp/services' });
  const files = await memoryResource(center, { action: 'files/list' });
  assert.doesNotMatch(JSON.stringify([services, files]), /hidden|private|root|configs|password/);
});
test('UI install route hands directly to project conversation queue, without a primary controller', async () => {
  let input: unknown, key: string | undefined;
  const w = { memory: { enqueue: async (selection: unknown, id: string) => { input = selection; key = id; return { id: 'request', jobs: [] }; } } } as any;
  const body = { requestId: '00000000-0000-4000-8000-000000000000', projectIds: ['p'], skillIds: ['s'], mcpIds: [] };
  await memoryRoute(w, 'memory/install', false, body);
  assert.deepEqual(input, { projectIds: ['p'], skillIds: ['s'], mcpIds: [] }); assert.equal(key, body.requestId);
});
