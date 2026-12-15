import test from "node:test";
import assert from "node:assert/strict";
import { findCodex, codexLaunch, commandLaunch } from "../src/host-platform.js";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { platformInfo } from "../src/platform.js";

function windows(files: Record<string, string>, env: NodeJS.ProcessEnv = {}) {
  return { platform: "win32", arch: "x64", home: "C:\\Users\\测试用户", env,
    exists: async (file: string) => Object.hasOwn(files, file), read: async (file: string) => files[file] };
}
test("Windows npm command shim resolves to the official JavaScript launcher without a shell", async () => {
  const dir = "C:\\Users\\测试用户\\AppData\\Roaming\\npm", script = dir + "\\node_modules\\@openai\\codex\\bin\\codex.js";
  const options = windows({ [dir+"\\codex.cmd"]: "@echo off", [script]: "// official npm launcher" }, { Path: `"${dir}";C:\\Windows` });
  assert.equal(await findCodex(options), script);
  const launch = await codexLaunch(options);
  assert.deepEqual(launch.args, [script]);
  assert.equal(launch.env.ELECTRON_RUN_AS_NODE, "1");
  assert.ok(!/\.cmd$/i.test(launch.command));
});
test("pnpm shim with a versioned relative package path and spaces is read as data", async () => {
  const dir="C:\\Users\\测试用户\\Local Tools\\pnpm";
  const script=dir+"\\global\\5\\node_modules\\.pnpm\\@openai+codex@0.147.0\\node_modules\\@openai\\codex\\bin\\codex.js";
  const options=windows({[dir+"\\codex.cmd"]:'"%~dp0\\global\\5\\node_modules\\.pnpm\\@openai+codex@0.147.0\\node_modules\\@openai\\codex\\bin\\codex.js" %*', [script]:"// launcher"},{PATH:dir});
  assert.equal(await findCodex(options),script);
});
test("native Windows exe, explicit PowerShell shim and missing CLI have deterministic outcomes", async () => {
  const exe="D:\\工具 路径\\codex.exe";
  assert.equal(await findCodex(windows({[exe]:"PE"},{AMR_CODEX_BIN:exe})),exe);
  const script="D:\\tools\\node_modules\\@openai\\codex\\bin\\codex.js";
  assert.equal(await findCodex(windows({"D:\\tools\\codex.ps1":"",[script]:""},{AMR_CODEX_BIN:"D:\\tools\\codex.ps1"})),script);
  await assert.rejects(findCodex(windows({}, {AMR_CODEX_BIN:"codex.cmd"})),/绝对路径/);
  await assert.rejects(findCodex(windows({})),/未找到 Codex/);
});
test("Mac PATH and fallback locations keep working; overrides do not fall back silently", async () => {
  const options={platform:"darwin",home:"/Users/test",env:{PATH:"/custom/bin:/usr/bin"},exists:async(file:string)=>file==="/Users/test/.local/bin/codex"};
  assert.equal(await findCodex(options),"/Users/test/.local/bin/codex");
  await assert.rejects(findCodex({...options,env:{AMR_CODEX_BIN:"/missing/codex"}}),/未找到 Codex/);
});
test("platform capabilities distinguish host functionality without conflating Windows architectures", () => {
  assert.equal(platformInfo("win32").directoryLink,"junction");
});

test("command launch honors PATH directory order and native priority within a directory", async () => {
  const first="C:\\取证 Tools & space", second="D:\\native";
  const script=first+"\\glab.cjs", native=second+"\\glab.exe";
  const options=windows({[script]:"",[native]:""},{Path:`"${first}";${second}`});
  assert.equal((await commandLaunch("glab",options)).executable,script);
  const same=windows({[script]:"",[first+"\\glab.exe"]:""},{PATH:first});
  const launch=await commandLaunch("glab",same);
  assert.equal(launch.command,first+"\\glab.exe");assert.deepEqual(launch.args,[]);
});

for (const extension of ["cjs","mjs","js"]) test(`command launch treats .${extension} as an explicit Node entry, including relative PATH directories`, async () => {
  const cwd="C:\\取证 workspace", script=cwd+"\\bin\\glab."+extension;
  const launch=await commandLaunch("glab",{...windows({[script]:""},{PATH:".\\bin"}),cwd});
  assert.equal(launch.executable,script);assert.deepEqual(launch.args,[script]);
  assert.equal(launch.env.ELECTRON_RUN_AS_NODE,"1");
});

test("command launch fails closed for missing programs and shell-only shims", async () => {
  const dir="C:\\tools", options=windows({[dir+"\\glab.cmd"]:"@echo private",[dir+"\\glab.bat"]:"echo private",[dir+"\\glab.ps1"]:"private"},{PATH:dir});
  await assert.rejects(commandLaunch("glab",options),/未找到/);
  for(const ext of ["cmd","bat","ps1"])
    await assert.rejects(commandLaunch(dir+"\\glab."+ext,options),/不受支持/);
  await assert.rejects(commandLaunch("missing",windows({},{PATH:""})),/未找到/);
  await assert.rejects(commandLaunch("..\\glab.cjs",options),/不受支持/);
});

test("command launch preserves Unicode paths and argv metacharacters without a shell", async t => {
  const root=await mkdtemp(join(tmpdir(),"command 取证 tools &-"));
  t.after(()=>rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:50}));
  await mkdir(join(root,"glab.exe")); // A same-named directory is not an executable.
  const file=join(root,"glab.cjs");
  await writeFile(file,"process.stdout.write(JSON.stringify(process.argv.slice(2)));\n");
  const launch=await commandLaunch("glab",{env:{...process.env,PATH:root}});
  const args=["api","--hostname","example.test","projects/team%2Falgo/commits?per_page=12&page=2","空 格",'quoted"value',"%PATH%","$(echo injected)","a;b|c&d"];
  const result=await promisify(execFile)(launch.command,[...launch.args,...args],{env:launch.env,encoding:"utf8"});
  assert.equal(launch.executable,file);assert.deepEqual(JSON.parse(result.stdout),args);
});

test("macOS prefers a healthy desktop CLI, falls through a broken app and respects a configured CLI", async () => {
  const desktop = "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex";
  const lookup = {platform:"darwin", arch:"arm64", home:"/Users/fixture", env:{PATH:"/bin"},
    exists: async (file:string)=>[desktop,"/bin/codex","/opt/pinned"].includes(file),
    probeVersion: async ()=>"0.177.4"};
  assert.equal(await findCodex(lookup), desktop);
  assert.equal(await findCodex({...lookup, probeVersion:async()=>undefined}), "/bin/codex");
  assert.equal(await findCodex({...lookup, env:{...lookup.env, AMR_CODEX_BIN:"/opt/pinned"}}), "/opt/pinned");
});
