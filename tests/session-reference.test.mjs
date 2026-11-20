import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { codexInput } from "../src/codex-input.ts";
import { sessionMention } from "../src/session-reference-drag.ts";

const sdk = resolve(process.env.DSH_SDK ?? ".runtime/dsh-sdk/dsh/node_modules", "@deepseek-ai");
const load = name => import(pathToFileURL(join(sdk, name, "lib/index.js")));
const text = text => ({ type: "text", text });
const direct = content => ({ role: "user", source: { kind: "user" }, content });
const route = { provider: "fixture", model: "fixture" };
const signal = new AbortController().signal;

test("sidebar mentions match the installed DSH codec and send source messages as bounded Codex context", {
  skip: !existsSync(join(sdk, "dsh-session-reference/lib/index.js")) && !process.env.DSH_SDK,
}, async () => {
  const { Context } = await load("cordis");
  const { SessionReferenceResolver, parseSessionReferenceText, formatSessionReferenceMention } = await load("dsh-session-reference");
  const ctx = new Context();
  const source = "另一份对话/😀";
  const label = "设备]与\\路径";
  const mention = sessionMention(source, label);
  assert.equal(mention, formatSessionReferenceMention({ sessionId: source, label }));
  const reads = [];
  ctx.provide("sessionQuery", { readSurface: async id => {
    reads.push(id);
    if (id !== source) throw Error("missing session");
    return { session: { id, version: 4 }, capturedThroughSeq: 3, events: [
      { type: "user/message", data: direct([text("SOURCE_QUESTION")]) },
      { type: "assistant/message", data: { message: { content: [text("SOURCE_ANSWER")] } } },
      { type: "system/message", data: { content: [text("PRIVATE_SYSTEM_TEXT")] } },
    ] };
  } });
  new SessionReferenceResolver(ctx, { maxReferenceBytes: 65536 });
  const agent = { id: "destination", session: { id: "destination" } };
  const project = content => codexInput(ctx, [direct(content)], route, signal, { agent, parse: parseSessionReferenceText });
  const result = await project([text("请结合 " + mention), text(mention)]);
  assert.deepEqual(reads, [source]);
  assert.equal(result.orderedInputs[0].text, "请结合 @" + label);
  assert.equal(result.orderedInputs[1].text, "@" + label);
  assert.match(result.orderedInputs[2].text, /SOURCE_QUESTION/);
  assert.match(result.orderedInputs[2].text, /SOURCE_ANSWER/);
  assert.match(result.orderedInputs[2].text, /background information/);
  assert.doesNotMatch(result.prompt, /PRIVATE_SYSTEM_TEXT|dsh-session:/);
  const messages = [direct([text("请结合 " + mention), text(mention)])];
  const native = await ctx.waterfall(ctx, "agent/pre-step", { agent, messages, signal, modelSelection: route },
    async () => ({ kind: "enter", messages }));
  assert.equal(native.messages[1].source.kind, "session-reference");
  assert.deepEqual(native.messages.flatMap(m => m.content.map(b => b.text)), result.orderedInputs.map(i => i.text));
  await assert.rejects(project([text(sessionMention("destination", "当前"))]), /itself/);
  await assert.rejects(project([text(sessionMention("missing", "已删除"))]), /missing session/);
});
