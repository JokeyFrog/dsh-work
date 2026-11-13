import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { systemCredentialEntry } from './system-credential-store.js';
import type { Workbench } from './workbench.js';
import type { State } from './types.js';
import { installMemoryResources } from './memory-install.js';

export const MEMORY_BASE = 'http://10.43.104.178:32125';
export const MEMORY_PREFIX = '/amr-test-work/memory-ui';
export const memoryPaused = (state: Pick<State, 'paused' | 'authRecovery'>) => state.paused && !state.authRecovery;
export const selectionSchema = z.object({ projectIds: z.array(z.string().min(1)).min(1).max(50),
  skillIds: z.array(z.string().min(1).max(256)).max(100), mcpIds: z.array(z.string().min(1).max(256)).max(50) }).strict()
  .refine(v => v.skillIds.length + v.mcpIds.length > 0, '请选择技能或 MCP')
  .refine(v => [v.projectIds, v.skillIds, v.mcpIds].every(ids => new Set(ids).size === ids.length), '项目和资源不能重复');
export type InstallSelection = z.infer<typeof selectionSchema>;
export type InstallRequest = InstallSelection & { id: string; owner: string; createdAt: number; command: string;
  projects: { id: string; name: string; workspaceId: string; path: string }[];
  clientRequestId?: string; sessionId?: string; dispatchState?: 'queued' | 'sending' | 'accepted' | 'unknown';
  submittedAt?: number; dispatchError?: string; state: 'suggested' | 'queued' | 'running' | 'completed' | 'partial' | 'failed'; results?: unknown[] };
