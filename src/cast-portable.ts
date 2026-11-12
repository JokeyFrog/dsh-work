import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, realpath, stat } from "node:fs/promises";
import { join, sep } from "node:path";
import manifest from "./cast-portable-manifest.json" with { type: "json" };
import { CastError, downloadVerifiedCastFile } from "./cast-package.js";

export const PORTABLE_CAST = Object.freeze(manifest);
export function portableCastStatus() {
  return { available: /^[a-f0-9]{64}$/.test(manifest.sha256) && manifest.bytes > 0,
    version:manifest.version, fileName:manifest.fileName, bytes:manifest.bytes, platform:"win32", architectures:["ia32","x64"] };
}
const pending = new Map<string,Promise<Buffer>>();
export function portableCastContent(root: string, bundledFile?: string) {
  const existing = pending.get(root);
  if (existing) return existing;
  const task = readPortable(root,bundledFile).finally(()=>pending.delete(root));
  pending.set(root,task);
  return task;
}
async function readPortable(root: string, bundledFile?: string) {
  if (!portableCastStatus().available) throw new CastError("MISSING_PACKAGE","投屏程序尚未发布，请稍后重试。");
  const valid=(bytes:Buffer)=>bytes.length===manifest.bytes && bytes.toString("ascii",0,2)==="MZ" && createHash("sha256").update(bytes).digest("hex")===manifest.sha256;
  if(bundledFile) {
    try {if((await stat(bundledFile)).size===manifest.bytes) {const bytes=await readFile(bundledFile); if(valid(bytes)) return bytes;}}
    catch(error) {if((error as NodeJS.ErrnoException).code!=="ENOENT") throw error;}
  }
  const directory=join(root,"components","meeting-cast",manifest.version);
  await mkdir(directory,{recursive:true,mode:0o700});
  if(!(await realpath(directory)).startsWith((await realpath(root))+sep)) throw new CastError("PACKAGE_PATH","投屏缓存目录不可用。");
  const file=join(directory,manifest.fileName);
  try {if((await stat(file)).size===manifest.bytes) {const bytes=await readFile(file); if(valid(bytes)) return bytes;}} catch(error) {if((error as NodeJS.ErrnoException).code!=="ENOENT") throw error;}
  const temporary=file+"."+randomUUID()+".part";
  try {
    await downloadVerifiedCastFile({...manifest,maxBytes:manifest.bytes},temporary);
    const bytes=await readFile(temporary);
    if(!valid(bytes)) throw new CastError("CHECKSUM","投屏程序校验失败，请重新下载。");
    await rename(temporary,file);
    return bytes;
  } finally {await rm(temporary,{force:true});}
}
