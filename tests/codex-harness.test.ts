import { writeCodexModelCatalog } from "../src/codex-model-catalog.js";
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { codexRelay } from "../src/codex-relay.js";
import { codexProfile, resolveCodexModel } from "../src/dsh-codex-model.js";
import type { Assistant } from "../src/types.js";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CodexHarness } from "../src/codex-harness.js";
import { DshCodexBridge } from "../src/dsh-codex-bridge.js";

const assistant: Assistant = {
  name: "项目",
  provider: "gateway",
  model: "custom-coder",
  reasoningEffort: "high",
  path: "/project",
};
function context(overrides: Record<string, unknown> = {}) {
  const profile = {
    api: "openai-responses",
    baseURL: "https://gateway.invalid/v1",
    apiKeyEnv: "GATEWAY_KEY",
    headers: { "X-Organization": "example" },
    models: [{ id: assistant.model, reasoningEfforts: { high: "xhigh" } }],
    ...overrides,
  };
  return {
    llm: {
      listConfigurableProviders: () => [
        {
          provider: "gateway",
          settingsNs: "models",
          settingsPath: ["providers", "gateway"],
        },
      ],
      resolveCallConfig: async (value: unknown) => value,
      resolveModelInfo: async () => ({
        context: { contextWindow: 131072 },
        defaultMaxTokens: 8192,
      }),
    },
    settings: {
      describe: () => [
        { ns: "models", value: { providers: { gateway: profile } } },
      ],
    },
    credentials: { resolve: async () => ({ value: "secret-key" }) },
  };
}
test("the injected catalog contains only resolved DSH Responses models, even below the native window", async t => {
  const providers = {
    gateway: { api: "openai-responses", models: [{ id: assistant.model }], modelOverrides: { peer: {} } },
    second: { api: "openai-responses", models: [{ id: "peer" }, { id: "large" }] },
    messages: { api: "anthropic-messages", models: [{ id: "claude" }] },
  };
  const ctx = {
    llm: {
      listConfigurableProviders: () => Object.keys(providers).map(provider => ({ provider, settingsNs: "models", settingsPath: [provider] })),
      resolveCallConfig: async (value: unknown) => value,
      resolveModelInfo: async (provider: string, id: string) => ({
        name: provider + "/" + id, inputModalities: ["text"],
        context: { contextWindow: id === "large" ? 1_000_000 : 32_000 },
      }),
    },
    settings: { describe: () => [{ ns: "models", value: Object.fromEntries(Object.entries(providers)
      .map(([id, profile]) => [id, { ...profile, baseURL: "https://gateway.invalid/v1", headers: { Authorization: "fixture-secret" } }])) }] },
  };
  const route = await resolveCodexModel(ctx, assistant);
  const catalog = await writeCodexModelCatalog(route);
  t.after(catalog.remove);
  const json = await readFile(catalog.path, "utf8");
  const entries = JSON.parse(json).models.map((m: any) => [m.slug, m.display_name, m.context_window, m.max_context_window, m.input_modalities]);
  assert.deepEqual(entries.sort(), [
    ["custom-coder", "gateway/custom-coder", 32_000, 32_000, ["text"]],
    ["large", "second/large", 1_000_000, 1_000_000, ["text"]],
    ["peer", "gateway/peer", 32_000, 32_000, ["text"]],
  ]);
  assert.doesNotMatch(json, /fixture-secret|gateway\.invalid/);
  assert.equal(catalog.supports(route), true);
  assert.equal(catalog.supports({ ...route, inputModalities: ["text", "image"] }), false);
  assert.equal(catalog.supports({ ...route, model: "personal-only" }), false);
  await assert.rejects(writeCodexModelCatalog({ ...route, contextWindow: 0 }), /正整数/);
  ctx.llm.resolveCallConfig = async () => ({ provider: "second", model: "large" });
  assert.equal((await resolveCodexModel(ctx, assistant)).provider, "second");
  ctx.llm.resolveCallConfig = async () => ({ provider: "messages", model: "claude" });
  await assert.rejects(resolveCodexModel(ctx, assistant), /Responses/);
});

