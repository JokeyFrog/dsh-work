import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { systemCredentialEntry } from './system-credential-store.js';
import type { Workbench } from './workbench.js';
import { installMemoryResources } from './memory-install.js';

export const MEMORY_BASE = 'http://10.43.104.178:32125';
export const MEMORY_PREFIX = '/amr-test-work/memory-ui';
export const selectionSchema = z.object({ projectIds: z.array(z.string().min(1)).min(1).max(50),
  skillIds: z.array(z.string().min(1).max(256)).max(100), mcpIds: z.array(z.string().min(1).max(256)).max(50) }).strict()
  .refine(v => v.skillIds.length + v.mcpIds.length > 0, '请选择技能或 MCP')
  .refine(v => [v.projectIds, v.skillIds, v.mcpIds].every(ids => new Set(ids).size === ids.length), '项目和资源不能重复');
export type InstallSelection = z.infer<typeof selectionSchema>;
export type InstallRequest = InstallSelection & { id: string; owner: string; createdAt: number; command: string;
  projects: { id: string; name: string; workspaceId: string; path: string }[];
  submittedAt?: number; dispatchError?: string; state: 'suggested' | 'running' | 'completed' | 'partial' | 'failed'; results?: unknown[] };
export interface MemoryAccess { username: string; token: string; cookie: string; expiresAt: number }
type Credential = { getPassword(): Promise<string | null>; setPassword(value: string): Promise<unknown> };
export class MemoryCenter {
  private pending?: Promise<MemoryAccess>;
  private access?: MemoryAccess;
  private requests = new Map<string, InstallRequest>();
  private writes = Promise.resolve();
  private loaded = false;
  private failure = '';
  private lastAttempt = 0;
  constructor(readonly w: Workbench, readonly base = MEMORY_BASE,
    private entry: (owner: string) => Credential = owner => systemCredentialEntry('amr-test-work.memory-center.v1', createHash('sha256').update(base + ':' + owner).digest('hex'))) {}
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
          const stored = await this.entry(owner).getPassword();
          this.current(owner);
          if (stored) {
            const value = JSON.parse(stored) as MemoryAccess;
            if (value.username === owner && value.expiresAt > Date.now() + 60000 && value.token && value.cookie) return this.access = value;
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
        await this.entry(owner).setPassword(JSON.stringify(access));
        this.current(owner); this.failure = ''; return this.access = access;
      } catch (error) { this.failure = error instanceof Error ? error.message : '记忆中心连接失败'; throw Error(this.failure); }
    })();
    try { return await this.pending; } finally { this.pending = undefined; }
  }
  async status() {
    const owner = this.owner();
    return { base: this.base, username: owner, connected: this.access?.username === owner && this.access.expiresAt > Date.now(),
      connecting: Boolean(this.pending), error: this.failure, lastAttempt: this.lastAttempt,
      defaults: [{ name: '知识库', endpoint: this.base + '/mcp' }, { name: '技能', endpoint: this.base + '/skill-mcp' }],
      requests: (await this.history()).filter(r => r.owner === owner) };
  }
  async rpc(path: '/mcp' | '/skill-mcp', method: string, params: unknown, signal?: AbortSignal, retried = false): Promise<any> {
    const access = await this.connect();
    const response = await fetch(this.base + path, { method: 'POST', redirect: 'error',
      headers: { Authorization: `Bearer ${access.token}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: randomUUID(), method, params }),
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(60000)]) : AbortSignal.timeout(60000) });
    this.current(access.username);
    if (response.status === 401 && !retried) { this.access = undefined; await this.connect(true); return this.rpc(path, method, params, signal, true); }
    if (!response.ok) throw Error(`记忆中心 MCP 请求失败（${response.status}）`);
    if (!response.body) throw Error('记忆中心返回空响应');
    const chunks: Buffer[] = []; let bytes = 0;
    for await (const chunk of response.body as any) { bytes += chunk.length; if (bytes > 140 * 1024 * 1024) throw Error('记忆中心响应超过容量限制'); chunks.push(Buffer.from(chunk)); }
    const raw = Buffer.concat(chunks).toString('utf8');
    const messages = response.headers.get('content-type')?.includes('text/event-stream')
      ? raw.split(/\r?\n\r?\n/).flatMap(event => { const data = event.split(/\r?\n/).filter(l => l.startsWith('data:')).map(l => l.slice(5).trimStart()).join('\n'); return data ? [JSON.parse(data)] : []; })
      : [JSON.parse(raw)];
    const message = messages.find(m => m.result !== undefined || m.error);
    if (!message || message.error || message.result?.isError) throw Error('记忆中心工具执行失败，请在服务页核对状态');
    return message.result;
  }
  async call(path: '/mcp' | '/skill-mcp', name: string, args: unknown, signal?: AbortSignal): Promise<any> {
    const result = await this.rpc(path, 'tools/call', { name, arguments: args }, signal);
    if (result.structuredContent) return result.structuredContent;
    const text = result.content?.filter((c: any) => c.type === 'text').map((c: any) => c.text).join('\n');
    try { return JSON.parse(text); } catch { return { text: text || '' }; }
  }
  async catalog() {
    const [skills, mcps] = await Promise.all([this.call('/skill-mcp', 'skill_list', {}), this.call('/skill-mcp', 'mcp_list_available', {})]);
    return { skills: skills.skills ?? skills.items ?? [], mcps: mcps.items ?? [] };
  }
  async history() {
    if (!this.loaded) {
      try { for (const r of JSON.parse(await readFile(join(this.w.store.root, 'memory-installs.json'), 'utf8'))) {
        if (r.state === 'running') r.state = 'partial'; this.requests.set(r.id, r);
      } } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
      this.loaded = true;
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
  async install(id: string, signal: AbortSignal) {
    await this.history(); const request = this.requests.get(id);
    if (!request || request.owner !== this.owner()) throw Error('安装请求不属于当前账号');
    if (request.state !== 'suggested') return request;
    request.state = 'running'; await this.save();
    try { request.results = await installMemoryResources(this, request, signal);
      request.state = request.results.every((r: any) => r.status !== 'failed') ? 'completed' : 'partial';
    } catch (e) { request.state = 'failed'; request.results = [{ status: 'failed', error: e instanceof Error ? e.message : '安装失败' }]; }
    await this.save(); return request;
  }
}
