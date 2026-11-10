// Run with the installed DSH Electron binary in Node mode; no live profile or model requests.
import assert from "node:assert/strict";
import { readFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

const sdk = process.argv[2] ?? "/Applications/DeepSeek Harness.app/Contents/Resources/app.asar/dsh/node_modules";
const load = name => import(pathToFileURL(join(sdk, name, "lib/index.js")));
const { Context } = await load("@deepseek-ai/cordis");
const { LocalAttachmentStore } = await load("@deepseek-ai/dsh-attachment-local");
const { contentHasImage, projectImagesForTextModel } = await load("@deepseek-ai/dsh-llm");
const { TokenMeter } = await load("@deepseek-ai/dsh-token-meter");
const { Session } = await load("@deepseek-ai/dsh-session");
await mkdir(".runtime", { recursive: true });
const root = await mkdtemp(resolve(".runtime/controller-image-contract-"));
try {
  const outfile = join(root, "host.mjs");
  await build({ entryPoints: ["src/dsh.ts"], outfile, bundle: true, platform: "node", format: "esm", packages: "external" });
  const { DshHost } = await import(pathToFileURL(outfile));
  const attachments = new LocalAttachmentStore(new Context(), { dshHome: root });
  const meterContext = new Context();
  meterContext.provide("sessionProjections", { register() {} });
  const tokenMeter = new TokenMeter(meterContext);
  const bytes = await readFile("assets/bot-avatars/2.png");
  let submitted = false;
  let workerInput, allowed;
  let verifying = false;
  const handlers = new Map();
  const hostContext = { on: (name, fn) => handlers.set(name, fn), attachments, tokenMeter,
    agents: {get: () => ({model:{select(){},current:()=>({provider:"fixture",model:"vision"})},ctx: {tools: {restrict: ({allow}) => {allowed = allow;}}}})},
    sessionController: {create: async () => ({sessionId: "worker-image-contract"}), agents: {},
      prompt: async request => {workerInput = request;}},
    llm: {
    resolveCallConfig: async () => ({provider: "fixture", model: "vision"}),
    resolveModelInfo: async () => ({ inputModalities: ["text", "image"], context: { contextWindow: 1000000 }, defaultMaxTokens: 64000 }),
    stream: async function* (input) {
      submitted = true;
      const content = input.messages[0].content;
      assert.ok(contentHasImage(content));
      assert.deepEqual(input.tools, []);
      assert.equal(input.maxTokens, 64000);
      const ref = content.find(block => block.type === "image").attachment;
      assert.match(ref.attachmentId, /^sha256:/);
      const stored = await attachments.readImage(ref, input.signal);
      assert.ok(stored.data.byteLength > 0);
      const request = await attachments.readImageRequest(ref, { width: ref.width, height: ref.height, maxBytes: ref.bytes }, input.signal);
      assert.ok(request.data.byteLength > 0);
      assert.ok(request.mediaType.startsWith("image/"));
      assert.equal(contentHasImage(projectImagesForTextModel(input.messages)[0].content), false);
      yield { type: "text-delta", text: verifying ? JSON.stringify({confidence:.999,supported:true,lowRisk:true,alreadyAnswered:false,waitRequested:false,recipientClear:true,reason:"synthetic receipt"}) : '{"state":"read","detail":"synthetic provider receipt"}' };
      yield { type: "finish", reason: { kind: "stop" } };
    },
  } };
  const host = new DshHost(hostContext, root, resolve("."));
  const assistant = { provider: "fixture", model: "vision", name: "fixture", workspaceId: "fixture", path: root };
  assert.equal((await host.readImage(assistant, { bytes, mime: "image/png", name: "fixture.png" }, "same-chat context", new AbortController().signal)).state, "read");
  assert.ok(submitted);
  verifying = true;
  const verified = await host.verifyReply(assistant, '{"proposal":{"text":"Use HTTPS"}}', [{bytes,mime:"image/png",name:"fixture.png",sourceId:"source-image"}], new AbortController().signal);
  assert.equal(verified.supported, true);
  verifying = false;
  console.log("PASS: independent verifier receives decodable original image through installed SDK; tools disabled, provider mocked");
  await assert.rejects(host.readImage(assistant, { bytes: Buffer.from("corrupt"), mime: "image/png", name: "bad.png" }, "{}", new AbortController().signal));
  await host.start({kind: "local", workspaceId: "fixture", path: root, name: "fixture"}, assistant,
    "# 调查简报\n核对原图", "image-request", async () => {}, false, true, "standard",
    [{bytes, mime: "image/png", name: "fixture.png", sourceId: "source-image"},
      {bytes: await readFile("assets/bot-avatars/1.png"), mime: "image/png", name: "fixture.png", sourceId: "second-source"}],
    undefined, "amr-result");
  assert.deepEqual(allowed, ["read", "glob", "grep"]);
  assert.ok(contentHasImage(workerInput.content));
  const admitted = await attachments.admitPromptContent(workerInput.content);
  assert.equal(workerInput.content[2].data, bytes.toString("base64"));
  assert.equal(workerInput.content[2].mediaType, "image/png");
  // DSH 0.2.2 accepts already admitted references idempotently; uploads still carry bytes.
  assert.deepEqual(await attachments.admitPromptContent(admitted),admitted);
  assert.equal(workerInput.content[1].text, "本条消息上方的第 1 张图片对应来源消息 source-image。点击缩略图可查看原图。");
  assert.equal(workerInput.content[3].text, "本条消息上方的第 2 张图片对应来源消息 second-source。点击缩略图可查看原图。");
  assert.notEqual(admitted[2].attachment.attachmentId, admitted[4].attachment.attachmentId);
  // Restore the host after admission but before the first model step.
  new DshHost(hostContext, root, resolve("."));
  const session = Session.create(workerInput.sessionId);
  const agent = {model:{current:()=>({provider:"fixture",model:"vision"})},id: session.id, session, ctx: {tools: {restrict() {}}}};
  const preStep = messages => handlers.get("agent/pre-step")({agent, signal: new AbortController().signal},
    async () => ({kind: "enter", messages}));
  const userInput = {id: "business-brief", role: "user", source: {kind: "user", rpcId: workerInput.requestId}, content: admitted};
  const decision = await preStep([userInput]);
  for (const message of decision.messages) session.append("user/message", message, {surfaceOp: "append"});
  const replay = Session.create(session.id, session.snapshotEvents(), session.header).deriveMessages();
  assert.deepEqual(replay.filter(message => message.source.kind === "user"), [userInput]);
  const rules = replay.find(message => message.source.kind === "amr-worker-report");
  assert.match(rules.content[0].text, /AMR_RESULT/);
  assert.match(rules.content[0].text, /sourceQuestions/);
  assert.match(rules.content[0].text, /questionItems/);
  assert.deepEqual((await preStep([])).messages, []);
  const followup = {...userInput, id: "human-followup", source: {kind: "user", rpcId: "other-request"}};
  assert.deepEqual((await preStep([followup])).messages, [followup]);
  console.log("PASS: installed DSH replays the image brief as the only human message and admits report instructions separately for its request");
  const persisted = JSON.parse(JSON.stringify(admitted[2].attachment));
  const restarted = new LocalAttachmentStore(new Context(), {dshHome: root});
  assert.ok((await restarted.readImage(persisted, new AbortController().signal)).data.byteLength > 0);
  console.log("PASS: worker prompt carries original image with source ID; durable reference readable after store restart; no live model calls");
  console.log("PASS: installed DSH image admission, decoding, normalized reference, request bytes, corrupt image rejection; model stream mocked");
} finally {
  await rm(root, { recursive: true, force: true });
}
