import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ServerResponse } from 'node:http';
import { z } from 'zod';
import type { Workbench } from './workbench.js';
import { builtHtml, preflightWechat } from './game-preflight.js';

const kits: Record<string,string> = { 'game-studio/starter.zip':'wechat-minigame.zip', 'game-studio/engine.zip':'studio-engine.zip', 'game-studio/collector.zip':'collector.zip', 'game-studio/voxel.zip':'voxel.zip' };
// Only build-owned demos can render. Downloaded project HTML never runs under the Work origin.
export async function studioExample(path: string, root: string, res: ServerResponse) {
  const demo = /^\/hikwork\/examples\/(collector|voxel)\.html$/.exec(path)?.[1];
  if (!demo) return false;
  try {
    const content = await readFile(join(root,'dist',`${demo}.html`));
    res.setHeader('Content-Type','text/html; charset=utf-8');
    res.setHeader('Content-Security-Policy',"sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'");
    res.end(content);
  } catch { res.writeHead(404); res.end(); }
  return true;
}
export async function studioDownload(w: Workbench, root: string, route: string, res: ServerResponse) {
  const name = Object.hasOwn(kits,route) ? kits[route] : undefined;
  if (!name) return false;
  w.requireLogin();
  const bytes = await readFile(join(root,'dist',name)).catch(()=>{throw Error('工具包未构建，请先运行插件构建。');});
  res.setHeader('Content-Type','application/zip');
  res.setHeader('Content-Disposition',`attachment; filename="${name}"`);
  res.end(bytes);
  return true;
}
export async function studioOperation(w: Workbench, route: string, readInput: ()=>Promise<unknown>) {
  if (route !== 'game-studio/preflight' && route !== 'game-studio/playable') return;
  const {projectId} = z.object({projectId:z.string().trim().min(1).max(200)}).strict().parse(await readInput());
  const owner = w.s.account, project = w.s.projects.find(p=>p.id === projectId && !p.controller);
  if (!owner || project?.target.kind !== 'local') throw Error('请选择当前工作台已关联的本地小游戏项目。');
  const target = project.target;
  await w.validateTarget(target);
  const result = route.endsWith('/preflight') ? await preflightWechat(target.path) : await builtHtml(target.path);
  if (owner !== w.s.account || !w.s.projects.includes(project) || target !== project.target) throw Error('项目已变更，请刷新后重试。');
  return result;
}