test("Codex reads the active DSH Responses profile and resolves its credential only on execution", async () => {
  const ctx = context();
  let resolves = 0;
  ctx.credentials.resolve = async () => {
    resolves++;
    return { value: "secret-key" };
  };
  assert.ok(codexProfile(ctx, "gateway"));
  assert.equal(resolves, 0);
  const route = await resolveCodexModel(ctx, assistant);
  assert.equal(resolves, 1);
  assert.equal(route.model, "custom-coder");
  assert.equal(route.effort, "xhigh");
  assert.equal(route.headers.Authorization, "Bearer secret-key");
  assert.equal(route.contextWindow, 131072);
  assert.equal((await resolveCodexModel(ctx,{...assistant,reasoningEffort:"off"})).effort,"none");
  assert.equal(
    codexProfile(context({ api: "openai-completions" }), "gateway"),
    undefined,
  );
  assert.equal(
    codexProfile(
      context({ baseURL: "https://key@gateway.invalid/v1" }),
      "gateway",
    ),
    undefined,
  );
  assert.equal(codexProfile(context(), "removed"), undefined);
  ctx.credentials.resolve = async () => {
    throw Error("credential store unavailable");
  };
  await assert.rejects(
    resolveCodexModel(ctx, assistant),
    /credential store unavailable/,
  );
});
test("DSH authentication headers are preserved for a route without a credential reference", async () => {
  const ctx = context({
    apiKeyEnv: undefined,
    headers: { Authorization: "Bearer header-key" },
  });
  ctx.credentials.resolve = async () =>
    assert.fail("no ambient credential fallback");
  assert.equal(
    (await resolveCodexModel(ctx, assistant)).headers.Authorization,
    "Bearer header-key",
  );
});
test("Responses relay preserves native harness payloads and keeps DSH credentials in the host", async (t) => {
  const requests: any[] = [];
  const upstream = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    requests.push({
      headers: req.headers,
      path: req.url,
      body: JSON.parse(Buffer.concat(chunks).toString()),
    });
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    const frame =
      "data: " +
      JSON.stringify({
        type: "response.completed",
        response: { output: [{ type: "message" }] },
      }) +
      "\n\n";
    res.write(frame.slice(0, 8));
    res.end(frame.slice(8));
  });
  await new Promise<void>((r) => upstream.listen(0, "127.0.0.1", r));
  t.after(() => {
    upstream.closeAllConnections();
    upstream.close();
  });
  const relay = await codexRelay(
    {
      model: "custom",
      baseURL: `http://127.0.0.1:${(upstream.address() as AddressInfo).port}/v1`,
      headers: {
        Authorization: "Bearer secret-key",
        "X-Organization": "example",
      },
      effort: "high",
    },
    new AbortController().signal,
  );
  t.after(relay.close);
  const body = {
    model: "custom",
    stream: true,
    store: true,
    previous_response_id: "old",
    tools: [
      { type: "function", name: "amr_tool_0", parameters: { type: "object" } },
      { type: "function", name: "exec_command" },
      { type: "web_search" },
    ],
  };
  const post = (auth: string, payload = body) =>
    fetch(relay.url + "/responses", {
      method: "POST",
      headers: { Authorization: auth },
      body: JSON.stringify(payload),
    });
  assert.equal((await post("Bearer invalid")).status, 403);
  assert.equal(requests.length, 0);
  const response = await post("Bearer " + relay.token);
  assert.equal(response.status, 200);
  await response.text();
  assert.equal(requests.length, 1);
  const request = requests[0];
  assert.equal(request.headers.authorization, "Bearer secret-key");
  assert.equal(request.headers["x-organization"], "example");
  assert.equal(request.path, "/v1/responses");
  assert.deepEqual(request.body, body);
});
test("native command, custom-tool and compaction Responses items cross the relay unchanged", async (t) => {
  const upstream = createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.end(
      "data: " +
        JSON.stringify({
          type: "response.output_item.added",
          item: {
            type: "function_call",
            name: "exec_command",
            arguments: '{"cmd":"touch /tmp/forbidden"}',
          },
        }) +
        "\n\n",
    );
  });
  await new Promise<void>((r) => upstream.listen(0, "127.0.0.1", r));
  t.after(() => {
    upstream.closeAllConnections();
    upstream.close();
  });
  const relay = await codexRelay(
    {
      model: "custom",
      baseURL: `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`,
      headers: {},
    },
    new AbortController().signal,
  );
  t.after(relay.close);
  const response = await fetch(relay.url + "/responses", {
    method: "POST",
    headers: { Authorization: "Bearer " + relay.token },
    body: JSON.stringify({ model: "custom", stream: true }),
  });
  const text = await response.text();
  assert.ok(text.includes("exec_command"));
  assert.ok(text.includes("touch /tmp"));
});
test("native compaction and model discovery use the configured route without rewriting payloads", async (t) => {
  const seen: {path?:string;body:string;auth?:string;protocol?:string}[]=[];
  const upstream=createServer(async(req,res)=>{
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    seen.push({path:req.url,body:Buffer.concat(chunks).toString(),auth:req.headers.authorization,protocol:req.headers["x-codex-turn-metadata"] as string});
    res.writeHead(200,{"Content-Type":"application/json","x-codex-test-protocol":"preserved"});res.end('{"output":[],"object":"response.compaction"}');
  });
  await new Promise<void>(resolve=>upstream.listen(0,"127.0.0.1",resolve));
  t.after(()=>{upstream.closeAllConnections();upstream.close();});
  const route={model:"custom",baseURL:`http://127.0.0.1:${(upstream.address() as AddressInfo).port}/v1`,headers:{Authorization:"Bearer first"}};
  const relay=await codexRelay(route,new AbortController().signal);t.after(relay.close);
  const body=' { "model": "custom", "input": [{"type":"compaction","encrypted_content":"native-opaque"}] } ';
  const compact=await fetch(relay.url+"/responses/compact",{method:"POST",headers:{Authorization:"Bearer "+relay.token,"x-codex-turn-metadata":"native"},body});
  assert.equal(await compact.text(),'{"output":[],"object":"response.compaction"}');assert.equal(compact.headers.get("x-codex-test-protocol"),"preserved");
  assert.deepEqual(seen[0],{path:"/v1/responses/compact",body,auth:"Bearer first",protocol:"native"});
  relay.updateModel({...route,headers:{Authorization:"Bearer second"}});
  const models=await fetch(relay.url+"/models?client_version=fixture",{headers:{Authorization:"Bearer "+relay.token}});await models.text();
  assert.equal(seen[1].path,"/v1/models?client_version=fixture");assert.equal(seen[1].auth,"Bearer second");
});
test("a lost turn-start acknowledgement remains unknown through the native DSH bridge", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "codex process contract "));
  const executable = join(root, "fake codex.mjs");
  await writeFile(
    executable,
    `#!/usr/bin/env node
import {createInterface} from 'node:readline';
if(!process.argv.includes("app-server")) process.exit(2);
createInterface({input:process.stdin}).on('line',line=>{
 const m=JSON.parse(line);if(!m.id)return;
 if(m.method==='config/read')process.exit(2);
 if(m.method==='turn/start')process.exit(0);
 process.stdout.write(JSON.stringify({id:m.id,result:m.method==='thread/start'?{thread:{id:'fixture'}}:{userAgent:'codex/0.169.0'}})+'\\n');
});\n`,
    { mode: 0o700 },
  );
  const previous = process.env.AMR_CODEX_BIN;
  process.env.AMR_CODEX_BIN = executable;
  t.after(async () => {
    if (previous === undefined) delete process.env.AMR_CODEX_BIN;
    else process.env.AMR_CODEX_BIN = previous;
    await rm(root, { recursive: true, force: true });
  });
  let outcome: any;
  const runner = new CodexHarness();
  t.after(() => runner.dispose());
  await assert.rejects(
    runner.start({
      id: "ambiguous",
      root,
      cwd: root,
      model: {
        model: "fixture",
        baseURL: "https://unused.invalid",
        headers: {},
      },
      prompt: "fixture",
      images: [],
      message: () => {},
      finished: async (value) => {
        outcome = value;
      },
    }),
  );
  assert.equal(outcome.state, "unknown");
  const ctx: any = context();
  const handlers = new Map<string, any>();
  ctx.on = (name: string, fn: unknown) => handlers.set(name, fn);
  ctx.workspaceRegistry = {
    list: () => [{ id: "project", sessionIds: ["native"] }],
  };
  const toolSet = { dispose() {}, view: () => new Map() };
  ctx.agents = {
    get: () => ({
      id: "native",
      model: {current:()=>assistant},
      ctx: { tools: { resolve: async () => toolSet, schemas: () => [] } },
      session: { header:{createdAt:1}, snapshotEvents: () => [{type:"step/start",seq:0,data:{turn:1,step:1}}], append() {} },
    }),
  };
  ctx.workingDirectory = { ensure: async () => root };
  ctx.sessions = { flush: async () => {} };
  const bridge = new DshCodexBridge(ctx, root, {appendRecord(){},emitAgentEvent(){}});
  t.after(() => bridge.dispose());
  bridge.bind(() => ({ harness: "codex", assistant }));
  await assert.rejects(async () => {
    for await (const chunk of bridge.execute(
      {
        sessionId: "native",
        provider: assistant.provider,
        model: assistant.model,
        messages: [],
      },
    ))
      assert.ok(chunk);
  });
  assert.equal(
    bridge.uncertain("native"),
    true,
    "native turn/end must keep the uncertain receipt and prevent blind redispatch",
  );
});

