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

test("automatic reply switch: saved and pending legacy settings default off without inheriting other switches",async t=>{
  const root=await fixture(t),store=new Store(root);
  const values=[undefined,false,true,"true",1,null];
  const projects=values.map((autoReplyEnabled,index)=>({id:String(index),controller:{enabled:true,autoProgress:"execute",autoReplyEnabled,
    pendingConfiguration:{enabled:true,autoReplyEnabled},rules:[{autoReply:true}]}}));
  await fs.writeFile(join(root,"state.json"),JSON.stringify({...store.state,projects}));
  await store.load();
  for (const [index,p] of store.state.projects.entries()) {
    assert.equal(p.controller!.autoReplyEnabled,values[index]===true);
    assert.equal(p.controller!.pendingConfiguration!.autoReplyEnabled,values[index]===true);
  }
  const reloaded=new Store(root);await reloaded.load();assert.deepEqual(reloaded.state.projects,store.state.projects);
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
  for (const result of results) if (result.status === "rejected") throw result.reason;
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
    const snapshot = await readFile(args[0], "utf8");
    await rename(...args);
    published.push(snapshot); // Observe successful publication, not failed/retried attempts.
  });
  syncBuiltinESMExports();
  const results = await Promise.allSettled(stores.map(s => s.save()));
  for (const result of results) if (result.status === "rejected") throw result.reason;
  assert.deepEqual(results.map(r => r.status), ["fulfilled", "fulfilled"]);
  assert.deepEqual(published.sort(), expected.sort());
  assert.ok(expected.includes(await readFile(join(root, "state.json"), "utf8")));
});

