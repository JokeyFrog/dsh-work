import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve, dirname, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
const run = promisify(execFile);
import { zipSync } from 'fflate';

// Pack release-owned sources at build time. No host paths or user project files enter a kit.
export async function buildStudioKit(source, destination, required) {
  const files = Object.create(null);
  async function collect(dir, prefix) {
    for (const entry of (await readdir(dir,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name,'en'))) {
      const exportManifest = prefix === 'wx-minigame/' && entry.name === '.studio-engine-export.json';
      if ((entry.name.startsWith('.') && !exportManifest) || entry.name === 'node_modules' || entry.name === '__pycache__') continue;
      const path = join(dir,entry.name), name = prefix + entry.name;
      if (entry.isDirectory()) await collect(path,name+'/');
      else if (entry.isFile()) files[name] = [await readFile(path),{mtime:new Date(2000,0,1)}];
      else throw Error('工具包只接受普通文件：'+name);
    }
  }
  await collect(source,'');
  for (const name of required) if (!files[name]) throw Error('工具包缺少 '+name);
  await writeFile(destination,zipSync(files,{level:6}));
}

export async function buildStudioExamples(dist) {
  const tempParent = resolve(tmpdir()), temp = await mkdtemp(join(tempParent,'dsh-work-games-'));
  const cli = resolve('studio-engine','cli.mjs');
  try {
    for (const [template,title] of [['collector','星屑收集'],['voxel','方块旅途']]) {
      const project = join(temp,template);
      const command = (...args) => run(process.execPath,[cli,...args],{timeout:120000});
      await command('create',project,'--template',template,'--title',title);
      await command('export-wechat',project);
      await command('build',project);
      await mkdir(dist,{recursive:true});
      await copyFile('studio-engine/LICENSE',join(project,'LICENSE'));
      if (template === 'voxel') await copyFile('studio-engine/vendor/three.LICENSE.txt',join(project,'three.LICENSE.txt'));
      await copyFile(join(project,'dist','index.html'),join(dist,template+'.html'));
      await writeFile(join(project,'START-HERE.txt'),`${title}\n1. 打开 dist/index.html 即可离线试玩。\n2. 在微信开发者工具选择「小游戏 → 导入」，选择 wx-minigame/。游客 AppID 仅供本地测试。\n3. 修改根目录 game.js、game.json 和 assets 后，用工作台的双端制作工具重新构建和导出。源码与导出目录不可互换。\n4. 微信包需分别用开发者工具、iOS 和 Android 真机复验。\n`);
      await buildStudioKit(project,join(dist,template+'.zip'),['game.js','game.json','dist/index.html','wx-minigame/game.js','wx-minigame/project.config.json','wx-minigame/.studio-engine-export.json']);
    }
  } finally {
    if (dirname(temp)!==tempParent || !basename(temp).startsWith('dsh-work-games-')) throw Error('临时构建目录不符合约定。');
    await rm(temp,{recursive:true,force:true});
  }
}
