import { replySnapshot, replyContextVersion, unansweredSourceVersion } from "../src/reply-feedback.js";
import { ProjectMergeQueue } from "../src/project-merge-queue.js";
import { applyLinkedRequest } from "../src/pull-request-tracking.js";
import { navigationProjects } from "../src/navigation.js";
import { workSnapshot, createSnapshotResponder } from "../src/work-snapshot.js";
import { CodexRuntime } from "../src/codex-runtime.js";
// Production assets + isolated synthetic services. This process cannot call HikLink or DSH.
import { createServer } from "node:http";
import { readFile, writeFile, mkdtemp, mkdir } from "node:fs/promises";
import { resolve, basename } from "node:path";
import { emptyState, Store } from "../src/store.js";
import { ControllerHandoff } from "../src/controller-handoff.js";
import { Workbench } from "../src/workbench.js";
import { Cloud } from "../src/cloud.js";
import { workProgress } from "../src/work-progress.js";
import { normalizeMessages } from "../src/hiklink.js";
import { attention } from "../src/inbox.js";
import { projectRoute, binaryRoute } from "../src/project-http.js";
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
const downloads: any[] = [];
const sentImages = new Map<string, Buffer>();
const fixtureUploads: {name:string|null;bytes:number;content:string}[] = [];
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
let releaseController: (() => void) | undefined, controllerTask: Promise<unknown> | undefined;
const controllerCalls: {model: string; preferences: string}[] = [];
let failNextText = false;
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
  control: async (_a, prompt, _signal, _instructions, onOutput) => {
    const data = JSON.parse(prompt),
      source = data.newMessages[0];
    if (process.env.FIXTURE_MESSAGE_EXPERIENCE === "1") {
      controllerCalls.push({model:_a.model,preferences:data.preferences});
      onOutput?.("已定位设备重连问题，正在核对回归记录。");
      await new Promise<void>(resolve => { releaseController = resolve; });
    }
    return {
      answer:
        "已整理为一项待办，建议先核对报告，再汇总失败用例；等待选择执行项目。",
      items: [
        {
          topic: "device-report",
          title: "汇总设备接入回归结果",
          detail: source.text,
          action: "summarize",
          messageIds: [source.id],
          steps: ["读取已有回归报告", "核对失败用例及原因"],
          suggestion: "建议派发到设备接入回归项目。",
          needsClarification: false,
        },
      ],
      memories: source.text.includes("习惯")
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
  {
    call: async () => ({ data: [] }),
    login: async () => {},
    logout: async () => {},
    importToken: async () => {},
  },
  fixtureHost,
  new Cloud(controllerRoot),
  resolve("."),
);
if (process.env.HANDOFF_TEST_PANEL) {
  const base=new URL(process.env.HANDOFF_TEST_PANEL);
  if(base.hostname!=="127.0.0.1") throw Error("主控联调只连接本机合成服务");
  controllerWorkbench.handoff=new ControllerHandoff(controllerWorkbench);
  controllerWorkbench.memory.panel=async(path,body)=>{
    const response=await fetch(new URL("/api/v1"+path,base),{method:body===undefined?"GET":"POST",
      headers:{"Content-Type":"application/json"},...(body===undefined?{}:{body:JSON.stringify(body)})});
    if(!response.ok) throw Error("联调记忆请求失败 "+response.status);
    return response.json();
  };
}
await controllerWorkbench.init();
controllerWorkbench.cli.call=async args=>{
  if (args[0] === "im" && args[1] === "download") {
    const image = sentImages.get(args[args.indexOf("--file-id") + 1]!);
    if (image) {
      await writeFile(args[args.indexOf("--output") + 1]!, image);
      return {errcode:0};
    }
  }
  if (args[0] === "im" && ["messages","reply"].includes(args[1]!)) {
    const chatId = args[args.indexOf("--chat-no") + 1]!;
    const seq = Number(args[args.indexOf(args[1] === "reply" ? "--seq-id" : "--begin-seq") + 1]);
    const source = state.messages.find(m => m.chatId === chatId && m.seq === seq);
    if (!source) return {data:[]};
    const target = {chatNo:chatId, seqId:seq, msgType:source.quote ? "quote_message" : source.attachment?.kind ?? "text",
      status:"ENABLE", senderName:source.senderName, senderUid:source.senderId,
      content:source.quote || !source.attachment ? {text:source.text} : {name:source.attachment.name,fileId:source.attachment.fileId}};
    if (args[1] === "messages") return {data:[target]};
    const next = Math.max(...state.messages.filter(m => m.chatId === chatId).map(m => m.seq)) + 1;
    state.messages.push(...normalizeMessages([{seqId:next, msgType:"quote_message", senderUid:state.account!.username, gmtCreated:Date.now(),
      content:{text:args[args.indexOf("--content")+1], quoteMessage:target}}],chatId,state.account!.username));
    return {errcode:0};
  }
  if(args[0]==="im" && args[1]==="send") {
    if (args.includes("--content") && failNextText) {failNextText=false;throw Error("fixture text timeout");}
    const chatId=args[args.indexOf("--chat-no")+1]!;
    const kind=args.includes("--image") ? "image" as const : "file" as const;
    const flag=kind === "image" ? "--image" : "--file";
    const file=args.includes(flag) ? args[args.indexOf(flag)+1] : undefined;
    if(file && process.env.FIXTURE_SEND_FAIL === "1") throw Error("fixture timeout");
    const seq=Math.max(0,...state.messages.filter(m=>m.chatId===chatId).map(m=>m.seq))+1;
    const bytes=file ? await readFile(file) : undefined;
    const fileId = "sent-" + chatId + "-" + seq;
    if (kind === "image" && bytes) sentImages.set(fileId, bytes);
    state.messages.push({id:chatId+":"+seq,chatId,seq,senderId:state.account!.username,senderName:"当前用户",own:true,time:Date.now(),
      text:file ? "" : args[args.indexOf("--content")+1]!,
      ...(file ? {attachment:{key:"im:"+fileId,source:"im" as const,kind,name:basename(file),size:bytes!.length,fileId}} : {})});
    return {errcode:0};
  }
  return {data:[]};
};
const seed = () => {
  const now = Date.now();
  if (process.env.FIXTURE_AUTH_EXPIRED === "1") {
    state.account!.status = "expired";
    state.paused = true;
    state.authRecovery = { nextAttemptAt: now + 60000 };
    state.lastError = "HikLink 登录已失效；每分钟检查有效凭据。若系统登录也已过期，请在设置中重新登录。";
  }
  state.documentRoot = { token: "fixture-root", name: "我的空间" };
  state.bots = [1, 2, 3, 4, 5].map((i) => ({
    id: "fixture-bot-" + i,
    appId: "fixture-app-" + i,
    name: i === 5 ? "个人消息" : "测试 Bot " + i,
    environment: "production",
    source: "moa",
    purpose: i === 5 ? "personal_notification" : "agent",
    bound: false,
    avatarId: i,
  }));
  state.chats = [
    {
      id: "file-helper",
      name: "文件传输助手",
      kind: "file-helper",
      lastTime: now,
      latestSeq: 2,
      preview: "[文件] 回归记录.md",
      unread: 0,
    },
    {
      id: "qa",
      name: "设备测试协作群",
      kind: "group",
      lastTime: now,
      latestSeq: 42,
      preview: "请汇总本轮设备接入回归结果。",
      unread: 2,
    },
    {
      id: "owner",
      name: "当前用户,测试负责人",
      kind: "direct",
      lastTime: now - 3600000,
      latestSeq: 8,
      preview: "确认预约时间后再发送日程。",
      unread: 0,
    },
    {
      id: "triage",
      name: "问题排查讨论组",
      kind: "group",
      lastTime: now - 7200000,
      latestSeq: 21,
      preview: "日志已上传到项目目录。",
      unread: 0,
    },
  ];
  state.messages = [
    ...(["file", "image"] as const).map((kind, i) => ({
      id: "attachment-" + i,
      chatId: "file-helper",
      seq: i + 1,
      senderId: "fixture",
      senderName: "测试用户",
      text: "",
      time: now,
      own: true,
      attachment: {
        key: "im:fixture-" + i,
        source: "im" as const,
        kind,
        name: kind === "file" ? "回归记录.md" : "测试截图.png",
        size: 2048,
        fileId: "fixture-" + i,
      },
    })),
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
  if (process.env.FIXTURE_CONTROLLER === "1") {
    const workerId = "11111111-1111-4111-8111-111111111111";
    const controllerId = "22222222-2222-4222-8222-222222222222";
    const assistant = {name:"模拟助理",provider:"fixture",model:"fixture-model",path:controllerRoot,workspaceId:"fixture-controller-workspace"};
    state.projects = [
      {id:workerId,name:target.name,target,assistant:{...assistant,name:target.name+" · 助理",followProjectName:true,workspaceId:"fixture-assistant-workspace"},policies:[],botMessages:[],memory:"",createdAt:now},
      {id:controllerId,name:"主控 Agent",target,assistant,policies:[],botMessages:[],memory:"",createdAt:now,chatSessionId:"controller-empty-0",
        controller:{enabled:false,intervalSeconds:60,maxWorkers:3,preferences:"",rules:[],memories:[],since:now,phase:"idle",context:{sessions:[{id:"controller-history-0",startedAt:now-1000,archivedAt:now},{id:"controller-empty-0",startedAt:now}]}}}
    ];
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
  state.inbox = [
    {
      chatId: "qa",
      messageId: "qa:42",
      seq: 42,
      time: now,
      senderName: "测试用户",
      preview: "请汇总本轮设备接入回归结果。",
      kind: "mention",
    },
    {
      chatId: "owner",
      messageId: "owner:8",
      seq: 8,
      time: now - 3600000,
      senderName: "测试负责人",
      preview: "确认预约时间后再发送日程。",
      kind: "direct",
    },
  ];
  state.messages.find((m) => m.id === "qa:42")!.mentions = [
    state.account!.username,
  ];
  state.messages.push(...normalizeMessages({ data: [
    { seqId: 43, senderUid: state.account!.username, senderName: "当前用户", content: "收到，我来核对。\n" + "补充回归结果与失败用例。".repeat(24), gmtCreated: now },
    { seqId: 44, senderUid: state.account!.username, senderName: "当前用户", msgType: "file", content: JSON.stringify({ fileId: "layout-file", name: "本轮回归结果.md", size: 2048 }), gmtCreated: now },
  ] }, "qa", state.account!.username));
  const broadcast = normalizeMessages({ data: [{ seqId: 21, senderUid: "alice", senderName: "通知发布人", content: "@所有人 请关注本轮回归通知", atWho: "all", gmtCreated: now - 7200000 }] }, "triage", state.account!.username)[0]!;
  state.messages.push(broadcast);
  const broadcastInbox = attention(state.chats.find(c => c.id === "triage")!, broadcast, state.account!.username);
  if (broadcastInbox) state.inbox.push(broadcastInbox);
  if (process.env.FIXTURE_REPLY_SUGGESTIONS === "1") {
    state.replies = ["qa", "qa", "owner", "triage"].map((chatId,i)=>({
      id:"suggestion-"+i,runId:"suggestion-run-"+i,chatId,at:["test-user"],state:"draft",
      text:["回归结果已核对：8 项通过，2 项待复测。\n下一步补充失败用例日志。", "补充说明：请使用设备 D42 重新验证。", "预约时间已核对，可以安排评审。", "历史对话的回归记录已补齐。 "][i]!,
    }));
    // Two historical drafts coexist with a single reviewed latest recommendation.
    for(const [i,chatId] of [[0,"qa"],[2,"owner"],[3,"triage"]] as const) {
      const m={id:`reply-source-${i}`,chatId,seq:1000+i,senderId:"test-user",senderName:"测试同事",text:"请核对这次回归结果",time:now,own:false,mentions:[state.account!.username]};
      state.messages.push(m);
      const r=state.replies[i]!;
      r.unanswered={verifiedAt:now,contextVersion:replyContextVersion(state,chatId,[m.id]),sourceIds:[m.id],sourceVersion:unansweredSourceVersion(state,[m.id]),snapshot:replySnapshot(state,chatId),latestMessageId:m.id,outgoingCount:0,replyCount:0};
    }
    const recommended=state.replies[0]!;
    recommended.recommendation={confidence:.95,owner:state.account!.username,controllerId:state.projects.find(p=>p.controller)?.id ?? "fixture-controller",
      sourceIds:recommended.unanswered!.sourceIds,snapshot:recommended.unanswered!.snapshot,text:recommended.text,verifiedAt:now,reason:"进展有依据，发送前请确认"};
    state.inbox = state.inbox.filter(i=>i.chatId!=="triage");
    state.outgoingMessages=[];
  }
  state.coverage = "已按最近 15 天筛选";
  state.lastSync = now;
  state.lastSyncAdded = 3;
};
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
    if (path.endsWith("/files/preview") && url.searchParams.get("key")?.startsWith("im:sent-")) {
      await binaryRoute(controllerWorkbench,"files/preview",req,res,resolve("."),url);
      return;
    }
    if (path.endsWith("/bots/avatar") || path.endsWith("/files/preview")) {
      res.setHeader("Content-Type", "image/png");
      res.end(await readFile(resolve("assets/bot-avatars/2.png")));
      return;
    }
    if (path.endsWith("/files/content")) {
      const key=url.searchParams.get("key");
      const name=key?.startsWith("doc:") ? "云文档样本.txt" : "对话附件样本.txt";
      downloads.push({key,state:"downloaded",size:24,name,downloadedAt:Date.now()});
      res.setHeader("Content-Type","application/octet-stream");
      res.setHeader("Content-Disposition","attachment; filename*=UTF-8''"+encodeURIComponent(name));
      res.end("original browser file bytes");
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
    if (path.endsWith("/messages/send-file")) {
      controllerWorkbench.store.state=state;
      res.setHeader("Content-Type","application/json");
      await binaryRoute(controllerWorkbench,"messages/send-file",req,res,resolve("."),url);
      return;
    }
    if (path.endsWith("/files/upload")) {
      const chunks:Buffer[]=[];
      for await (const b of req) chunks.push(Buffer.from(b));
      const bytes=Buffer.concat(chunks);
      fixtureUploads.push({name:url.searchParams.get("name"),bytes:bytes.length,content:bytes.toString("base64")});
      res.setHeader("Content-Type", "application/json");
      res.end('{"ok":true}');
      return;
    }
    if(path.endsWith("/fixture/uploads")) {
      res.setHeader("Content-Type","application/json");res.end(JSON.stringify(fixtureUploads));return;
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
        workProgress: controllerWorkbench.controller.activity ? controllerWorkbench.progress : workProgress(state),
        handoff: browserMemory ? { phase: "standby", revision: 1, otherActive: false, message: "" } : controllerWorkbench.handoff?.status,
        backgroundActivity: controllerWorkbench.controller.backgroundActivity,
        controllerActivities: controllerWorkbench.controller.currentActivities,
        replyActivity:controllerWorkbench.controller.unanswered.activity,
        botAuthenticated: !!state.account,
        downloads,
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
    else if (route === "navigation") output = {projects:navigationProjects(state),account:state.account,botAuthenticated:!!state.account,newTodos:workProgress(state).newTodos};
    else if (route === "fixture/controller-start" && process.env.FIXTURE_MESSAGE_EXPERIENCE === "1") {
      controllerWorkbench.store.state=state;
      if (controllerTask) throw Error("fixture controller is already running");
      const p=controllerWorkbench.controller.project!;
      if (input.enabled !== undefined) p.controller!.enabled=!!input.enabled;
      controllerTask=controllerWorkbench.controller.run(input.text ?? "请核对设备重连后的回归记录").finally(()=>{controllerTask=undefined;});
      void controllerTask.catch(()=>{});
      output={ok:true};
    }
    else if (route === "fixture/controller-release" && process.env.FIXTURE_MESSAGE_EXPERIENCE === "1") {
      releaseController?.(); releaseController=undefined;
      await controllerTask;
      output={ok:true,calls:controllerCalls};
    }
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
    else if ((route?.startsWith("controller/") || route === "messages/send" || route === "todos/track-resolution" || route === "todos/confirm-merge" || route === "todos/retry-merge-validation" || route === "todos/transition" || route === "todos/seen" || route === "todos/auto-progress" || route === "chats/block" || route === "projects/create" || route === "projects/assistant" || route === "projects/remove")) {
      controllerWorkbench.store.state = state;
      output = await projectRoute(controllerWorkbench, route, req.method === "GET", input);
    } else if (route === "dismiss") {
      controllerWorkbench.store.state = state;
      await controllerWorkbench.dismiss(input.ids);
    }
    else if (route === "fixture/add-todo") {
      state.todos.push({...state.todos[0]!, id:crypto.randomUUID(), title:"新增回归待办", createdAt:Date.now()});
    }
    else if (route === "fixture/reply-update" && process.env.FIXTURE_REPLY_SUGGESTIONS === "1") {
      if (input.failNext) failNextText=true;
      if (input.id) state.replies.find(r=>r.id===input.id)!.text=input.text;
    }
    else if (route === "platforms") output = {platforms:[{id:"workbench",name:"智能测试工作台",base:"http://workbench.fixture",username:state.account?.username,connected:true,capabilities:["云端项目","云端 Agent"]},{id:"memory",name:"记忆中心",base:"http://memory.fixture",username:state.account?.username,connected:false,capabilities:["知识库","MCP","技能","文件服务"]}]};
    else if (route === "memory/status" || route === "memory/connect") output = {base:"http://memory.fixture",username:state.account?.username,connected:false,requests:[],error:"模拟环境未连接外部平台"};
    else if (route === "memory/catalog") output = {skills:[],mcps:[]};
    else if (route === "catalog") output = catalog;
    else if (route === "login") {
      state.account = { username: input.username, network: input.network };
      seed();
    } else if (route === "sync") state.lastSync = Date.now();
    else if (route === "pause") {
      state.paused = input.paused;
      state.authRecovery = undefined;
    }
    else if (route === "projects/associate") {
      const p = state.projects.find((p) => p.id === input.id)!;
      for (const chatId of input.chatIds) {
        state.bindings = state.bindings.filter((b) => b.chatId !== chatId);
        state.bindings.push({
          chatId,
          projectId: p.id,
          target: p.target,
          since: Date.now(),
        });
      }
    } else if (route === "projects/bot") {
      const p = state.projects.find((p) => p.id === input.id)!,
        b = state.bots.find((b) => b.id === input.channelId)!;
      p.bot = {
        channelId: b.id,
        appId: b.appId,
        mode: "local",
        state: "online",
        nameSynced: true,
      };
      b.name = p.name + "助理";
    } else if (route === "projects/unbind-bot")
      state.projects.find((p) => p.id === input.id)!.bot = undefined;
    else if (route === "bots/sync") output = { items: state.bots };
    else if (route === "files/download") {
      if (input.key.startsWith("im:sent-")) {
        const attachment = state.messages.find(m => m.attachment?.key === input.key)!.attachment!;
        controllerWorkbench.files.register(state.account!.username, attachment);
        await projectRoute(controllerWorkbench, route, false, input);
      }
      downloads.push({
        key: input.key,
        state: "downloaded",
        size: 2048,
        downloadedAt: Date.now(),
      });
    } else if (route === "office/root") state.documentRoot = input;
    else if (route === "unbind")
      state.bindings = state.bindings.filter((b) => b.chatId !== input.chatId);
    else if (route === "history")
      output = state.messages.filter((m) => m.chatId === input.chatId);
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
      state.replies.push({
        id: "fixture-reply",
        runId: id,
        chatId: "qa",
        at: ["test-user"],
        state: "draft",
        text: "[HikWork · 模拟] 回归检查结束，结果等待人工核对。",
      });
    } else if (route === "reply")
      state.replies.find((r) => r.id === input.id)!.state = "sent";
    else if (route === "office/list")
      output = {
        items:
          input.kind === "calendars"
            ? [{ calendarNo: "demo-calendar", title: "测试日历" }]
            : input.kind === "documents"
              ? !input.folder || input.folder === "fixture-root"
                ? [
                    {
                      type: "FOLDER",
                      token: "fixture-child",
                      folderToken: "fixture-child",
                      name: "回归测试",
                    },
                    {
                      type: "FILE",
                      token: "fixture-doc",
                      name: "测试说明.md",
                      attachment: {
                        key: "doc:fixture-doc",
                        source: "doc",
                        kind: "file",
                        name: "测试说明.md",
                        size: 1024,
                        fileId: "fixture-doc",
                      },
                    },
                  ]
                : [
                    {
                      type: "FILE",
                      name: "回归报告.md",
                      token: "fixture-report",
                      attachment: {
                        key: "doc:fixture-report",
                        source: "doc",
                        kind: "file",
                        name: "回归报告.md",
                        size: 3072,
                        fileId: "fixture-report",
                      },
                    },
                  ]
              : [
                  {
                    title: "设备回归评审",
                    startTime: Date.now(),
                    address: "测试会议室",
                    calendarTitle: "测试日历",
                  },
                ],
      };
    else if (route === "office/preview")
      output = { id: "preview", summary: input };
    else if (route === "logout") {
      state = emptyState();
    } else if (route === "projects/policies")
      state.projects.find((p) => p.id === input.id)!.policies = input.policies;
    else if (route === "cloud/catalog") {
      res.statusCode = 401;
      output = { error: "模拟环境未连接云端账号" };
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