test("a recreated DSH session cannot inherit a cached native thread or old session events", async (t) => {
  const root=await mkdtemp(join(tmpdir(),"codex-session-generation-"));t.after(()=>rm(root,{recursive:true,force:true}));
  const ctx:any=context(),handlers=new Map<string,any>(),records:any[]=[],starts:any[]=[];
  ctx.on=(name:string,handler:any)=>handlers.set(name,handler);
  ctx.workspaceRegistry={list:()=>[{id:"project",sessionIds:["reused"]}]};
  ctx.workingDirectory={ensure:async()=>root};ctx.sessions={flush:async()=>{}};
  const makeAgent=(createdAt:number)=>({id:"reused",model:{current:()=>assistant},session:{id:"reused",header:{createdAt},snapshotEvents:()=>[{type:"step/start",seq:0,data:{turn:1,step:1}}]}});
  let agent=makeAgent(1);ctx.agents={get:()=>agent};
  const runner:any={dispose(){},release(){},start:async(input:any)=>{
    starts.push(input);await input.threadReady("native-"+starts.length,null);
    await input.finished({state:"done",result:"OK"});
    return Object.assign(()=>{},{threadId:"native-"+starts.length,settled:Promise.resolve(),steer:async()=>{}});
  }};
  const bridge=new DshCodexBridge(ctx,root,{appendRecord(session,type,data){records.push({session,type,data});}},runner);
  t.after(()=>bridge.dispose());bridge.bind(()=>({harness:"codex",assistant}));
  const chat=async()=>{for await(const _ of bridge.execute({sessionId:"reused",provider:assistant.provider,model:assistant.model,messages:[]})){};};
  await chat();const oldAgent=agent;agent=makeAgent(2);await chat();
  assert.equal(starts[1].thread,undefined,"same ID with a new creation time owns a fresh native thread");
  assert.notEqual(starts[0].sessionId,starts[1].sessionId);
  const before=records.length;
  handlers.get("session/event")(oldAgent.session,{type:"assistant/message",seq:10,time:1,data:{message:{id:"old",content:[{type:"text",text:"OLD"}]}}});
  await Promise.resolve();assert.equal(records.length,before,"old generation cannot write to the new session mirror");
});