export interface MemoryAccess { username: string; token: string; cookie: string; expiresAt: number }
type Credential = { getPassword(): Promise<string | null>; setPassword(value: string): Promise<unknown> };
export class MemoryCenter {
  private pending?: Promise<MemoryAccess>;
  private access?: MemoryAccess;
  private requests = new Map<string, InstallRequest>();
  private writes = Promise.resolve();
  private loaded = false;
  private failure = '';
  private credentialStorage: 'system' | 'session' = 'system';
  private lastAttempt = 0;
  private dispatching = false;
  private installTail: Promise<unknown> = Promise.resolve();
  private enqueueTail: Promise<unknown> = Promise.resolve();
  private stopped = false;
  private dispatchTimer?: ReturnType<typeof setTimeout>;
  constructor(readonly w: Workbench, readonly base = MEMORY_BASE,
    private entry: (owner: string) => Credential = owner => systemCredentialEntry('amr-test-work.memory-center.v1', createHash('sha256').update(base + ':' + owner).digest('hex')),
    private credentialWaitMs = 1500) {}
  private async credential<T>(work: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false }> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        Promise.resolve().then(work).then(value => ({ ok: true as const, value })),
        new Promise<{ ok: false }>(resolve => { timer = setTimeout(() => resolve({ ok: false }), this.credentialWaitMs); }),
      ]);
    } catch { return { ok: false }; }
    finally { clearTimeout(timer); }
  }
  private owner() { this.w.requireLogin(); return this.w.s.account!.username; }
  private current(owner: string) { if (this.owner() !== owner) throw Error('账号已变化，请重新连接记忆中心'); }
  async connect(force = false): Promise<MemoryAccess> {
    const owner = this.owner();
    if (this.access?.username === owner && this.access.expiresAt > Date.now() + 60000 && !force) return this.access;
    if (this.pending) { await this.pending; return this.connect(false); }
    this.lastAttempt = Date.now();
    this.pending = (async () => {
      try {
        if (!force) {
          const read = await this.credential(() => this.entry(owner).getPassword());
          const stored = read.ok ? read.value : null;
          this.current(owner);
          if (stored) {
            const value = JSON.parse(stored) as MemoryAccess;
            if (value.username === owner && value.expiresAt > Date.now() + 60000 && value.token && value.cookie) { this.credentialStorage = 'system'; return this.access = value; }
          }
        }
        const proof = this.w.cloud.identityProof();
        const response = await fetch(this.base + '/api/v1/auth/dsh/connect', { method: 'POST', redirect: 'error',
          headers: { Authorization: `Bearer ${proof.token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: owner, auth_type: proof.auth }), signal: AbortSignal.timeout(20000) });
        if (!response.ok) throw Error(response.status === 404 ? '记忆中心尚未升级统一连接接口' : '记忆中心身份关联失败，请检查智能测试工作台连接');
        const value = await response.json() as Record<string, unknown>;
        const cookie = response.headers.getSetCookie().map(c => /^tdai_sso_session=([^;]+)/.exec(c)?.[1]).find(Boolean);
        if (value.username !== owner || typeof value.token !== 'string' || !/^mcp_personal_[A-Za-z0-9_-]{43}$/.test(value.token)
          || !cookie || typeof value.expires_at !== 'number') throw Error('记忆中心返回的身份不完整');
        this.current(owner);
        const access = { username: owner, token: value.token, cookie, expiresAt: value.expires_at };
        const saved = await this.credential(() => this.entry(owner).setPassword(JSON.stringify(access)));
        this.credentialStorage = saved.ok ? 'system' : 'session';
        this.current(owner); this.failure = ''; return this.access = access;
      } catch (error) { this.failure = error instanceof Error ? error.message : '记忆中心连接失败'; throw Error(this.failure); }
    })();
    try { return await this.pending; } finally { this.pending = undefined; }
  }
  async status() {
    const owner = this.owner();
    return { base: this.base, username: owner, credentialStorage: this.credentialStorage, connected: this.access?.username === owner && this.access.expiresAt > Date.now(),
      connecting: Boolean(this.pending), error: this.failure, lastAttempt: this.lastAttempt,
      defaults: [{ name: '知识库', endpoint: this.base + '/mcp' }, { name: '技能', endpoint: this.base + '/skill-mcp' }],
      requests: (await this.history()).filter(r => r.owner === owner) };
  }
  async rpc(path: '/mcp' | '/skill-mcp', method: string, params: unknown, signal?: AbortSignal, retried = false): Promise<any> {
    const access = await this.connect();
    const bounded = signal ? AbortSignal.any([signal, AbortSignal.timeout(60000)]) : AbortSignal.timeout(60000);
    let unauthorized = false;
    const transport = new StreamableHTTPClientTransport(new URL(this.base + path), {
      requestInit: { headers: { Authorization: `Bearer ${access.token}` }, redirect: 'error' },
      fetch: async (input, init) => {
        const response = await fetch(input, { ...init, redirect: 'error', signal: init?.signal ? AbortSignal.any([bounded, init.signal]) : bounded });
        const method = init?.method || (input instanceof Request ? input.method : 'GET');
        if (response.status === 401 && method.toUpperCase() === 'POST') unauthorized = true;
        if (!response.body) return response;
        const reader = response.body.getReader(); let bytes = 0;
        return new Response(new ReadableStream<Uint8Array>({
          async pull(controller) {
            const part = await reader.read();
            if (part.done) { controller.close(); return; }
            bytes += part.value.byteLength;
            if (bytes > 140 * 1024 * 1024) { await reader.cancel(); controller.error(Error('MCP response exceeds limit')); return; }
            controller.enqueue(part.value);
          }, cancel: reason => reader.cancel(reason),
        }), { status: response.status, statusText: response.statusText, headers: response.headers });
      },
    });
    const client = new Client({ name: 'amr-test-work', version: '0.2.0' });
    client.onerror = () => {}; // Provider diagnostics may contain credentials; public failures are sanitized below.
    let result: unknown, failure: unknown;
    try {
      await client.connect(transport, { signal: bounded, timeout: 20000 });
      if (method === 'tools/list') {
        const tools: unknown[] = [], seen = new Set<string>(), names = new Set<string>(); let cursor: string | undefined;
        do {
          const page = await client.listTools(cursor ? { cursor } : {}, { signal: bounded, timeout: 60000 });
          for (const tool of page.tools) { if (names.has(tool.name)) throw Error('工具目录包含重复名称'); names.add(tool.name); }
          tools.push(...page.tools); if (tools.length > 10000) throw Error('工具目录超过容量限制');
          cursor = page.nextCursor;
          if (cursor) { if (seen.has(cursor) || seen.size > 1000) throw Error('工具目录分页无效'); seen.add(cursor); }
        } while (cursor);
        result = { tools };
      } else if (method === 'tools/call') {
        const request = z.object({ name: z.string(), arguments: z.record(z.string(), z.unknown()).default({}) }).strict().parse(params);
        const called = await client.callTool(request, undefined, { signal: bounded, timeout: 60000 });
        if (called.isError) throw Error('工具执行失败');
        result = called;
      } else throw Error('不支持的 MCP 操作');
      this.current(access.username);
    } catch (error) { failure = error; }
    finally {
      if (transport.sessionId) await transport.terminateSession().catch(() => {});
      await client.close().catch(() => {});
    }
    if (failure) {
      if (unauthorized && !retried) { this.access = undefined; await this.connect(true); return this.rpc(path, method, params, signal, true); }
      if (bounded.aborted) throw Error('记忆中心 MCP 请求已取消或超时');
      throw Error('记忆中心 MCP 连接或工具执行失败，请在服务页核对状态');
    }
    return result;
  }
  async call(path: '/mcp' | '/skill-mcp', name: string, args: unknown, signal?: AbortSignal): Promise<any> {
    const result = await this.rpc(path, 'tools/call', { name, arguments: args }, signal);
    if (result.structuredContent) return result.structuredContent;
    const text = result.content?.filter((c: any) => c.type === 'text').map((c: any) => c.text).join('\n');
    if (!text) return result;
    try { return JSON.parse(text); } catch { return { text }; }
  }
  async catalog() {
    const [skills, mcps] = await Promise.all([this.call('/skill-mcp', 'skill_list', {}), this.call('/skill-mcp', 'mcp_list_available', {})]);
    const resource = z.object({id:z.string().min(1).max(256),name:z.string().min(1).max(512),description:z.string().max(20000).optional().default('')}).passthrough();
    return { skills: z.array(resource).max(10000).parse(skills.skills ?? skills.items ?? []), mcps: z.array(resource.extend({installable:z.boolean()})).max(1000).parse(mcps.items ?? []) };
  }
  async history() {
    if (!this.loaded) {
      let recovered = false;
      try { for (const r of JSON.parse(await readFile(join(this.w.store.root, 'memory-installs.json'), 'utf8'))) {
        if (r.state === 'running' || r.state === 'queued' && ['sending', 'accepted'].includes(r.dispatchState)) {
          recovered = true; r.state = 'partial'; r.dispatchState = 'unknown'; r.dispatchError = '上次安装交接中断，请在原主控对话核对结果';
        }
        this.requests.set(r.id, r);
      } } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
      this.loaded = true; if (recovered) await this.save();
    }
    return [...this.requests.values()].sort((a, b) => b.createdAt - a.createdAt);
  }
  async save() {
    const snapshot = JSON.stringify([...this.requests.values()]);
    const write = this.writes.catch(() => {}).then(async () => {
      const file = join(this.w.store.root, 'memory-installs.json');
      await mkdir(this.w.store.root, { recursive: true, mode: 0o700 });
      await writeFile(file + '.tmp', snapshot, { mode: 0o600 }); await rename(file + '.tmp', file);
    }); this.writes = write; await write;
  }
  start() { this.stopped = false; this.scheduleDispatch(); }
  stop() { this.stopped = true; clearTimeout(this.dispatchTimer); }
  private scheduleDispatch() {
    clearTimeout(this.dispatchTimer);
    if (!this.stopped) { this.dispatchTimer = setTimeout(() => { void this.pump().catch(() => {}); }, 3000); this.dispatchTimer.unref?.(); }
  }
  enqueue(input: unknown, clientRequestId: string): Promise<InstallRequest> {
    const next = this.enqueueTail.catch(() => {}).then(() => this.enqueueNow(input, clientRequestId));
    this.enqueueTail = next; return next;
  }
  private async enqueueNow(input: unknown, clientRequestId: string) {
    const selection = selectionSchema.parse(input), owner = this.owner();
    const controller = this.w.controller.project;
    if (!controller?.controller?.enabled || !controller.chatSessionId || !this.w.host.controllerInstall) throw Error('请先启用主控 Agent，随后可直接在此安装');
    await this.history();
    const existing = [...this.requests.values()].find(r => r.owner === owner && r.clientRequestId === clientRequestId);
    if (existing) {
      if (!(['projectIds', 'skillIds', 'mcpIds'] as const).every(k => JSON.stringify([...existing[k]].sort()) === JSON.stringify([...selection[k]].sort()))) throw Error('安装请求编号已用于其他资源选择');
      return existing;
    }
    const request = await this.prepare(selection);
    request.clientRequestId = clientRequestId; request.state = 'queued'; request.dispatchState = 'queued'; request.submittedAt = Date.now();
    await this.save(); void this.pump().catch(() => {}); return request;
  }
  async pump() {
    if (this.stopped || this.dispatching || !this.w.s.account) return;
    this.dispatching = true;
    try {
      await this.history();
      const request = [...this.requests.values()].find(r => r.owner === this.w.s.account?.username && r.state === 'queued' && r.dispatchState === 'queued');
      if (!request) return;
      const controller = this.w.controller.project;
      if (!controller?.controller?.enabled || !controller.chatSessionId || memoryPaused(this.w.s) || !this.w.host.controllerInstall || this.w.host.controllerReady?.(controller.chatSessionId) === false) return;
      request.dispatchState = 'sending'; request.sessionId = controller.chatSessionId; await this.save();
      try {
        await this.w.host.controllerInstall(controller.assistant, controller.chatSessionId, request.command, request.id, this.w.controllerSignal, async () => {
          request.dispatchState = 'accepted'; await this.save();
        });
        if (request.state === 'queued') { request.state = 'partial'; request.dispatchError = '主控已收到安装请求，尚未取得完整安装回执，请查看原对话'; }
      } catch (error) {
        if (request.state === 'completed' || request.state === 'partial' || request.state === 'failed') {
          request.dispatchError = '安装回执已保存，主控对话结束异常；以逐项安装回执为准';
        } else if ((error as { code?: string }).code === 'memory_controller_busy') request.dispatchState = 'queued';
        else { request.dispatchState = 'unknown'; request.state = 'partial'; request.dispatchError = '主控交接结果尚未确认，请在原对话核对'; }
      }
      await this.save();
    } finally { this.dispatching = false; if ([...this.requests.values()].some(r => r.state === 'queued' && r.dispatchState === 'queued')) this.scheduleDispatch(); }
  }
  async prepare(input: unknown, human?: string) {
    const selection = selectionSchema.parse(input), owner = this.owner();
    const available = await this.w.localProjects();
    const projects = selection.projectIds.map(id => {
      const p = this.w.s.projects.find(p => p.id === id && !p.controller && p.target.kind === 'local');
      if (!p || p.target.kind !== 'local') throw Error('安装目标必须是本地项目');
      const target = p.target;
      if (!available.some(a => a.id === target.workspaceId && a.path === target.path)) throw Error('安装目标必须是当前关联且已打开的本地项目');
      return { id: p.id, name: p.name, workspaceId: p.target.workspaceId, path: p.target.path };
    });
    const catalog = await this.catalog(); this.current(owner);
    const skills = selection.skillIds.map(id => { const s = catalog.skills.find((s: any) => s.id === id); if (!s) throw Error('所选技能已不可用'); return s; });
    const mcps = selection.mcpIds.map(id => { const s = catalog.mcps.find((s: any) => s.id === id); if (!s?.installable) throw Error('所选 MCP 需要额外配置或当前不可用'); return s; });
    if (human && (!/安装|装入|接入/.test(human) || !projects.every(p => human.includes(p.name) || human.includes(p.id))
      || ![...skills, ...mcps].every(s => human.includes(s.name) || human.includes(s.id))))
      throw Error('请在主控对话明确安装项目和资源名称，或在记忆中心勾选后交给主控');
    await this.history();
    const id = randomUUID();
    const command = `请执行记忆中心安装请求 ${id}。在项目 ${projects.map(p => p.name).join('、')} 中安装${skills.length ? '技能 ' + skills.map((s: any) => s.name).join('、') : ''}${skills.length && mcps.length ? '，以及' : ''}${mcps.length ? ' MCP ' + mcps.map((s: any) => s.name).join('、') : ''}。保留已有配置，逐项反馈安装与生效状态。`;
    const request: InstallRequest = { ...selection, id, owner, createdAt: Date.now(), projects, command, state: 'suggested' };
    this.requests.set(id, request); await this.save(); return request;
  }
  install(id: string, signal: AbortSignal): Promise<InstallRequest> {
    const next = this.installTail.catch(() => {}).then(() => this.performInstall(id, signal)); this.installTail = next; return next;
  }
  private async performInstall(id: string, signal: AbortSignal) {
    await this.history(); const request = this.requests.get(id);
    if (!request || request.owner !== this.owner()) throw Error('安装请求不属于当前账号');
    if (!['suggested', 'queued'].includes(request.state)) return request;
    request.state = 'running'; await this.save();
    try { request.results = await installMemoryResources(this, request, signal);
      request.state = request.results.every((r: any) => r.status !== 'failed' && r.connection !== 'failed') ? 'completed' : 'partial';
    } catch (e) { request.state = 'failed'; request.results = [{ status: 'failed', error: e instanceof Error ? e.message : '安装失败' }]; }
    await this.save(); return request;
  }
}
