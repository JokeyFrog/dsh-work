import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod/v3';
import { MemoryCenter } from '../src/memory-center.js';
import type { Workbench } from '../src/workbench.js';

test('project MCP connections initialize, carry session identity and close stateful sessions', async t => {
  const sessions = new Map<string, StreamableHTTPServerTransport>(); let initialized = 0, invocations = 0;
  const http = createServer(async (req, res) => {
    try {
      const body = req.method === 'POST' ? JSON.parse(await new Promise<string>((resolve, reject) => {
        let text = ''; req.on('data', chunk => text += chunk); req.on('end', () => resolve(text)); req.on('error', reject);
      })) : undefined;
      let transport = sessions.get(String(req.headers['mcp-session-id'] || ''));
      if (!transport && body?.method === 'initialize') {
        const mcp = new McpServer({ name: 'stateful-memory-fixture', version: '1.0.0' });
        mcp.registerTool('echo', { description: 'Echo fixture input', inputSchema: { value: z.string() } }, async args => {
          invocations++; return { content: [{ type: 'text', text: JSON.stringify({ value: args.value }) }] };
        });
        transport = new StreamableHTTPServerTransport({ sessionIdGenerator: randomUUID, enableJsonResponse: true,
          onsessioninitialized: id => { sessions.set(id, transport!); initialized++; }, onsessionclosed: id => { sessions.delete(id); } });
        await mcp.connect(transport);
      }
      if (!transport) { res.writeHead(400, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Session initialization required' } })); return; }
      await transport.handleRequest(req, res, body);
    } catch { res.writeHead(500); res.end(); }
  });
  await new Promise<void>(resolve => http.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await Promise.all([...sessions.values()].map(transport => transport.close())); await new Promise<void>(resolve => http.close(() => resolve())); });
  const address = http.address() as { port: number }, base = 'http://127.0.0.1:' + address.port;
  const w = { s: { account: { username: 'tester' } }, requireLogin() {} } as unknown as Workbench;
  const center = new MemoryCenter(w, base);
  center.connect = async () => ({ username: 'tester', token: 'fixture-personal-key', cookie: 'fixture-session', expiresAt: Date.now() + 3600000 });
  const bare = await fetch(base + '/mcp', { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
  assert.equal(bare.status, 400);
  const tools = await center.rpc('/mcp', 'tools/list', {}); assert.equal(tools.tools[0].name, 'echo');
  assert.deepEqual(await center.call('/mcp', 'echo', { value: 'project-specific' }), { value: 'project-specific' });
  assert.equal(initialized, 2); assert.equal(invocations, 1); assert.equal(sessions.size, 0);
});
