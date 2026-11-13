import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Workbench } from './workbench.js';
import { MEMORY_PREFIX } from './memory-center.js';
import { z } from 'zod';

async function soleUiTeam(w: Workbench, cookie: string): Promise<string | null> {
  try {
    const headers = { Cookie: `tdai_sso_session=${cookie}`, Origin: w.memory.base };
    const me = await fetch(w.memory.base + '/api/v1/auth/robot-simple/me', { headers, redirect: 'error', signal: AbortSignal.timeout(5000) });
    if (!me.ok) return null;
    const identity = await me.json() as any;
    if (identity.user?.username !== w.s.account?.username || typeof identity.user?.user_id !== 'string' || typeof identity.instance_id !== 'string') return null;
    const response = await fetch(w.memory.base + '/api/v1/meta/team/list', { method: 'POST', redirect: 'error',
      headers: { ...headers, 'Content-Type': 'application/json', 'X-Tdai-Service-Id': identity.instance_id },
      body: JSON.stringify({ user_id: identity.user.user_id, limit: 2, offset: 0 }), signal: AbortSignal.timeout(5000) });
    if (!response.ok) return null;
    const result = await response.json() as any;
    return result.code === 0 && result.data?.total === 1 && result.data.items?.length === 1 && typeof result.data.items[0].team_id === 'string' && /^[A-Za-z0-9_.:-]{1,128}$/.test(result.data.items[0].team_id)
      ? result.data.items[0].team_id : null;
  } catch { return null; }
}

export async function memoryRoute(w: Workbench, route: string, read: boolean, input: unknown) {
  if (!route.startsWith('memory/') && route !== 'platforms') return;
  if (read && route === 'platforms') return { platforms: [
    { id: 'workbench', name: '智能测试工作台', base: w.cloud.base || 'http://10.43.104.178:32083', connected: Boolean(w.cloud.base),
      username: w.s.account!.username, capabilities: ['云端项目', '云端 Agent', 'HikBot'] },
    { id: 'memory', name: '记忆中心', ...await w.memory.status(), capabilities: ['知识库', 'MCP', '技能', '文件服务'] },
  ] };
  if (read && route === 'memory/status') return w.memory.status();
  if (read && route === 'memory/catalog') return w.memory.catalog();
  if (!read && route === 'memory/connect') { const options = z.object({ force: z.boolean().default(false) }).strict().parse(input); await w.memory.connect(options.force); return w.memory.status(); }
  if (!read && route === 'memory/install') {
    const { requestId, ...selection } = z.object({ requestId: z.string().uuid(), projectIds: z.array(z.string()), skillIds: z.array(z.string()), mcpIds: z.array(z.string()) }).strict().parse(input);
    return w.memory.enqueue(selection, requestId);
  }
  throw Error('记忆中心操作不存在');
}

