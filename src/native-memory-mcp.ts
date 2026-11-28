import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

export type NativeMemoryService = {
  name: string;
  binding: string;
  toolTimeoutSeconds?: number;
  rpc(method: 'tools/list' | 'tools/call', params: unknown, signal: AbortSignal): Promise<any>;
};

// A separate process credential confines MCP clients to this conversation's installed services.
export async function serveNativeMemory(services: NativeMemoryService[] | undefined, req: IncomingMessage,
  res: ServerResponse, lifetime: AbortSignal, token?: string) {
  const service = services?.find(s => req.url === '/mcp/' + s.name);
  if (!service || !token) { res.writeHead(404).end(); return; }
  const actual = Buffer.from(req.headers.authorization ?? '');
  const expected = Buffer.from('Bearer ' + token);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) { res.writeHead(403).end(); return; }
  if (req.method !== 'POST') { res.writeHead(405, { Allow: 'POST' }).end(); return; }
  const server = new Server({name: service.name, version: '1'}, {capabilities: {tools: {}}});
  const abort = new AbortController();
  const signal = AbortSignal.any([abort.signal, lifetime]);
  res.once('close', () => abort.abort());
  server.setRequestHandler(ListToolsRequestSchema, () => service.rpc('tools/list', {}, signal));
  server.setRequestHandler(CallToolRequestSchema, ({params}) => service.rpc('tools/call', { name: params.name, arguments: params.arguments ?? {} }, signal));
  try {
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true,
      maxRequestBodySize: 140 * 1024 * 1024 });
    await server.connect(transport);
    await transport.handleRequest(req, res);
  } catch {
    if (!res.headersSent) res.writeHead(502).end();
    else res.destroy();
  } finally { await server.close(); }
}
