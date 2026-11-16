import test from "node:test";
import assert from "node:assert/strict";
import fs, { mkdir, mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { join, resolve } from "node:path";
import { Store } from "../src/store.js";

async function fixture(t: any) {
  const parent = resolve(".runtime/tests/store");
  await mkdir(parent, { recursive: true });
  const root = await mkdtemp(join(parent, "run-"));
  t.after(async () => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
    await rm(root, { recursive: true, force: true });
  });
  return root;
}

test("controller loading defaults each lane to one and caps saved and pending limits at two", async t => {
  const root = await fixture(t), store = new Store(root);
  const fields = ["messageConcurrency", "reviewConcurrency", "replyConcurrency"] as const;
  const legacy = [undefined, 1, 2, 3, 10, 0, 1.5, "2"];
  const expected = [1, 1, 2, 2, 2, 1, 1, 1, 2];
  const projects = legacy.map((value, i) => ({ id: String(i), controller: {
    maxWorkers: 6,
    ...Object.fromEntries(fields.map(field => [field, value])),
    pendingConfiguration: { maxWorkers: 7, ...Object.fromEntries(fields.map(field => [field, value])) },
  } }));
  projects.push({id: "pending-omission", controller: {
    maxWorkers: 6, ...Object.fromEntries(fields.map(field => [field, 2])), pendingConfiguration: {maxWorkers: 7},
  }});
  await fs.writeFile(join(root, "state.json"), JSON.stringify({...store.state, projects}));
  await store.load();
  for (const [i, project] of store.state.projects.entries()) {
    for (const field of fields) {
      assert.equal(project.controller![field], expected[i]);
      assert.equal(project.controller!.pendingConfiguration![field], expected[i]);
    }
    assert.equal(project.controller!.maxWorkers, 6);
    assert.equal(project.controller!.pendingConfiguration!.maxWorkers, 7);
  }
  const reloaded = new Store(root); await reloaded.load();
  assert.deepEqual(reloaded.state.projects, store.state.projects);
});

test("overlapping Store loads do not steal each other's pending state file", async t => {
  const root = await fixture(t);
  const rename = fs.rename;
  let arrivals = 0;
  let release!: () => void;
  const ready = new Promise<void>(resolve => { release = resolve; });
  t.mock.method(fs, "rename", async (...args: Parameters<typeof fs.rename>) => {
    if (++arrivals === 2) release();
    await ready;
    return rename(...args);
  });
  syncBuiltinESMExports();
  const results = await Promise.allSettled([new Store(root).load(), new Store(root).load()]);
  assert.deepEqual(results.map(r => r.status), ["fulfilled", "fulfilled"]);
  assert.equal(JSON.parse(await readFile(join(root, "state.json"), "utf8")).version, 2);
  assert.deepEqual(await readdir(root), ["state.json"]);
});

test("overlapping writers publish their own complete snapshot", async t => {
  const root = await fixture(t);
  const stores = [new Store(root), new Store(root)];
  stores[0].state.cloudUrl = "a".repeat(100000);
  stores[1].state.cloudUrl = "b";
  const expected = stores.map(s => JSON.stringify(s.state));
  const published: string[] = [];
  const rename = fs.rename;
  let arrivals = 0;
  let release!: () => void;
  const ready = new Promise<void>(resolve => { release = resolve; });
  t.mock.method(fs, "rename", async (...args: Parameters<typeof fs.rename>) => {
    if (++arrivals === 2) release();
    await ready;
    published.push(await readFile(args[0], "utf8"));
    return rename(...args);
  });
  syncBuiltinESMExports();
  const results = await Promise.allSettled(stores.map(s => s.save()));
  assert.deepEqual(results.map(r => r.status), ["fulfilled", "fulfilled"]);
  assert.deepEqual(published.sort(), expected.sort());
  assert.ok(expected.includes(await readFile(join(root, "state.json"), "utf8")));
});

test("one Store keeps save order and private file permissions", async t => {
  const root = await fixture(t);
  const store = new Store(root);
  const saves = Array.from({ length: 30 }, (_, i) => {
    store.state.cloudUrl = String(i);
    return store.save();
  });
  await Promise.all(saves);
  assert.equal(JSON.parse(await readFile(join(root, "state.json"), "utf8")).cloudUrl, "29");
  assert.equal((await stat(join(root, "state.json"))).mode & 0o777, 0o600);
  assert.deepEqual(await readdir(root), ["state.json"]);
});

test("failed replacement preserves prior state, cleans up and allows the next save", async t => {
  const root = await fixture(t);
  const store = new Store(root);
  await store.load();
  const before = await readFile(join(root, "state.json"), "utf8");
  const rename = fs.rename;
  t.mock.method(fs, "rename", async () => { throw new Error("replacement failed"); });
  syncBuiltinESMExports();
  store.state.cloudUrl = "next";
  await assert.rejects(store.save(), /replacement failed/);
  assert.equal(await readFile(join(root, "state.json"), "utf8"), before);
  assert.deepEqual(await readdir(root), ["state.json"]);
  t.mock.restoreAll();
  syncBuiltinESMExports();
  await store.save();
  assert.equal(JSON.parse(await readFile(join(root, "state.json"), "utf8")).cloudUrl, "next");
});

test("disposed plugin cannot overwrite replacement state from a late completion or queued write", async t => {
  const root = await fixture(t), old = new Store(root);
  await old.load();
  const writeFile = fs.writeFile;
  let entered!: () => void, release!: () => void;
  const started = new Promise<void>(r => { entered = r; });
  const gate = new Promise<void>(r => { release = r; });
  t.mock.method(fs, "writeFile", async (...args: Parameters<typeof fs.writeFile>) => {
    await writeFile(...args); entered(); await gate;
  });
  syncBuiltinESMExports();
  old.state.coverage = "stale background result";
  const save = old.save(); await started;
  const queued = old.save(), disposed = old.dispose();
  release(); await Promise.all([save, queued, disposed]);
  t.mock.restoreAll(); syncBuiltinESMExports();
  const fresh = new Store(root); await fresh.load();
  assert.equal(fresh.state.coverage, undefined);
  fresh.state.coverage = "current closed state"; await fresh.save();
  old.state.coverage = "late finalizer"; await old.save();
  assert.equal(JSON.parse(await readFile(join(root, "state.json"), "utf8")).coverage, "current closed state");
  assert.deepEqual(await readdir(root), ["state.json"]);
});
