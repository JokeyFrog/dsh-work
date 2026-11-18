import test from "node:test";
import assert from "node:assert/strict";
import { DshCodexBridge } from "../src/dsh-codex-bridge.js";

function fixture(events: any[] = [], attached = true) {
  const listeners = new Map<string, (...args: any[]) => any>();
  let selected: any = { provider: "global", model: "global-model" };
  const agent = { id: "conversation", session: { header: { cwd: "/project" }, snapshotEvents: () => events }, model: {
    current: () => selected,
    select: (choice: any) => { selected = choice; events.push({ type: "model/selection", data: choice }); },
  } };
  const ctx = { agents: {get: () => agent}, on: (type: string, fn: (...args: any[]) => any) => listeners.set(type, fn), workspaceRegistry: { list: () => [{ id: "project", path: "/project", sessionIds: attached ? [agent.id] : [] }] } };
  const bridge = new DshCodexBridge(ctx, "/unused");
  bridge.bind(() => ({ harness: "codex", assistant: { provider: "responses", model: "minimax", reasoningEffort: "high", name: "Project", path: "/unused" } }));
  return { agent, bridge, events, listeners, selection: () => selected };
}

test("sending preserves a manually selected Responses model and effort instead of restoring the project Minimax default", () => {
  const f = fixture();
  f.agent.model.select({ provider: "other-responses", model: "grok", reasoningEffort: "low" });
  f.listeners.get("agent/inbox/inserted")!({ agent: f.agent });
  assert.deepEqual(f.selection(), { provider: "other-responses", model: "grok", reasoningEffort: "low" });
  f.bridge.dispose();
});

test("a newly created project conversation inherits Minimax on confirmed workspace attachment and only once", () => {
  const f = fixture([], false);
  f.listeners.get("agent/created")!({ agent: f.agent });
  assert.equal(f.selection().provider, "global");
  f.listeners.get("domain/changed")!({ domain:"workspace",table:"workspaces",operation:"put",key:"project",value:{sessionIds:[f.agent.id]} });
  assert.deepEqual(f.selection(), { provider: "responses", model: "minimax", reasoningEffort: "high" });
  f.agent.model.select({ provider: "other-responses", model: "grok" });
  f.listeners.get("agent/inbox/inserted")!({ agent: f.agent });
  assert.deepEqual(f.selection(), { provider: "other-responses", model: "grok" });
  assert.equal(f.events.length, 2);
  f.bridge.dispose();
});

test("restored conversation history keeps its native route and an explicit default effort stays cleared", () => {
  const f = fixture([{ type: "request/header", data: {} }]);
  f.agent.model.select({ provider: "other-responses", model: "grok" });
  f.listeners.get("agent/created")!({ agent: f.agent });
  f.listeners.get("agent/inbox/inserted")!({ agent: f.agent });
  assert.deepEqual(f.selection(), { provider: "other-responses", model: "grok" });
  assert.equal(f.events.length, 2);
  f.bridge.dispose();
});
