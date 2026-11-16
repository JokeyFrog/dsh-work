import test from "node:test";
import assert from "node:assert/strict";
import { findCodex, codexLaunch } from "../src/host-platform.js";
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
  assert.equal(platformInfo("darwin","arm64").cloudLogin,true);
  assert.equal(platformInfo("win32","x64").cast,true);
  assert.equal(platformInfo("win32","arm64").cast,false);
  assert.equal(platformInfo("win32").directoryLink,"junction");
  assert.equal(platformInfo("linux","x64").cloudLogin,false);
});
