import { cp, mkdir, mkdtemp, readFile, writeFile, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { CAST_PACKAGE, downloadCastPackage } from "../src/cast-package.js";

const root=resolve(import.meta.dirname,"..");
const output=join(root,".runtime","artifacts");
await mkdir(output,{recursive:true});
const manifest=JSON.parse(await readFile(join(root,"src/cast-portable-manifest.json"),"utf8"));
const payload=resolve(process.env.CAST_PAYLOAD ?? join(root,".runtime/cast-payload.zip"));
try {await stat(payload);} catch(error) {if((error as NodeJS.ErrnoException).code!=="ENOENT")throw error;await downloadCastPackage(payload);}
const data=await readFile(payload);
if(createHash("sha256").update(data).digest("hex")!==CAST_PACKAGE.sha256)throw Error("投屏原始组件摘要不符，停止构建。");
const build=await mkdtemp(join(root,".runtime/cast-build-"));
await cp(join(root,"native/meeting-cast"),build,{recursive:true});
await writeFile(join(build,"payload.zip"),data);
const executable=join(output,manifest.fileName);
execFileSync(process.env.CAST_GO ?? "go",["build","-mod=readonly","-trimpath","-buildvcs=false","-tags=castrelease","-ldflags",`-s -w -H=windowsgui -X main.launcherVersion=${manifest.version}`,"-o",executable,"."],{
  cwd:build,env:{...process.env,GOOS:"windows",GOARCH:"386",CGO_ENABLED:"0"},stdio:"inherit",
});
const bytes=await readFile(executable);
const offset=bytes.readUInt32LE(0x3c);
if(bytes.toString("ascii",0,2)!=="MZ" || bytes.readUInt32LE(offset)!==0x4550 || bytes.readUInt16LE(offset+4)!==0x14c || !bytes.includes(data))throw Error("Windows 可执行文件或内置组件验证失败。");
const result={...manifest,sha256:createHash("sha256").update(bytes).digest("hex"),bytes:bytes.length};
await writeFile(join(output,"meeting-cast.json"),JSON.stringify(result,null,2)+"\n");
if(process.argv.includes("--write-manifest"))await writeFile(join(root,"src/cast-portable-manifest.json"),JSON.stringify(result,null,2)+"\n");
console.log(JSON.stringify({executable,...result,payloadSha256:CAST_PACKAGE.sha256},null,2));
