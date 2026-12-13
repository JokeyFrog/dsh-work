import { lstat, open, opendir, realpath } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

// Local screening of an exported/native directory; never execute the game on the DSH host.
export const packageBudget = 4 * 1024 * 1024;
export const PLAYABLE_FRAME_CSP =
  "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'";
type Status = 'pass' | 'warn' | 'fail';
export type Check = { label: string; status: Status; detail: string };
const ignored = new Set(['.git', 'node_modules', '.DS_Store', 'project.private.config.json']);
const isAbsent = (e: unknown) => (e as NodeJS.ErrnoException)?.code === 'ENOENT';
function contained(root: string, target: string) {
  const path = relative(root, target);
  return !isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep);
}
// Only caller-selected Work projects enter here. Canonical paths must stay in the project;
// disallow symlinked descendants even when their current target happens to be inside.
async function checked(root: string, ...parts: string[]) {
  const file = resolve(root, ...parts);
  if (!contained(root, file)) throw Error('目录超出了已关联项目。');
  const actual = await realpath(file);
  if (!contained(root, actual) || relative(file, actual) !== '') throw Error('项目文件包含链接，请改用项目内普通文件。');
  return file;
}
async function regular(root: string, parts: string[], limit: number) {
  const path = await checked(root, ...parts);
  const infoBeforeOpen = await lstat(path);
  if (!infoBeforeOpen.isFile() || infoBeforeOpen.size > limit) throw Error('预期普通文件且文件须在大小上限内：' + parts.join('/'));
  const handle = await open(path, 'r');
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > limit) throw Error('预期普通文件且文件须在大小上限内：' + parts.join('/'));
    const buffer = Buffer.alloc(info.size + 1); let count = 0;
    while (count < buffer.length) { const { bytesRead } = await handle.read(buffer, count, buffer.length - count, count); if (!bytesRead) break; count += bytesRead; }
    if (count !== info.size) throw Error('检查期间文件发生变化，请重试。');
    return buffer.subarray(0, count);
  } finally { await handle.close(); }
}
async function getConfig(root: string, name: string): Promise<Record<string,unknown>> {
  try {
    const value: unknown = JSON.parse((await regular(root, [name], 256 * 1024)).toString('utf8').replace(/^\uFEFF/, ''));
    if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string,unknown>;
  } catch (e) { if (isAbsent(e)) throw Error(`缺少 ${name}`); if (!(e instanceof SyntaxError)) throw e; }
  throw Error(`${name} 不是有效的 JSON 配置对象`);
}
async function packageRoot(project: string) {
  const base = await realpath(project);
  // Studio projects have a source game.json as well; prefer their exported package.
  try { const root = await checked(base, 'wx-minigame'); if (!(await lstat(root)).isDirectory()) throw Error('wx-minigame 不是目录。'); return root; }
  catch (e) { if (!isAbsent(e)) throw e; }
  return base;
}
export async function preflightWechat(project: string) {
  const root = await packageRoot(project), checks: Check[] = [];
  const add = (label: string, status: Status, detail: string) => checks.push({label,status,detail});
  let config: Record<string, unknown> | undefined, game: Record<string,unknown> | undefined;
  for (const name of ['project.config.json','game.json']) {
    try { const value = await getConfig(root, name); if (name === 'project.config.json') config = value; else game = value; }
    catch (e) { add(name,'fail',(e as Error).message); }
  }
  if (config) {
    add('开发者工具项目类型',config.compileType === 'game' ? 'pass':'fail','project.config.json 的 compileType 应为 game。');
    const valid = typeof config.appid === 'string' && /^wx[\da-f]{16}$/i.test(config.appid);
    add('AppID', valid ? 'pass':'warn',valid ? '格式符合正式 AppID；未查询归属。':'测试号或未配置正式 AppID；本地预览后，真机体验使用自己的小游戏 AppID。');
  }
  if (game) {
    const o = game.deviceOrientation;
    add('屏幕方向',o === undefined || o === 'portrait' || o === 'landscape' ? 'pass':'fail',o === undefined ? '未声明，按默认竖屏验证。' : `deviceOrientation: ${String(o).slice(0,50)}`);
  }
  try {
    const file = await checked(root,'game.js'), info = await lstat(file);
    if (!info.isFile() || !info.size) throw Error('game.js 必须是非空普通文件。');
    add('启动入口','pass','已找到非空 game.js（未执行）。');
  } catch (e) { add('启动入口','fail',isAbsent(e) ? '缺少 game.js；请关联原生工程或先导出微信包。' : (e as Error).message); }
  let bytes = 0, count = 0, svgs = 0;
  // Never crawl a non-game workspace or follow reparse points into another project.
  if (game && config) {
    async function walk(dir: string, depth: number) {
      if (depth > 16) throw Error('包目录嵌套过深，请选择导出目录。');
      for await (const item of await opendir(await checked(root,relative(root,dir)))) {
        if (++count > 8000) throw Error('包文件过多，请选择单独的微信包目录。');
        if (ignored.has(item.name)) continue;
        if (item.isSymbolicLink()) throw Error('微信包包含链接，未计入不完整体积。');
        const path = await checked(root,relative(root,dir),item.name);
        if (item.isDirectory()) await walk(path,depth+1);
        else if (item.isFile()) { bytes += (await lstat(path)).size; if (/\.svg$/i.test(item.name)) svgs++; }
        else throw Error('微信包包含不支持的特殊文件。');
      }
    }
    await walk(root,0);
    const hasSubpackages = [game.subpackages,game.subPackages].some(v => Array.isArray(v) && v.length > 0);
    add('包体预算',bytes <= packageBudget ? 'pass' : hasSubpackages ? 'warn' : 'fail',`目录合计 ${bytes.toLocaleString('zh-CN')} 字节；本地预算 4 MiB。${hasSubpackages ? '含分包，未拆分主包。' : ''}未模拟微信压缩和打包排除规则，以开发者工具结果为准。`);
    if (svgs) add('图片兼容性','warn',`发现 ${svgs} 个 SVG；用 PNG 替换游戏用图或在目标微信版本复验。`);
  }
  const verdict:Status = checks.some(c=>c.status==='fail') ? 'fail' : checks.some(c=>c.status==='warn') ? 'warn':'pass';
  return {root,bytes,budget:packageBudget,checks,verdict};
}
export async function builtHtml(project: string) {
  try {
    const bytes = await regular(await realpath(project),['dist','index.html'],24*1024*1024);
    if (!bytes.length) throw Error('网页版产物为空，请重新构建。');
    return {html:bytes.toString('utf8'), bytes:bytes.length};
  } catch (e) { if (isAbsent(e)) throw Error('尚无 dist/index.html，请先用双端制作工具构建。'); throw e; }
}
