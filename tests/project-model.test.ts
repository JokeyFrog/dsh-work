import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DshHost } from "../src/dsh.js";
import type { Assistant, Message } from "../src/types.js";

test("project triage and Bot chat use the model without creating native workspaces or sessions", async t => {
  const root = await mkdtemp(join(tmpdir(), "project-model-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, "MEMORY.md"), "已确认的项目事实", { mode: 0o600 });
  const requests: any[] = [];
  const responses = [
    { items: [{ title: "汇总", detail: "核对记录", action: "summarize", messageIds: ["m"] }] },
    { answer: "已核对项目事实" },
    { answer: "仍需核对验收" },
  ];
  const host = new DshHost({
    on() {},
    workspaceRegistry: { create: () => assert.fail("must not open a workspace") },
    sessionController: { create: () => assert.fail("must not create a session") },
    tokenMeter: { estimateMessage: () => 1 },
    llm: {
      resolveModelInfo: async () => ({ context: { contextWindow: 131072 } }),
      stream: async function* (request: any) {
        requests.push(request);
        assert.deepEqual(request.tools, []);
        assert.equal(request.provider, "fixture");
        assert.equal(request.model, "test");
        yield { type: "text-delta", text: JSON.stringify(responses.shift()) };
        yield { type: "finish", reason: { kind: "stop" } };
      },
    },
  }, root, resolve("."));
  const assistant: Assistant = { name: "项目", provider: "fixture", model: "test", path: root };
  const message: Message = { id: "m", chatId: "chat", seq: 1, senderId: "alice", senderName: "Alice", text: "请汇总", time: 1, own: false };
  const signal = new AbortController().signal;
  assert.equal((await host.triage(assistant, [message], signal))[0]?.messageIds[0], "m");
  assert.match(requests[0].messages[0].content[0].text, /已确认的项目事实/);
  assert.equal(await host.chat(assistant, "现状如何？", "项目上下文", signal), "已核对项目事实");
  assert.equal(await host.chat(assistant, "验收呢？", "项目上下文", signal), "仍需核对验收");
  assert.match(requests[2].messages[0].content[0].text, /现状如何？.*已核对项目事实/);
  assert.deepEqual(JSON.parse(await readFile(join(root, "CHAT.json"), "utf8")), [
    { user: "现状如何？", assistant: "已核对项目事实" },
    { user: "验收呢？", assistant: "仍需核对验收" },
  ]);
});