/** Reuse the complete upstream application under an authenticated owner-only route. Never forward DSH cookies or headers. */
export async function memoryProxy(w: Workbench, req: IncomingMessage, res: ServerResponse, url: URL) {
  if (!url.pathname.startsWith(MEMORY_PREFIX + '/')) return false;
  w.requireLogin();
  const access = await w.memory.connect();
  const part = url.pathname.slice(MEMORY_PREFIX.length);
  if (!['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method || '')
    || !/^\/(?:$|assets\/|logo\.png$|api\/v1\/|file-transfer\/|preview\/|download\/|favicon\.)/.test(part) || part.includes('..') || part.includes('\\')) throw Error('记忆中心页面路径无效');
  if (!['GET', 'HEAD'].includes(req.method!)) {
    const origin = req.headers.origin;
    if (!origin || origin !== 'dsh-app://app' && new URL(origin).host !== req.headers.host) throw Error('记忆中心操作必须来自当前工作台');
  }
  const target = new URL(part + url.search, w.memory.base);
  const headers: Record<string, string> = { Cookie: `tdai_sso_session=${access.cookie}`, Origin: w.memory.base };
  for (const name of ['content-type', 'accept', 'x-tdai-service-id', 'x-mcp-credential-request', 'range', 'upload-offset']) {
    const value = req.headers[name]; if (typeof value === 'string') headers[name] = value;
  }
  let body: Buffer | undefined;
  if (!['GET', 'HEAD'].includes(req.method!)) {
    const chunks: Buffer[] = []; let size = 0;
    for await (const chunk of req) { size += chunk.length; if (size > 140 * 1024 * 1024) throw Error('请求超过容量限制'); chunks.push(Buffer.from(chunk)); }
    body = Buffer.concat(chunks);
  }
  const invoke = () => fetch(target, { method: req.method, headers, ...(body ? { body: new Uint8Array(body) } : {}), redirect: 'manual', signal: AbortSignal.timeout(120000) });
  let response = await invoke();
  if (response.status === 401) { const renewed = await w.memory.connect(true); headers.Cookie = `tdai_sso_session=${renewed.cookie}`; response = await invoke(); }
  if (w.s.account?.username !== access.username) throw Error('当前账号已变化');
  res.statusCode = response.status;
  for (const name of ['content-type', 'content-disposition', 'content-range', 'accept-ranges']) {
    const value = response.headers.get(name); if (value) res.setHeader(name, value);
  }
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'self' data: blob:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'self'; object-src 'none'");
  const location = response.headers.get('location');
  if (location) { const redirect = new URL(location, target); if (redirect.origin !== new URL(w.memory.base).origin) throw Error('请在平台连接中重新认证');
    res.setHeader('Location', MEMORY_PREFIX + redirect.pathname + redirect.search + redirect.hash); }
  const type = response.headers.get('content-type') || '';
  if (req.method === 'HEAD') res.end();
  else if (/text\/html|javascript|text\/css|application\/json/.test(type)) {
    let text = await response.text();
    if (!type.includes('application/json')) text = text.replace(/(["'`(])\/(assets\/|logo\.png(?=["'`)?#]))/g, '$1' + MEMORY_PREFIX + '/$2');
    if (type.includes('javascript')) text = text.replace(/(["'`])\/api\/v1(?=["'`/])/g, '$1' + MEMORY_PREFIX + '/api/v1');
    if (type.includes('text/html')) {
      const preferredTeam = part === '/' ? await soleUiTeam(w, headers.Cookie.slice('tdai_sso_session='.length)) : null;
      if (w.s.account?.username !== access.username) throw Error('当前账号已变化');
      const bridge = `(()=>{const prefix=${JSON.stringify(MEMORY_PREFIX)},upstream=${JSON.stringify(w.memory.base)};
        const preferredTeam=${JSON.stringify(preferredTeam).replace(/</g, '\\u003c')},owner=${JSON.stringify(access.username).replace(/</g, '\\u003c')};
        try{const ownerKey='amr-test-work.memory-ui.owner.v1',teamKey='tdai-memory.activeTeam.v1';if(localStorage.getItem(ownerKey)!==owner)localStorage.removeItem(teamKey);localStorage.setItem(ownerKey,owner);if(preferredTeam)localStorage.setItem(teamKey,preferredTeam);}catch{}
        const map=value=>{const u=new URL(String(value),document.baseURI);if(u.origin===upstream||(u.origin===location.origin&&/^\\/(api\\/v1(?:\\/|$)|file-transfer\\/|preview\\/|download\\/)/.test(u.pathname)))return location.origin+prefix+u.pathname+u.search+u.hash;return u.href;};
        const nativeFetch=window.fetch.bind(window);window.fetch=(input,init)=>nativeFetch(input instanceof Request?new Request(map(input.url),input):map(input),init);
        const open=XMLHttpRequest.prototype.open;XMLHttpRequest.prototype.open=function(method,url,...args){return open.call(this,method,map(url),...args);};
        document.addEventListener('click',event=>{const a=event.target.closest?.('a[href]');if(a&&a.getAttribute('href')?.charAt(0)!=='#')a.href=map(a.href);},true);
      })();`;
      text = text.replace('<head>', '<head><base href="' + MEMORY_PREFIX + '/"><script>' + bridge + '</script>');
    }
    res.end(text);
  } else {
    if (response.body) for await (const chunk of response.body as any) { if (!res.write(chunk)) await new Promise<void>(resolve => res.once('drain', resolve)); }
    res.end();
  }
  return true;
}
