import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import type { InstallRequest, MemoryCenter } from './memory-center.js';

export async function projectPath(root: string, part: string) {
  const base = await realpath(root), destination = resolve(base, part);
  if (relative(base, destination).startsWith('..') || !relative(base, destination) || part.includes('\\')) throw Error('安装路径无效');
  let current = base;
  for (const segment of relative(base, destination).split(sep)) {
    current = join(current, segment);
    try { if ((await lstat(current)).isSymbolicLink()) throw Object.assign(Error('安装路径包含符号链接，请先核对项目配置'), { code: 'memory_project_symlink' }); }
    catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  }
  return destination;
}
async function exists(path: string) { try { await lstat(path); return true; } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false; throw e; } }
async function fileInventory(root: string, prefix = ''): Promise<string[]> {
  const result: string[] = [];
  for (const entry of await readdir(join(root, prefix), { withFileTypes: true })) {
    const path = prefix ? prefix + '/' + entry.name : entry.name;
    if (entry.isSymbolicLink() || !entry.isDirectory() && !entry.isFile()) throw Error('已有技能包含特殊文件，保留原内容');
    if (entry.isDirectory()) result.push(...await fileInventory(root, path)); else result.push(path);
  }
  return result.sort();
}
export async function placeSkill(root: string, pkg: any, signal: AbortSignal) {
  if (!pkg || typeof pkg.name !== 'string' || !pkg.name || pkg.name.length > 256 || !Array.isArray(pkg.files) || !pkg.files.length || pkg.files.length > 512
    || pkg.files_count !== undefined && pkg.files_count !== pkg.files.length)
    throw Error('技能包格式无效');
  const files = new Map<string, Buffer>(); let bytes = 0;
  for (const file of pkg.files) {
    if (!file || typeof file.path !== 'string' || !file.path || file.path.length > 500 || file.path.startsWith('/')
      || file.path.split('/').some((p: string) => !p || p === '.' || p === '..') || /[\\\x00-\x1f:]/.test(file.path)
      || files.has(file.path.toLowerCase()) || typeof file.content !== 'string' || !['utf-8', 'base64'].includes(file.encoding)) throw Error('技能包包含无效文件');
    if (file.encoding === 'base64' && (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(file.content))) throw Error('技能二进制编码无效');
    const data = Buffer.from(file.content, file.encoding === 'base64' ? 'base64' : 'utf8');
    bytes += data.length; if (bytes > 100 * 1024 * 1024) throw Error('技能包超过 100 MiB');
    files.set(file.path.toLowerCase(), data);
  }
  if (!pkg.files.some((f: any) => f.path === 'SKILL.md')) throw Error('技能包缺少 SKILL.md');
  const genericDir = pkg.install_targets?.agents || '.agents/skills/' + pkg.name.toLowerCase().replace(/[^a-z0-9_-]+/g, '-');
  if (typeof genericDir !== 'string' || !/^\.agents\/skills\/[a-z0-9_-]{1,100}$/.test(genericDir)) throw Error('技能目录无效');
  const checkExisting = async (directory: string) => {
    const actual = await fileInventory(directory);
    if (actual.length !== pkg.files.length || !(await Promise.all(pkg.files.map(async (f: any) => {
      try { return (await readFile(join(directory, f.path))).equals(files.get(f.path.toLowerCase())!); } catch { return false; }
    }))).every(Boolean)) throw Error('已有同名技能内容不同，已保留原文件；请在项目核对后更新');
    return { status: 'already_installed', path: directory };
  };
  let generic: string | undefined;
  try { generic = await projectPath(root, genericDir); }
  catch (error) {
    if ((error as { code?: string }).code !== 'memory_project_symlink') throw error;
    if (await exists(join(root, genericDir))) throw Error('项目已有同名共享技能，已保留原链接和版本');
  }
  if (generic && await exists(generic)) return checkExisting(generic);
  // DSH reads this native project root without touching shared Home or generic client roots.
  const relativeDir = genericDir.replace(/^\.agents\//, '.dsh/');
  const destination = await projectPath(root, relativeDir);
  if (await exists(destination)) return checkExisting(destination);
  signal.throwIfAborted(); await mkdir(dirname(destination), { recursive: true });
  const stage = join(dirname(destination), '.memory-install-' + randomUUID());
  await mkdir(stage, { mode: 0o700 });
  try {
    for (const f of pkg.files) { signal.throwIfAborted(); const path = join(stage, f.path); await mkdir(dirname(path), { recursive: true });
      await writeFile(path, files.get(f.path.toLowerCase())!, { mode: f.path.endsWith('.sh') || f.path.startsWith('scripts/') ? 0o700 : 0o600 }); }
    signal.throwIfAborted(); await projectPath(root, relativeDir);
    if (await exists(destination)) throw Error('技能目录已由其他操作创建，请重新核对');
    await rename(stage, destination);
    return { status: 'installed', path: destination };
  } finally { await rm(stage, { recursive: true, force: true }); }
}
export async function loadSkillPackage(center: MemoryCenter, id: string, signal: AbortSignal) {
  await center.call('/skill-mcp', 'skill_read', { skill: id }, signal);
  let pkg = await center.call('/skill-mcp', 'skill_install', { skill: id }, signal);
  if (pkg.download) {
    const ticket = pkg.download, url = new URL(ticket.url);
    if (url.origin !== new URL(center.base).origin || !/^\/skill-mcp\/download\/[A-Za-z0-9_-]{43}$/.test(url.pathname)
      || url.search || url.hash || url.username || url.password || !/^[a-f0-9]{64}$/.test(ticket.sha256)
      || !Number.isSafeInteger(ticket.bytes) || ticket.bytes < 1 || ticket.bytes > 140 * 1024 * 1024) throw Error('技能下载凭据无效');
    const response = await fetch(url, { redirect: 'error', signal });
    if (!response.ok || !response.body) throw Error('技能下载失败');
    const chunks: Buffer[] = []; let size = 0;
    for await (const data of response.body as any) { size += data.length; if (size > ticket.bytes) throw Error('技能下载大小不符'); chunks.push(Buffer.from(data)); }
    const data = Buffer.concat(chunks);
    if (data.length !== ticket.bytes || createHash('sha256').update(data).digest('hex') !== ticket.sha256) throw Error('技能下载校验失败');
    pkg = JSON.parse(data.toString('utf8'));
  }
  return pkg;
}
export type InstalledService = {id: string; alias: string; url: string};

export function serviceFromPlan(plan: any, id: string, base: string): InstalledService | undefined {
  const entry = plan.items?.find((item: any) => item.id === id);
  if (!entry?.installable || !['ready', 'already_installed'].includes(entry.status)) return;
  const url = new URL(entry.url);
  if (url.origin !== new URL(base).origin || url.username || url.password || url.search || url.hash || typeof entry.alias !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(entry.alias))
    throw Error('MCP 地址或别名无效');
  return {id, alias: entry.alias, url: url.href};
}
export async function installMemoryResources(center: MemoryCenter, request: InstallRequest, signal: AbortSignal, progress?: (results: any[]) => Promise<void>) {
  const results: any[] = [];
  const current = async (project: InstallRequest['projects'][number]) => {
    signal.throwIfAborted(); center.w.requireLogin();
    const p = center.w.s.projects.find(p => p.id === project.id);
    if (center.w.s.account?.username !== request.owner || !p || p.target.kind !== 'local' || p.target.path !== project.path
      || p.target.workspaceId !== project.workspaceId || !(await center.w.localProjects()).some(p => p.id === project.workspaceId && p.path === project.path))
      throw Error('项目或当前账号已变化，安装已停止');
  };
  for (const project of request.projects) {
    for (const id of request.skillIds) {
      try { await current(project); const pkg = await loadSkillPackage(center, id, signal); await current(project);
        results.push({ projectId: project.id, kind: 'skill', id, ...await placeSkill(project.path, pkg, signal), activation: 'next_turn' });
      } catch (e) { results.push({ projectId: project.id, kind: 'skill', id, status: 'failed', error: e instanceof Error ? e.message : '安装失败' }); }
      request.results = [...results]; await progress?.([...results]); await center.save();
    }
    if (request.mcpIds.length) {
      try {
        await current(project);
        const plan = await center.call('/skill-mcp', 'mcp_install_plan', { service_ids: request.mcpIds }, signal);
        const file = await projectPath(project.path, '.dsh/memory-center.json');
        let config: any = { version: 1, servers: [] };
        if (await exists(file)) { config = JSON.parse(await readFile(file, 'utf8')); if (config.version !== 1 || !Array.isArray(config.servers)) throw Error('已有记忆中心配置格式无效'); }
        const committed: any[] = [];
        for (const id of request.mcpIds) {
          const item = serviceFromPlan(plan, id, center.base);
          if (!item) { results.push({ projectId: project.id, kind: 'mcp', id, status: 'failed', error: '服务当前不可自动接入' }); continue; }
          const existing = config.servers.find((s: any) => s.id === id || s.alias === item.alias);
          if (existing && (existing.id !== id || existing.url !== item.url || existing.alias !== item.alias)) { results.push({ projectId: project.id, kind: 'mcp', id, status: 'failed', error: '已有服务配置冲突，已保留' }); continue; }
          if (!existing) { config.servers.push({ id, alias: item.alias, url: item.url, credential: 'memory-center/current-oa-user' }); }
          committed.push({ projectId: project.id, kind: 'mcp', ...item, status: existing ? 'already_installed' : 'installed', path: file, activation: 'pending' });
        }
        await current(project); await projectPath(project.path, '.dsh/memory-center.json');
        await mkdir(dirname(file), { recursive: true });
        const temp = file + '.' + randomUUID() + '.tmp'; await writeFile(temp, JSON.stringify(config, null, 2) + '\n', { mode: 0o600 }); await rename(temp, file);
        results.push(...committed);
        for (const result of committed) {
          const server = config.servers.find((s: any) => s.id === result.id);
          try { const discovery = await center.rpc(new URL(server.url).pathname as '/mcp', 'tools/list', {}, signal);
            if (!Array.isArray(discovery.tools)) throw Error('服务未返回工具目录');
            result.connection = 'verified'; result.tools = discovery.tools.length; result.activation = 'next_turn';
          } catch { result.connection = 'failed'; result.activation = 'pending'; result.error = '配置已保存，服务连接尚未验证通过'; }
        }
      } catch (e) { for (const id of request.mcpIds) results.push({ projectId: project.id, kind: 'mcp', id, status: 'failed', error: e instanceof Error ? e.message : '安装失败' }); }
      request.results = [...results]; await progress?.([...results]); await center.save();
    }
  }
  return results;
}
