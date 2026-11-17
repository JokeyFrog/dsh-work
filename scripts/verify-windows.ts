import assert from "node:assert/strict";
import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { release, tmpdir } from "node:os";
import { promisify } from "node:util";
import { CodexHarness } from "../src/codex-harness.js";
import { CodexRuntime } from "../src/codex-runtime.js";
import { codexLaunch, hostPlatform } from "../src/host-platform.js";
import { switchPlugin } from "../src/plugin-installation.js";
import { PLUGIN_NAME } from "../src/plugin-release.js";

if (process.argv.includes("--help")) {
  console.log("Windows 本机验收：node scripts/verify-windows.mjs [--full-access]。默认 workspace-write；显式 --full-access 仅让临时合成项目使用 danger-full-access/never，匹配 DSH 完全权限。使用真实 Codex CLI，不访问业务模型、账号或现有会话。证据保存在 .runtime/verification/windows/。");
} else if (!hostPlatform.windows) {
  console.error("此入口需要在 Windows 实机运行；其他系统不会被记录为 Windows 验收通过。");
  process.exitCode = 2;
} else {
  const output = resolve(".runtime/verification/windows"); await mkdir(output, { recursive: true });
  const root = await mkdtemp(join(tmpdir(), "DSH Windows 验证 "));
  const checks: string[] = [];
  const policy = { sandbox: process.argv.includes("--full-access") ? "danger-full-access" : "workspace-write", approvalPolicy: "never" } as const;
  const outcomes = new Map<number, {state:string;error?:string}>();
  const nativeCommands: {turn:number;status:string;exitCode:number|null;aggregatedOutput:string|null}[] = [];
  const runtime = new CodexRuntime(root);
  const harness = new CodexHarness({ home: join(root, "codex-home"), runtime });
  const server = createServer();
  const report: Record<string, unknown> = { platform: hostPlatform.platform, arch: hostPlatform.arch, os: release(), node: process.versions.node, policy, checks, nativeCommands };
  try {
    await mkdir(join(root, "codex-home"), {recursive:true,mode:0o700});
    const launch = await codexLaunch();
    const { stdout } = await promisify(execFile)(launch.command, [...launch.args, "--version"], { env: launch.env, windowsHide: true, timeout: 30_000 });
    report.codex = stdout.trim(); checks.push("实际安装识别与版本读取");
    const shell = await runtime.launch();
    assert.ok(shell.shell);
    report.powershell = await runtime.status();
    const cwd = join(root, "项目 目录"); await mkdir(cwd);
    const skill = join(cwd, ".agents", "skills", "windows-verification"); await mkdir(skill, { recursive: true });
    await writeFile(join(skill, "SKILL.md"), "---\nname: windows-verification\ndescription: Windows synthetic acceptance fixture\n---\nWINDOWS_NATIVE_SKILL_MARKER\n");
    const file = join(cwd, "验证.txt"), quote = (value: string) => "'" + value.replaceAll("'", "''") + "'";
    let turn = 0, requestInTurn = 0, commands = 0, threadId = "", waitForCancel: (() => void) | undefined;
    const cancelRequest = new Promise<void>(resolve => { waitForCancel = resolve; });
    server.on("request", async (req, res) => {
      try {
        const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(chunk);
        const body = JSON.parse(Buffer.concat(chunks).toString());
        if (turn === 3) { waitForCancel?.(); return; }
        requestInTurn++;
        const toolList = (body.tools ?? []).flatMap((tool: any) => tool.type === "namespace" ? tool.tools : [tool]);
        let items: any[];
        if (requestInTurn === 1) {
          const tool = toolList.find((tool: any) => tool.name === "exec_command") ?? toolList.find((tool: any) => tool.name === "shell_command");
          assert.ok(tool, "原生 Windows CLI 应提供命令工具");
          if (turn === 1) assert.ok(JSON.stringify(body.input).includes("WINDOWS_NATIVE_SKILL_MARKER"), "原生 skill 应在首轮加载");
          const command = turn === 1 ? `[System.IO.File]::WriteAllText(${quote(file)}, 'WINDOWS_CODEX_OK'); @{ version=$PSVersionTable.PSVersion.ToString(); path=(Join-Path $PSHOME 'pwsh.exe'); utf8=$env:PYTHONUTF8 } | ConvertTo-Json -Compress` : `[System.IO.File]::ReadAllText(${quote(file)})`;
          commands++;
          items = [{ type: "function_call", id: `fc-${turn}`, call_id: `call-${turn}`, name: tool.name,
            arguments: JSON.stringify(tool.name === "exec_command" ? { cmd: command, max_output_tokens: 200 } : { command, workdir: cwd }), status: "completed" }];
        } else items = [{ type: "message", id: `message-${turn}`, role: "assistant", phase: "final_answer", status: "completed", content: [{ type: "output_text", text: "WINDOWS_CODEX_OK", annotations: [] }] }];
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        const event = (type: string, data: object) => res.write("data: " + JSON.stringify({ type, ...data }) + "\n\n");
        event("response.created", { response: { id: `response-${turn}-${requestInTurn}`, status: "in_progress", output: [] } });
        for (const [index,item] of items.entries()) { event("response.output_item.added", { output_index: index, item }); event("response.output_item.done", { output_index: index, item }); }
        event("response.completed", { response: { id: `response-${turn}-${requestInTurn}`, status: "completed", output: items, usage: { input_tokens: 100, output_tokens: 30, total_tokens: 130 } } });
        res.end();
      } catch { res.writeHead(500); res.end(); }
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const address = server.address() as { port: number };
    const input = (prompt: string) => ({ id: `windows-${turn}`, sessionId: "windows-verification", root, cwd, prompt, images: [],
      model: { model: "windows-fixture", baseURL: `http://127.0.0.1:${address.port}/v1`, headers: {} },
      policy, message() {},
      async finished(outcome: { state: string; error?: string }) { outcomes.set(turn,outcome); },
      notification(event: {method:string;params?:any}) {
        const p=event.params;
        if(event.method==="item/completed" && p?.threadId===threadId && p.item?.type==="commandExecution" && p.item.id===`call-${turn}`)
          nativeCommands.push({turn,status:p.item.status,exitCode:p.item.exitCode,aggregatedOutput:p.item.aggregatedOutput});
      },
      async threadReady(id: string) { if (threadId) assert.equal(id, threadId); else threadId = id; } });
    turn=1; const first=await harness.start(input("按 $windows-verification 在当前临时项目写入验证文件。")); await first.settled;
    assert.equal(outcomes.get(1)?.state,"done",outcomes.get(1)?.error);
    assert.deepEqual(nativeCommands.map(c=>[c.turn,c.status,c.exitCode]),[[1,"completed",0]]);
    const actualShell = JSON.parse(nativeCommands[0]!.aggregatedOutput!.trim());
    assert.equal(actualShell.version, shell.shell.version);
    assert.equal(actualShell.path.toLowerCase(), shell.shell.path.toLowerCase());
    assert.equal(actualShell.utf8, "1");
    checks.push("自动发现的 PowerShell 版本、实际原生 Shell 路径与 UTF-8 环境一致");
    const alternate = (await runtime.status()).candidates.find(c => c.path.toLowerCase() !== shell.shell!.path.toLowerCase()) ?? shell.shell;
    await runtime.configure({mode:"manual",path:alternate.path});
    report.manualPowerShell = (await runtime.status()).selected;
    assert.equal(await readFile(file,"utf8"),"WINDOWS_CODEX_OK"); checks.push("原生命令、中文与空格路径、文件写入及 skill");
    turn=2; requestInTurn=0; const next=await harness.start(input("读取临时验证文件并返回其内容。")); await next.settled;
    assert.equal(outcomes.get(2)?.state,"done",outcomes.get(2)?.error);
    assert.deepEqual(nativeCommands.map(c=>[c.turn,c.status,c.exitCode]),[[1,"completed",0],[2,"completed",0]]);
    assert.equal(nativeCommands[1]!.aggregatedOutput?.trim(),"WINDOWS_CODEX_OK");
    assert.equal(next.threadId,first.threadId); assert.equal(commands,2); checks.push("同一原生线程续聊与文件读取");
    turn=3; requestInTurn=0; const cancelled=await harness.start(input("等待取消验收。"));
    let cancelTimer: NodeJS.Timeout | undefined;
    try { await Promise.race([cancelRequest,new Promise((_,reject)=>{cancelTimer=setTimeout(()=>reject(Error("未进入取消窗口")),30_000);})]); }
    finally { clearTimeout(cancelTimer); }
    cancelled(); await cancelled.settled; checks.push("原生停止与有界收尾");
    harness.dispose();
    const profile=join(root,"profile"), old=join(root,"旧版本"), fresh=join(root,"新版本");
    await Promise.all([mkdir(join(profile,"node_modules"),{recursive:true}),mkdir(old),mkdir(fresh)]);
    const original={ custom:{retained:true},dependencies:{[PLUGIN_NAME]:"link:"+old},dsh:{profile:{bundles:[PLUGIN_NAME]}} };
    await writeFile(join(profile,"package.json"),JSON.stringify(original));
    await symlink(old,join(profile,"node_modules",PLUGIN_NAME),"junction");
    await assert.rejects(switchPlugin(profile,old,fresh,join(root,"rollback"),async()=>{throw Error("合成故障");}),/合成故障/);
    assert.equal(await realpath(join(profile,"node_modules",PLUGIN_NAME)),await realpath(old));
    assert.deepEqual(JSON.parse(await readFile(join(profile,"package.json"),"utf8")),original);
    await switchPlugin(profile,old,fresh,join(root,"install"));
    assert.equal(await realpath(join(profile,"node_modules",PLUGIN_NAME)),await realpath(fresh));
    checks.push("Windows junction 切换、失败回滚及原配置保留");
    report.result="passed";
  } catch (error) {
    report.result="failed"; report.error=error instanceof Error?error.message:String(error); process.exitCode=1;
  } finally {
    harness.dispose(); server.closeAllConnections(); await new Promise<void>(resolve=>server.close(()=>resolve()));
    try {
      // Native Windows terminal teardown can outlive the app-server wrapper.
      await rm(root,{recursive:true,force:true,maxRetries:20,retryDelay:100});
    } catch(error) {
      report.result="failed"; report.cleanupError=error instanceof Error?error.message:String(error); process.exitCode=1;
    } finally {
      // Never leave an older passed report when this run failed to clean up.
      await writeFile(join(output,"acceptance.json"),JSON.stringify(report,null,2)+"\n");
      console.log(JSON.stringify(report,null,2));
    }
  }
}
