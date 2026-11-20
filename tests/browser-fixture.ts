import { ProjectMergeQueue } from "../src/project-merge-queue.js";
import { applyLinkedRequest } from "../src/pull-request-tracking.js";
import { navigationProjects } from "../src/navigation.js";
import { workSnapshot, createSnapshotResponder } from "../src/work-snapshot.js";
import { CodexRuntime } from "../src/codex-runtime.js";
// Production assets + isolated synthetic services. This process cannot call external platforms or DSH.
import { createServer } from "node:http";
import { readFile, mkdtemp, mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { emptyState, Store } from "../src/store.js";
import { ControllerHandoff } from "../src/controller-handoff.js";
import { Workbench } from "../src/workbench.js";
import { Cloud } from "../src/cloud.js";
import { unseenTodoCount } from "../src/work-progress.js";
import { projectRoute } from "../src/project-http.js";
import type { Target, State, Host, Model } from "../src/types.js";
import { build } from "esbuild";
import { browseMemory, memoryQuery } from "../src/controller-memory-browser.js";
import { controllerBrowserMemory } from "./fixtures/controller-memory.js";
const browserMemory = process.env.FIXTURE_MEMORY_BROWSER === "1" ? controllerBrowserMemory() : undefined;
const shellBundle = await build({ entryPoints: ["tests/browser-shell.tsx"], bundle: true, write: false, format: "esm", platform: "browser" });
const target: Target = {
  kind: "local",
  workspaceId: "demo-project",
  name: "设备接入回归",
  path: "/example/device-tests",
};
let state: State = emptyState();
const catalog: {projects:{id:string;name:string;path:string}[];models:Model[]} = {
  projects: [
    { id: "demo-project", name: target.name, path: target.path },
    { id: "algo", name: "Algo-Test-Platform", path: "/example/Algo-Test-Platform" },
  ],
  models: [
    { id: "fixture-model", provider: "fixture", name: "回归测试模型",harnesses:["dsh","codex"],
      reasoning: { efforts: [{ id: "low", name: "低" }, { id: "high", name: "高" }], defaultEffort: "low" } },
    { id: "fixed", provider: "fixture", name: "固定模型",harnesses:["dsh"] },
    { id: "review-model", provider: "fixture", name: "回顾模型",
      reasoning: { efforts: [{id:"low",name:"低"},{id:"high",name:"高"}], defaultEffort:"low" } },
  ],
};
await mkdir(resolve(".runtime"), { recursive: true });
const controllerRoot = await mkdtemp(resolve(".runtime/browser-controller-"));
const shellCandidates = [{path:"C:\\Program Files\\PowerShell\\7\\pwsh.exe",version:"7.6.2"},{path:"C:\\Tools\\PowerShell\\pwsh.exe",version:"7.4.6"}];
const codexRuntime = new CodexRuntime(controllerRoot, {platform:"win32",candidates:async()=>shellCandidates.map(c=>c.path),probe:async path=>{const c=shellCandidates.find(c=>c.path===path);if(!c)throw Error("PowerShell 路径不可用");return c;}});
const fixtureHost: Host = {
  available: true,
  countTokens: value => Math.ceil((typeof value === "string" ? value : JSON.stringify(value)).length / 4) + 8,
  controllerBudget: async () => 100000,
  projects: async () => catalog.projects,
  models: async () => catalog.models,
  openWorkspace: async () => "fixture-controller-workspace",
  renameWorkspace: async () => {},
  controllerTranscript: async id => id.startsWith("controller-empty") ? [] : [
    ...Array.from({length:44},(_,i)=>({id:id+":prefill-"+i,role:"assistant" as const,text:"较早历史原文 "+i,time:Date.now()-1000,attachments:false})),
    {id:id+":1",role:"user",text:"请保留这条完整历史消息 · "+id,time:Date.now(),attachments:true},
    {id:id+":2",role:"assistant",text:"已记录。轮换后仍然可以看到这条答复。\n"+"完整原文不截断。\n".repeat(100),time:Date.now(),attachments:false},
  ],
  triage: async () => [],
  control: async (_a, prompt) => {
    const source = JSON.parse(prompt).newMessages?.[0];
    return {
      answer:
        "已整理为一项待办，建议先核对报告，再汇总失败用例；等待选择执行项目。",
      items: [
        {
          topic: "device-report",
          title: "汇总设备接入回归结果",
          detail: source?.text ?? "核对设备接入回归结果。",
          action: "summarize",
          messageIds: source ? [source.id] : [],
          steps: ["读取已有回归报告", "核对失败用例及原因"],
          suggestion: "建议派发到设备接入回归项目。",
          needsClarification: false,
        },
      ],
      memories: source?.text.includes("习惯")
        ? [{ fact: "先核对报告再汇总结果", messageIds: [source.id] }]
        : [],
    };
  },
  start: async (_t, _a, _p, _r, created) => {
    await created("fixture-worker-session");
    return "fixture-worker-session";
  },
  observe: async () => ({
    state: "done",
    result: "模拟执行结果：回归报告已核对。",
  }),
};
const controllerWorkbench = new Workbench(
  new Store(controllerRoot),
  undefined,
  fixtureHost,
  new Cloud(controllerRoot),
  resolve("."),
);
if (process.env.HANDOFF_TEST_PANEL) {
  const base=new URL(process.env.HANDOFF_TEST_PANEL);
  if(base.hostname!=="127.0.0.1") throw Error("主控联调只连接本机合成服务");
  controllerWorkbench.handoff=new ControllerHandoff(controllerWorkbench);
  // The loopback test panel supplies a synthetic independent platform identity.
  Object.defineProperty(controllerWorkbench, "memoryOwner", { get: () => "test-user" });
  controllerWorkbench.memory.panel=async(path,body)=>{
    const response=await fetch(new URL("/api/v1"+path,base),{method:body===undefined?"GET":"POST",
      headers:{"Content-Type":"application/json"},...(body===undefined?{}:{body:JSON.stringify(body)})});
    if(!response.ok) throw Error("联调记忆请求失败 "+response.status);
    return response.json();
  };
}
await controllerWorkbench.init();
const seed = () => {
  const now = Date.now();
  state = emptyState();
  state.account = { username: "test-user", network: "local" };
  state.chats = [
    {
      id: "qa",
      name: "设备测试协作群",
      kind: "group",
      lastTime: now,
      latestSeq: 42,
      preview: "请汇总本轮设备接入回归结果。",
      unread: 2,
    },
  ];
  state.messages = [
    {
      id: "qa:42",
      chatId: "qa",
      seq: 42,
      senderId: "test-user",
      senderName: "测试用户",
      text: "请汇总本轮设备接入回归结果，并说明未通过的用例。",
      time: now,
      own: false,
    },
  ];
  state.todos = [
    {
      id: "task-a",
      title: "汇总设备接入回归结果",
      detail: "读取项目测试报告，整理通过情况与失败用例，输出给负责人确认。",
      action: "summarize",
      messageIds: ["qa:42"],
      chatId: "qa",
      senderId: "test-user",
      senderName: "测试用户",
      target,
      state: "pending",
      createdAt: now,
    },
    {
      id: "task-b",
      title: "核对失败用例日志",
      detail: "核对重连超时用例的日志与环境版本，记录可复现条件。",
      action: "investigate",
      messageIds: ["qa:42"],
      chatId: "qa",
      senderId: "test-user",
      senderName: "测试用户",
      target,
      state: "pending",
      createdAt: now,
    },
  ];
  const workerId = "11111111-1111-4111-8111-111111111111";
  const assistant = {name:"模拟助理",provider:"fixture",model:"fixture-model",path:controllerRoot,workspaceId:"fixture-controller-workspace"};
  state.projects = [{ id: workerId, name: target.name, target,
    assistant: { ...assistant, name: target.name + " · 助理", followProjectName: true, workspaceId: "fixture-assistant-workspace" },
    policies: [], botMessages: [], memory: "", createdAt: now }];
  for (const todo of state.todos) todo.projectId = workerId;
  if (process.env.FIXTURE_CONTROLLER === "1") {
    const controllerId = "22222222-2222-4222-8222-222222222222";
    state.projects.push({id:controllerId,name:"主控 Agent",target,assistant,policies:[],botMessages:[],memory:"",createdAt:now,chatSessionId:"controller-empty-0",
      controller:{enabled:false,intervalSeconds:60,maxWorkers:3,preferences:"",rules:[],memories:[],since:now,phase:"idle",context:{sessions:[{id:"controller-history-0",startedAt:now-1000,archivedAt:now},{id:"controller-empty-0",startedAt:now}]}}});
    if (browserMemory) {
      const repository = { host: "gitlab.example.test", path: "quality/devices", directory: "integration" };
      browserMemory.projects[7]!.repository = repository;
      state.projects[0]!.repository = repository;
    }
    state.todos[1]!.projectId = workerId;
    if (process.env.FIXTURE_MERGE === "1") {
      const todo=state.todos[1]!;
      todo.controllerId=controllerId;
      state.projects[1]!.controller!.enabled=true;
      const mr={url:"https://fixture.example/team/fixture/-/merge_requests/1",branch:"codex/work-fixture-excel",
        targetBranch:"develop",commit:"a".repeat(40),state:"open" as const,deployments:[],
        changeSummary:"优化 Excel 草稿导入：保留预览差异，统一提交确认后应用修改。"};
      applyLinkedRequest(todo,mr);
      controllerWorkbench.merges=new ProjectMergeQueue(controllerWorkbench,
        async(_,__,___,____,_____,check)=>{await check("fixture project tests",true);},async()=>"open");
    }
    Object.assign(state.todos[0]!,{controllerId,projectId:controllerId,recommendedProjectId:workerId,steps:["读取报告","核对结果"],suggestion:"建议关联设备接入回归项目",needsClarification:false});
    if(process.env.FIXTURE_REVIEW_BLOCKERS === "1") {
      for(const [i,todo] of state.todos.entries()) {
        Object.assign(todo,{controllerId,projectId:workerId,state:'failed',runId:'failed-'+i,action:'change',
          title:i===0?'按规范修正仓位编码与 Schema 校验':'修复 Excel 删除后重导冲突',
          questions:i===0?['协议升版采用新建草稿还是统一迁移？']:[],needsClarification:i===0,
          progression:{phase:'review',inputKey:'failed-'+i,errorKind:i===0?'report':'execution'},
          review:{summary:'已定位问题，需要继续处理',nextStep:i===0?'确认协议升版方式后继续':'重新核对后在任务分支修复',needsAttention:i===0,checkedAt:now,nextCheckAt:now+3600000,eventId:'failed-'+i}});
        state.runs.push({id:todo.runId!,projectId:workerId,todoIds:[todo.id],target,state:i===0?'done':'failed',createdAt:now,requestId:'failed-'+i,
          progression:{phase:'execute',inputKey:'failed-'+i,score:1,reason:'fixture'},
          ...(i===0?{delivery:{path:'/fixture/task',branch:'codex/work-fixture',targetBranch:'develop',remote:'https://example.test/fixture.git',state:'prepared',checks:[]}}:{})});
      }
    }
  }
  state.events = [
    {
      id: "evt",
      time: now,
      stage: "confirm",
      title: "整理出 2 项待办",
      detail: "设备测试协作群",
    },
  ];
  controllerWorkbench.store.state = state;
};
seed();
let nativeFixture = process.env.FIXTURE_NATIVE_CHAT === "1"
  ? await (await import("./native-chat-fixture.mjs")).nativeChatFixture(process.env.DSH_SDK ?? ".runtime/dsh-sdk/dsh/node_modules") : undefined;
const sendSnapshot=createSnapshotResponder();
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url!, "http://localhost");
    if (nativeFixture && url.pathname.startsWith("/native-codex")) {
      if (url.pathname === "/native-codex-evidence.json") {
        res.setHeader("Content-Type", "application/json");res.end(await readFile(".runtime/native-chat-compat/native-evidence.json"));return;
      }
      if(url.pathname === "/native-codex") nativeFixture = await (await import("./native-chat-fixture.mjs")).nativeChatFixture(process.env.DSH_SDK ?? ".runtime/dsh-sdk/dsh/node_modules");
      const local=nativeFixture.files.get(url.pathname);
      const file=url.pathname.slice("/native-codex/".length);
      if (local !== undefined) {
        res.setHeader("Content-Type", url.pathname.endsWith(".js") ? "text/javascript" : url.pathname.endsWith(".css") ? "text/css" : "text/html; charset=utf-8");res.end(local);return;
      }
      if (/^[A-Za-z0-9_-]+\.(js|css|woff2?)$/.test(file)) {
        res.setHeader("Content-Type", file.endsWith(".js") ? "text/javascript" : file.endsWith(".css") ? "text/css" : "font/woff2");res.end(await readFile(resolve(nativeFixture.frontend,file)));return;
      }
      res.writeHead(404).end();return;
    }
    if (url.pathname === "/shell") {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end('<!doctype html><html><meta charset="utf-8"><style>body{margin:0}button{font:inherit;cursor:pointer}*{box-sizing:border-box}</style><div id="root"></div><script type="module" src="/shell.js"></script></html>');
      return;
    }
    if (url.pathname === "/shell.js" || url.pathname === "/client.js") {
      res.setHeader("Content-Type", "text/javascript");
      res.end(url.pathname === "/shell.js" ? shellBundle.outputFiles![0]!.text : await readFile(resolve("lib/client.js")));
      return;
    }
    const path = url.pathname.replace("/amr-test-work/", "/hikwork/");
    if (!path.startsWith("/hikwork/api/")) {
      const file = path.endsWith("/") ? "index.html" : path.split("/").at(-1)!;
      if (!["index.html", "app.js", "app.css"].includes(file)) {
        res.writeHead(404).end();
        return;
      }
      if(file==="app.js" && process.env.FIXTURE_HISTORY_LOADING==="1")await new Promise(resolve=>setTimeout(resolve,8000));
      res.setHeader(
        "Content-Type",
        file.endsWith("js")
          ? "text/javascript"
          : file.endsWith("css")
            ? "text/css"
            : "text/html",
      );
      res.end(await readFile(resolve("dist", file)));
      return;
    }
    if (path.endsWith("/cast/portable-status")) {
      res.setHeader("Content-Type","application/json");
      res.end(JSON.stringify({available:true,fileName:"AmrMeetingCast.exe",version:"fixture"}));
      return;
    }
    if (path.endsWith("/cast/portable-download")) {
      res.setHeader("Content-Type","application/octet-stream");
      res.setHeader("Content-Disposition",'attachment; filename="AmrMeetingCast.exe"');
      res.end("MZ fixture executable bytes");
      return;
    }
    let raw = "";
    for await (const b of req) raw += b;
    const input = raw ? JSON.parse(raw) : {};
    const route = path.split("/api/")[1];
    let output: any = { ok: true };
    if (route === "codex-runtime/status") output = await codexRuntime.status();
    else if (route === "codex-runtime/detect") output = await codexRuntime.status(true);
    else if (route === "codex-runtime/retry") output = await codexRuntime.configureRetry(input);
    else if (route === "codex-runtime/configure") output = await codexRuntime.configure(input);
    else if (route === "state")
      output = {
        ...workSnapshot(state,String(req.headers["x-hikwork-view"] ?? "todos")),
        handoff: browserMemory ? { phase: "standby", revision: 1, otherActive: false, message: "" } : controllerWorkbench.handoff?.status,
        hostAvailable: true,
        cloudConnected: false,
        mode: "fixture",
        platform: "darwin",
        arch: "arm64",
      };
    else if (route === "controller/memory-browse" && browserMemory) {
      if (input.owner !== state.account?.username) throw Error("fixture owner mismatch");
      output = browseMemory(browserMemory, memoryQuery.parse(input.query), 1);
    }
    else if (["controller/start","controller/stop","controller/cloud-memory","controller/memory-browse","controller/link-memory"].includes(route) && controllerWorkbench.handoff) {
      controllerWorkbench.store.state=state;
      output=await projectRoute(controllerWorkbench,route,false,input);
    }
    else if (route === "navigation") output = {projects:navigationProjects(state),account:state.account && {username:state.account.username},newTodos:unseenTodoCount(state)};
    else if (route === "fixture/merge-observation" && process.env.FIXTURE_MERGE === "1") {
      const todo=state.todos[1]!, mr=todo.requestTracking!;
      if(input.state==="merged") {
        if(todo.mergeApprovals?.at(-1)?.state!=="sent") throw Error("approval is missing");
        applyLinkedRequest(todo,{...mr,state:"merged",mergeCommit:"d".repeat(40)});
        await controllerWorkbench.merges.tick();
        await controllerWorkbench.merges.tick();
      } else {
        applyLinkedRequest(todo,{...mr,commit:"c".repeat(40)});
      }
    }
    else if (route === "fixture/rotate-controller") {
      const p=state.projects.find(p=>p.controller)!;
      const segments=p.controller!.context!.sessions;
      segments.at(-1)!.archivedAt=Date.now();
      p.chatSessionId="controller-empty-"+segments.length;
      segments.push({id:"controller-history-"+segments.length,startedAt:Date.now()-1,archivedAt:Date.now()},{id:p.chatSessionId,startedAt:Date.now()});
      output={sessionId:p.chatSessionId};
    }
    else if ((route?.startsWith("controller/") || route === "todos/track-resolution" || route === "todos/confirm-merge" || route === "todos/retry-merge-validation" || route === "todos/transition" || route === "todos/seen" || route === "todos/auto-progress" || route === "projects/create" || route === "projects/assistant" || route === "projects/remove")) {
      controllerWorkbench.store.state = state;
      output = await projectRoute(controllerWorkbench, route, req.method === "GET", input);
    } else if (route === "dismiss") {
      controllerWorkbench.store.state = state;
      await controllerWorkbench.dismiss(input.ids);
    }
    else if (route === "fixture/add-todo") {
      state.todos.push({...state.todos[0]!, id:crypto.randomUUID(), title:"新增回归待办", createdAt:Date.now()});
    }
    else if (route === "platforms") output = {platforms:[{id:"workbench",name:"智能测试工作台",base:"http://workbench.fixture",username:state.account?.username,connected:true,capabilities:["云端项目","云端 Agent"]},{id:"memory",name:"记忆中心",base:"http://memory.fixture",username:state.account?.username,connected:false,capabilities:["知识库","MCP","技能","文件服务"]}]};
    else if (route === "memory/status" || route === "memory/connect") output = {base:"http://memory.fixture",username:state.account?.username,connected:false,requests:[],error:"模拟环境未连接外部平台"};
    else if (route === "memory/catalog") output = {skills:[],mcps:[]};
    else if (route === "catalog") output = catalog;
    else if (route === "fixture/reset" && req.method === "POST") seed();
    else if (route === "execute" && process.env.FIXTURE_CONTROLLER === "1") {
      controllerWorkbench.store.state = state;
      await controllerWorkbench.execute(input.ids, input.targets);
    } else if (route === "execute") {
      const id = "fixture-run";
      state.runs.unshift({
        id,
        todoIds: input.ids,
        projectId: state.todos.find((t) => input.ids.includes(t.id))?.projectId,
        target,
        state: "done",
        sessionId: "fixture-session",
        requestId: "fixture-request",
        createdAt: Date.now(),
        result: "模拟结果：8 项通过，2 项失败。此结果仅用于界面回归。",
      });
      state.todos
        .filter((t) => input.ids.includes(t.id))
        .forEach((t) => {
          t.state = "done";
          t.runId = id;
        });
    }
    else if (route === "cloud/catalog") {
      res.statusCode = 401;
      output = { error: "模拟环境未连接云端账号" };
    }
    else output = undefined;
    if (output === undefined) {
      res.statusCode = 404;
      output = { error: "操作不存在" };
    }
    res.setHeader("Content-Type", "application/json");
    if(route==="state")sendSnapshot(req,res,output);
    else res.end(JSON.stringify(output));
  } catch (error) {
    if (req.url?.includes("/api/codex-runtime/")) res.writeHead(409,{"Content-Type":"application/json"}).end(JSON.stringify({error:error instanceof Error ? error.message : "PowerShell 设置失败"}));
    else res.writeHead(500).end('{"error":"Fixture failure"}');
  }
});
server.listen(Number(process.env.FIXTURE_PORT ?? 4318), "127.0.0.1", () =>
  console.log(
    "Fixture browser regression (synthetic data only)",
  ),
);
