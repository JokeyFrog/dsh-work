import test from "node:test";
import assert from "node:assert/strict";
import { codexInput } from "../src/codex-input.js";

const route = { provider: "fixture", model: "fixture" };
const message = (kind: string, text: string) => ({ role: "user", source: { kind }, content: [{ type: "text", text }] });

test("native Codex receives the user's exact input without DSH-generated prompts", async () => {
  const text = "/environment-operations 部署当前项目\n保留这一行";
  const messages = [
    { role: "system", content: [{ type: "text", text: "DSH_SYSTEM" }] },
    { role: "developer", content: [{ type: "text", text: "DSH_DEVELOPER" }] },
    message("user", text),
    ...["agent-instructions", "runtime-context", "skill-catalog", "skill-invocation", "time-context", "amr-worker-report", "future-host-injection"].map(kind => message(kind, `DSH_${kind}`)),
  ];
  const input = await codexInput({}, messages, route, new AbortController().signal);
  assert.equal(input.prompt, text);
  assert.deepEqual(input.images, []);
});

test("native input retains queued user messages without replaying DSH assistant or tools", async () => {
  const input = await codexInput({}, [message("user", "第一条"),
    { role: "assistant", content: [{ type: "text", text: "DSH_ASSISTANT" }] },
    { role: "tool", content: [{ type: "text", text: "DSH_TOOL" }] },
    message("user", "第二条")], route, new AbortController().signal);
  assert.equal(input.prompt, "第一条\n\n第二条");
});
