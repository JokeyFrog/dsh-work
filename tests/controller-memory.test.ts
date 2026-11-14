import test from "node:test";
import assert from "node:assert/strict";
import { queryControllerMemory } from "../src/controller-memory.js";
import { contextRequestSchema } from "../src/controller-schema.js";
import type { Workbench } from "../src/workbench.js";

test("native and background memory queries reject writes and cross-service tools before any request", async () => {
  let calls = 0;
  const w = { s: { account: { username: "owner" } }, memory: { call: async () => { calls++; } } } as unknown as Workbench;
  for (const input of [
    { service: "wiki", tool: "skill_publish" }, { service: "wiki", tool: "skill_read" },
    { service: "other", tool: "wiki_read" }, { service: "wiki", tool: "wiki_read", url: "http://other.test" },
  ]) await assert.rejects(queryControllerMemory(w, input, new AbortController().signal));
  assert.equal(contextRequestSchema.safeParse({ kind: "memory", service: "wiki", tool: "wiki_write" }).success, false);
  assert.equal(calls, 0);
});

for (const change of ["account", "pause", "abort"] as const) test(`memory query discards a late result after ${change}`, async () => {
  const abort = new AbortController();
  const w = { s: { account: { username: "owner" }, paused: false }, memory: { call: async () => {
    if (change === "account") w.s.account.username = "other";
    if (change === "pause") w.s.paused = true;
    if (change === "abort") abort.abort();
    return { content: "late result" };
  } } };
  await assert.rejects(queryControllerMemory(w as unknown as Workbench, { service: "wiki", tool: "wiki_catalog" }, abort.signal));
});

test("memory discovery exposes only the selected service's read-only schemas", async () => {
  const w = { s: { account: { username: "owner" } }, memory: { rpc: async () => ({ tools: [
    { name: "wiki_catalog" }, { name: "skill_read" }, { name: "wiki_write" },
  ] }) } } as unknown as Workbench;
  assert.deepEqual(await queryControllerMemory(w, { service: "wiki", tool: "tools/list" }, new AbortController().signal), { tools: [{ name: "wiki_catalog" }] });
});
