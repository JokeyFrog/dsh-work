import assert from "node:assert/strict";
import test from "node:test";
import { browseMemory, memoryQuery } from "../src/controller-memory-browser.js";
import { controllerBrowserMemory } from "./fixtures/controller-memory.js";

test("the catalog and latest page omit bodies, search locates older text and retains source order", () => {
  const data = controllerBrowserMemory();
  const index = browseMemory(data, { part: "index" }, 7);
  assert.equal(index.part, "index");
  assert.equal(index.revision, 7);
  assert.equal(index.rounds, 11038);
  assert.deepEqual(Object.keys(index.projects[0]!).sort(), ["key", "name"]);
  assert.ok(Buffer.byteLength(JSON.stringify(index)) < 2048);
  const latest = browseMemory(data, { part: "rounds", page: 1, search: "" }, 7);
  assert.equal(latest.part, "rounds");
  assert.equal(latest.rows.length, 12);
  assert.equal(latest.rows[0]?.key, "row-11037");
  assert.equal(data.rounds[0]?.sourceId, "row-0");
  data.rounds[0]!.summary += "唯一命中";
  const result = browseMemory(data, { part: "rounds", search: "唯一命中", page: 3 }, 7);
  assert.equal(result.part, "rounds");
  assert.equal(result.page, 1);
  assert.equal(result.total, 1);
  assert.match(result.rows[0]!.preview, /唯一命中/);
  assert.equal(browseMemory(data, { part: "round", key: "row-0" }, 7).text, data.rounds[0]!.summary);
  assert.equal(memoryQuery.safeParse({ part: "rounds", search: "", page: -1 }).success, false);
});
