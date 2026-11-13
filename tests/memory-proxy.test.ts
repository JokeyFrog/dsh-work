import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { memoryProxy } from '../src/memory-http.js';
import type { Workbench } from '../src/workbench.js';

test('complete page proxy isolates host credentials, maps runtime requests and preserves MCP configuration addresses', async t => {
  const nativeFetch = fetch, forwarded: any[] = [];
  let teams = ['team-one'];
  const w = { requireLogin() {}, s: { account: { username: 'tester' } }, memory: { base: 'http://memory.test', connect: async () => ({ username: 'tester', cookie: 'center-session' }) } } as unknown as Workbench;
  t.mock.method(globalThis, 'fetch', async (url: any, init: any) => {
    forwarded.push({ url: String(url), ...init });
    if (String(url).endsWith('/auth/robot-simple/me')) return Response.json({ instance_id: 'instance-one', user: { username: 'tester', user_id: 'user-one' } });
    if (String(url).endsWith('/meta/team/list')) return Response.json({ code: 0, data: { total: teams.length, items: teams.map(team_id => ({team_id})) } });
    if (String(url).includes('/assets/')) return new Response('const BASE="/api/v1";const image=`/api/v1/files/foo/preview`;const logo="/logo.png";', { headers: { 'Content-Type': 'application/javascript' } });
    return String(url).includes('/api/v1/') ? Response.json({ endpoint: 'http://memory.test/skill-mcp' })
      : new Response('<html><head></head><body><script src="/assets/app.js"></script></body></html>', { headers: { 'Content-Type': 'text/html' } });
  });
  const server = createServer(async (req, res) => { try { await memoryProxy(w, req, res, new URL(req.url!, 'http://local.test')); }
    catch (e) { res.statusCode = 403; res.end((e as Error).message); } });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const address = server.address() as { port: number }, base = 'http://127.0.0.1:' + address.port;
  const page = await nativeFetch(base + '/amr-test-work/memory-ui/', { headers: { Cookie: 'dsh-secret=keep-private', Authorization: 'Bearer keep-private' } });
  const html = await page.text();
  assert.match(html, /memory-ui\/assets\/app.js/); assert.match(html, /window.fetch=/); assert.match(html, /XMLHttpRequest/); assert.match(html, /preferredTeam="team-one"/); assert.match(html, /memory-ui.owner.v1/);
  teams = ['team-one', 'team-two'];
  assert.match(await (await nativeFetch(base + '/amr-test-work/memory-ui/')).text(), /preferredTeam=null/);
  teams = ['</script><script>untrusted()</script>'];
  assert.match(await (await nativeFetch(base + '/amr-test-work/memory-ui/')).text(), /preferredTeam=null/);
  assert.equal(forwarded[0].headers.Cookie, 'tdai_sso_session=center-session');
  assert.equal(forwarded[0].headers.Authorization, undefined);
  assert.equal(page.headers.get('cache-control'), 'no-store'); assert.match(page.headers.get('content-security-policy')!, /frame-ancestors 'self'/);
  const script = await nativeFetch(base + '/amr-test-work/memory-ui/assets/app.js');
  const javascript = await script.text(); assert.match(javascript, /memory-ui\/api\/v1"/); assert.match(javascript, /memory-ui\/api\/v1\/files/); assert.match(javascript, /memory-ui\/logo\.png/);
  const metadata = await nativeFetch(base + '/amr-test-work/memory-ui/api/v1/mcp/services');
  assert.deepEqual(await metadata.json(), { endpoint: 'http://memory.test/skill-mcp' });
  const denied = await nativeFetch(base + '/amr-test-work/memory-ui/api/v1/test', { method: 'POST', body: '{}' }); assert.equal(denied.status, 403);
  const allowed = await nativeFetch(base + '/amr-test-work/memory-ui/api/v1/test', { method: 'POST', body: '{}', headers: { Origin: base, 'Content-Type': 'application/json' } });
  assert.equal(allowed.status, 200); assert.equal(forwarded.at(-1).headers.Origin, 'http://memory.test');
});