test("one Store keeps save order and platform file-mode semantics", async t => {
  const root = await fixture(t);
  const store = new Store(root), rename = fs.rename;
  const published: string[] = [];
  t.mock.method(fs, "rename", async (...args: Parameters<typeof fs.rename>) => {
    const snapshot = JSON.parse(await readFile(args[0], "utf8"));
    await rename(...args);
    published.push(snapshot.cloudUrl);
  });
  syncBuiltinESMExports();
  const saves = Array.from({ length: 30 }, (_, i) => {
    store.state.cloudUrl = String(i);
    return store.save();
  });
  await Promise.all(saves);
  assert.deepEqual(published, Array.from({ length: 30 }, (_, i) => String(i)));
  assert.equal(JSON.parse(await readFile(join(root, "state.json"), "utf8")).cloudUrl, "29");
  const mode = (await stat(join(root, "state.json"))).mode & 0o777;
  if (process.platform === "win32") {
    // Windows exposes the read-only attribute here, not POSIX private ACLs.
    assert.ok(mode & 0o200, "the saved file is writable; private creation intent is checked separately");
  } else assert.equal(mode, 0o600);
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

test("state snapshots and v1 backups request exclusive private creation", async t => {
  const root = await fixture(t), store = new Store(root);
  await fs.writeFile(join(root, "state.json"), JSON.stringify({ ...store.state, version: 1 }));
  const writeFile = fs.writeFile;
  const writes: { path: string; options: unknown }[] = [];
  t.mock.method(fs, "writeFile", async (...args: Parameters<typeof fs.writeFile>) => {
    writes.push({ path: String(args[0]), options: args[2] });
    return writeFile(...args);
  });
  syncBuiltinESMExports();
  await store.load();
  assert.equal(writes.length, 2);
  assert.equal(writes[0].path, join(root, "state-v1-backup.json"));
  assert.match(writes[1].path, /state\.json\.[^.]+\.tmp$/);
  for (const write of writes) assert.deepEqual(write.options, { mode: 0o600, flag: "wx" });
  assert.equal(JSON.parse(await readFile(join(root, "state-v1-backup.json"), "utf8")).version, 1);
  assert.equal(JSON.parse(await readFile(join(root, "state.json"), "utf8")).version, 2);
});

test("transient Windows replacement denial retries the same complete snapshot atomically", async t => {
  for (const code of ["EPERM", "EACCES", "EBUSY"]) await t.test(code, async t => {
    const root = await fixture(t), store = new Store(root);
    await store.load();
    const file = join(root, "state.json"), before = await readFile(file, "utf8");
    store.state.cloudUrl = "new snapshot".repeat(10000);
    const expected = JSON.stringify(store.state), rename = fs.rename;
    const denied = Object.assign(new Error("transient replacement denial"), { code });
    const sources: string[] = [];
    t.mock.method(fs, "rename", async (...args: Parameters<typeof fs.rename>) => {
      assert.equal(String(args[1]), file);
      assert.equal(await readFile(file, "utf8"), before, "no unlink or direct overwrite before atomic replacement");
      assert.equal(await readFile(args[0], "utf8"), expected, "each attempt keeps its complete snapshot");
      sources.push(String(args[0]));
      if (sources.length === 1) { store.state.cloudUrl = "later in-memory mutation"; throw denied; }
      return rename(...args);
    });
    syncBuiltinESMExports();
    if (process.platform === "win32") {
      await store.save();
      assert.equal(sources.length, 2);
      assert.equal(sources[0], sources[1], "retry the owned temporary file, never regenerate or mix snapshots");
      assert.equal(await readFile(file, "utf8"), expected);
    } else {
      await assert.rejects(store.save(), error => error === denied);
      assert.equal(sources.length, 1, "non-Windows permission failures must remain immediate failures");
      assert.equal(await readFile(file, "utf8"), before);
    }
    assert.deepEqual(await readdir(root), ["state.json"]);
  });
});

test("persistent replacement denial is bounded, preserves prior state and surfaces the original error", async t => {
  const root = await fixture(t), store = new Store(root);
  await store.load();
  const file = join(root, "state.json"), before = await readFile(file, "utf8"), rename = fs.rename;
  const denied = Object.assign(new Error("persistent replacement denial"), { code: "EPERM" });
  let attempts = 0;
  t.mock.method(fs, "rename", async () => { attempts++; assert.equal(await readFile(file, "utf8"), before); throw denied; });
  syncBuiltinESMExports();
  store.state.cloudUrl = "next";
  await assert.rejects(store.save(), error => error === denied);
  assert.ok(attempts <= 10, "a permanent failure must exhaust a finite retry budget");
  assert.ok(process.platform === "win32" ? attempts > 1 : attempts === 1);
  assert.equal(await readFile(file, "utf8"), before);
  assert.deepEqual(await readdir(root), ["state.json"]);
  t.mock.restoreAll(); syncBuiltinESMExports();
  await store.save();
  assert.equal(JSON.parse(await readFile(file, "utf8")).cloudUrl, "next");
});

test("an unexpected replacement error is not retried or replaced by a prior transient error", async t => {
  const root = await fixture(t), store = new Store(root);
  await store.load();
  const before = await readFile(join(root, "state.json"), "utf8");
  const transient = Object.assign(new Error("transient"), { code: "EPERM" });
  const fatal = Object.assign(new Error("storage failed"), { code: "EIO" });
  let attempts = 0;
  t.mock.method(fs, "rename", async () => { if (++attempts === 1 && process.platform === "win32") throw transient; throw fatal; });
  syncBuiltinESMExports();
  await assert.rejects(store.save(), error => error === fatal);
  assert.equal(attempts, process.platform === "win32" ? 2 : 1);
  assert.equal(await readFile(join(root, "state.json"), "utf8"), before);
  assert.deepEqual(await readdir(root), ["state.json"]);
});

test("a failed partial temporary write never changes the published state", async t => {
  const root = await fixture(t), store = new Store(root);
  await store.load();
  const before = await readFile(join(root, "state.json"), "utf8"), writeFile = fs.writeFile;
  const failed = Object.assign(new Error("partial write failed"), { code: "EIO" });
  t.mock.method(fs, "writeFile", async (...args: Parameters<typeof fs.writeFile>) => {
    await writeFile(args[0], '{"partial":', args[2]); throw failed;
  });
  syncBuiltinESMExports();
  store.state.cloudUrl = "new snapshot";
  await assert.rejects(store.save(), error => error === failed);
  assert.equal(await readFile(join(root, "state.json"), "utf8"), before);
  assert.deepEqual(await readdir(root), ["state.json"]);
});

test("disposing during replacement denial prevents retries and queued old-generation publication", async t => {
  const root = await fixture(t), old = new Store(root);
  await old.load();
  let entered!: () => void, release!: () => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  const denied = Object.assign(new Error("replacement denial"), { code: "EPERM" });
  let attempts = 0;
  t.mock.method(fs, "rename", async () => { attempts++; entered(); await gate; throw denied; });
  syncBuiltinESMExports();
  old.state.cloudUrl = "stale generation";
  const saving = old.save(); await started;
  const queued = old.save(), disposed = old.dispose();
  release();
  const outcomes = await Promise.allSettled([saving, queued, disposed]);
  if (process.platform === "win32") for (const outcome of outcomes) {
    if (outcome.status === "rejected") throw outcome.reason;
  }
  else { assert.equal(outcomes[0].status, "rejected"); assert.equal(outcomes[1].status, "fulfilled"); assert.equal(outcomes[2].status, "fulfilled"); }
  assert.equal(attempts, 1);
  t.mock.restoreAll(); syncBuiltinESMExports();
  const fresh = new Store(root); await fresh.load();
  assert.equal(fresh.state.cloudUrl, "");
  fresh.state.cloudUrl = "current generation"; await fresh.save();
  old.state.cloudUrl = "late completion"; await old.save();
  assert.equal(JSON.parse(await readFile(join(root, "state.json"), "utf8")).cloudUrl, "current generation");
  assert.deepEqual(await readdir(root), ["state.json"]);
});
