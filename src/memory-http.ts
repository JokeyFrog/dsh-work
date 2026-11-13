import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Workbench } from './workbench.js';
import { MEMORY_PREFIX } from './memory-center.js';
import { z } from 'zod';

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
  if (!read && route === 'memory/prepare') return w.memory.prepare(input);
  if (!read && route === 'memory/submit') {
    const { id } = z.object({ id: z.string().uuid() }).strict().parse(input);
    const request = (await w.memory.history()).find(r => r.id === id && r.owner === w.s.account!.username);
    const controller = w.controller.project;
    if (!request || !controller?.chatSessionId || !controller.controller?.enabled || w.s.paused) throw Error('请先启用主控 Agent');
    if (!w.host.controllerInstall) throw Error('当前宿主不支持主控安装');
    if (!request.submittedAt) {
      request.submittedAt = Date.now(); await w.memory.save();
      void w.host.controllerInstall(controller.assistant, controller.chatSessionId, request.command, request.id, w.controllerSignal)
        .catch(async () => { request.dispatchError = '主控接收结果未确认，请在原对话核对后继续'; await w.memory.save(); });
    }
    return { sessionId: controller.chatSessionId, command: request.command, id: request.id };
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
    || !/^\/(?:$|assets\/|api\/v1\/|file-transfer\/|preview\/|download\/|favicon\.)/.test(part) || part.includes('..') || part.includes('\\')) throw Error('记忆中心页面路径无效');
  if (!['GET', 'HEAD'].includes(req.method!)) {
    const origin = req.headers.origin;
    if (!origin || new URL(origin).host !== req.headers.host) throw Error('记忆中心操作必须来自当前工作台');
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
    if (!type.includes('application/json')) text = text.replace(/(["'`(])\/(assets\/)/g, '$1' + MEMORY_PREFIX + '/$2');
    if (type.includes('text/html')) {
      const bridge = `(()=>{const prefix=${JSON.stringify(MEMORY_PREFIX)},upstream=${JSON.stringify(w.memory.base)};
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