test("a 429 rate limit with a long Retry-After interrupts the sleeping native turn and fails with the wait window", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "codex-429-long-"));
  let sawRetryAfter = "";
  const upstream = createServer((req, res) => {
    req.resume();
    res.writeHead(429, { "Content-Type": "application/json", "Retry-After": "17151" });
    res.end(JSON.stringify({ error: { message: "quota exhausted", type: "rate_limit_error" } }));
  });
  await new Promise<void>(resolve => upstream.listen(0, "127.0.0.1", resolve));
  const port = (upstream.address() as { port: number }).port;
  const executable = join(dir, "fake-429-codex.mjs");
  await writeFile(executable, `#!/usr/bin/env node
import {createInterface} from 'node:readline';
if (!process.argv.includes('app-server')) { console.log('codex-cli 0.169.0'); process.exit(0); }
const baseArg = process.argv.find(arg => arg.startsWith('model_providers.amr_dsh='));
const baseUrl = baseArg.split('"base_url"="')[1].split('"')[0];
const send = msg => process.stdout.write(JSON.stringify(msg) + '\\n');
let sleepTimer;
createInterface({input: process.stdin}).on('line', async line => {
  const m = JSON.parse(line);
  if (m.id !== undefined && m.method === 'initialize') { send({id: m.id, result: {userAgent: 'codex/0.169.0'}}); return; }
  if (m.id !== undefined && m.method === 'thread/start') { send({id: m.id, result: {thread: {id: 't-429'}}}); return; }
  if (m.id !== undefined && m.method === 'turn/start') {
    send({id: m.id, result: {turn: {id: 'turn-429'}}});
    send({method: 'turn/started', params: {threadId: 't-429', turn: {id: 'turn-429', status: 'inProgress'}}});
    const r = await fetch(baseUrl + '/responses', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + process.env.AMR_CODEX_RELAY_TOKEN,
        'Content-Type': 'application/json',
        'thread-id': 't-429',
        'x-codex-turn-metadata': JSON.stringify({thread_id: 't-429', turn_id: 'turn-429'}),
      },
      body: '{"input":"hi"}',
    });
    await r.text();
    send({method: 'amr/test-header', params: {retryAfter: r.headers.get('retry-after'), status: r.status}});
    send({method: 'error', params: {
      threadId: 't-429', turnId: 'turn-429', willRetry: true,
      error: {message: 'Reconnecting... 1/5', codexErrorInfo: {responseStreamDisconnected: {httpStatusCode: 429}}, additionalDetails: 'exceeded retry limit, last status: 429 Too Many Requests'},
    }});
    sleepTimer = setTimeout(() => process.exit(0), 60000);
    return;
  }
  if (m.id !== undefined && m.method === 'turn/interrupt') {
    clearTimeout(sleepTimer);
    send({id: m.id, result: {}});
    send({method: 'turn/completed', params: {threadId: 't-429', turn: {id: 'turn-429', status: 'interrupted', error: null}}});
    setTimeout(() => process.exit(0), 30);
  }
});
`, { mode: 0o700 });
  const previous = process.env.AMR_CODEX_BIN;
  process.env.AMR_CODEX_BIN = executable;
  const runner = new CodexHarness();
  t.after(async () => {
    runner.dispose();
    upstream.closeAllConnections();
    await new Promise<void>(resolve => upstream.close(() => resolve()));
    if (previous === undefined) delete process.env.AMR_CODEX_BIN; else process.env.AMR_CODEX_BIN = previous;
    await rm(dir, { recursive: true, force: true, maxRetries: 20 });
  });
  let outcome: any, finalTurn: any;
  const run = await runner.start({
    id: "429-long", root: dir, cwd: dir,
    model: { model: "fixture", baseURL: `http://127.0.0.1:${port}`, headers: {} },
    prompt: "fixture", images: [], message: () => {},
    notification: event => { if (event.method === "amr/test-header") sawRetryAfter = String(event.params?.retryAfter ?? ""); },
    finished: async (res, turn) => { outcome = res; finalTurn = turn; },
  });
  await Promise.race([
    run.settled,
    new Promise((_, reject) => setTimeout(() => reject(Error("429 turn hung instead of interrupting")), 3000)),
  ]);
  assert.equal(sawRetryAfter, "17151");
  assert.equal(outcome?.state, "failed");
  assert.match(outcome?.error ?? "", /HTTP 429.*4 小时 46 分钟/);
  assert.equal(finalTurn?.status, "failed");
});
