import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Cloud } from "../src/cloud.js";
import { MemoryCenter } from "../src/memory-center.js";
import { ControllerHandoff } from "../src/controller-handoff.js";
import { ControllerArchive } from "../src/controller-archive.js";
import { Store } from "../src/store.js";
import { Workbench } from "../src/workbench.js";
import { projectRoute } from "../src/project-http.js";
import {
  encodeCheckpoint,
  decodeCheckpoint,
  captureCheckpoint,
  projectKey,
} from "../src/controller-checkpoint.js";
import { contextState } from "../src/controller-context.js";
import { digest } from "../src/digest.js";
import type { WorkProject } from "../src/types.js";

async function terminal(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), "handoff-"));
  const w = new Workbench(
    new Store(directory),
    {
      login: async () => {},
      logout: async () => {},
      importToken: async () => {},
      call: async () => ({}),
    },
    {
      available: true,
      projects: async () => [],
      models: async () => [{ id: "test", provider: "test", name: "test" }],
      openWorkspace: async () => "controller-workspace",
      triage: async () => [],
      start: async () => "worker",
      observe: async () => ({ state: "done" }),
    },
    new Cloud(directory),
    resolve("."),
  );
  w.handoff = new ControllerHandoff(w);
  await w.init();
  w.s.account = { username: "fixture", network: "blue" };
  w.s.owner = "fixture";
  const controller = await w.controller.configure({
    provider: "test",
    model: "test",
    enabled: true,
    intervalSeconds: 60,
    maxWorkers: 1,
    preferences: "先列证据",
    rules: [],
  });
  const local: WorkProject = {
    id: directory.split("/").at(-1)!,
    name: "回归",
    target: {
      kind: "local",
      name: "回归",
      workspaceId: "fixture",
      path: directory,
    },
    assistant: {
      name: "助理",
      provider: "test",
      model: "test",
      path: join(directory, "project"),
    },
    createdAt: 0,
    policies: [],
    botMessages: [],
    memory: "项目事实",
  };
  w.s.projects.push(local);
  t.after(async () => {
    await w.stop();
    await rm(directory, { recursive: true, force: true });
  });
  return { w, controller, local };
}

test("portable progress is owner-bound and excludes machine credentials, workspace paths and raw round inputs", async (t) => {
  const { w, controller: p, local } = await terminal(t);
  p.controller!.savedSshInputs = ["never-export"];
  p.controller!.memories = [{ fact: "先写结论", messageIds: ["m1"] }];
  await new ControllerArchive(p.assistant.path).put("rounds", "m1", {
    sourceId: "m1",
    chatId: "chat",
    time: 1,
    summary: "已确认",
    todoIds: [],
    input: "never-export",
  });
  w.s.triaged = ["m1"];
  const snapshot = await captureCheckpoint(w.s, p);
  assert.equal(snapshot.rounds[0]?.summary, "已确认");
  assert.equal(snapshot.projects[0]?.memory, local.memory);
  assert.doesNotMatch(
    JSON.stringify(snapshot),
    /never-export|\/private\/|\/tmp\//,
  );
  assert.deepEqual(
    decodeCheckpoint(encodeCheckpoint(snapshot), "fixture"),
    JSON.parse(JSON.stringify(snapshot)),
  );
  assert.throws(() => decodeCheckpoint(encodeCheckpoint(snapshot), "other"));
  assert.throws(() => decodeCheckpoint("invalid", "fixture"));
});

test("standby rejects native and scheduled work, connection failure leaves the terminal stopped", async (t) => {
  const { w } = await terminal(t);
  w.memory.panel = async () => {
    throw Error("服务离线");
  };
  await assert.rejects(
    w.controller.run("收到", undefined, "native:test"),
    /手动启动/,
  );
  await w.controller.drain();
  await w.controller.supervise();
  await assert.rejects(w.handoff!.start(), /离线/);
  assert.equal(w.handoff!.signal.aborted, true);
  assert.equal(w.handoff!.status.phase, "standby");

  // A disconnected holder must stop its native work even when the renewal never replies.
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let stopped = 0;
  w.host.stopControllerTurns = async () => { stopped++; };
  w.memory.panel = async (path, body) => {
    if (path.endsWith("/claim")) return { state: "held", ttlMs: 30000 };
    if (path.endsWith("/checkpoint"))
      return body ? { revision: 1 } : { revision: 0, data: null };
    if (path.endsWith("/renew")) return new Promise(() => {});
    throw Error("未预期的主控请求 " + path);
  };
  await w.handoff!.start();
  const held = w.controllerSignal;
  assert.equal(held.aborted, false);
  t.mock.timers.tick(28000);
  assert.equal(held.aborted, true);
  assert.equal(stopped, 1);
  assert.equal(w.handoff!.status.phase, "standby");
  await assert.rejects(w.controller.run("离线后输入"), /手动启动/);
});

// The integration fixture exposes only synthetic identities on loopback and uses a fresh PostgreSQL schema.
test(
  "two independent Work directories exchange memories through the real Panel and file node",
  {
    skip: !process.env.HANDOFF_TEST_PANEL,
    timeout: 45000,
  },
  async (t) => {
    const url = new URL(process.env.HANDOFF_TEST_PANEL!);
    const instance = randomUUID();
    assert.equal(url.hostname, "127.0.0.1");
    const a = await terminal(t),
      b = await terminal(t);
    for (const { w } of [a, b]) {
      w.memory = new MemoryCenter(w, url.origin);
      w.memory.connect = async () => ({
        username: "fixture",
        cookie: instance,
        token: "local-test",
        expiresAt: Date.now() + 60000,
      });
    }
    await projectRoute(a.w, "controller/start", false, {});
    assert.equal(a.w.handoff!.status.phase, "running");
    await b.w.handoff!.refresh();
    assert.equal(b.w.handoff!.view?.preferences, "先列证据");
    assert.equal(b.w.controllerSignal.aborted, true);
    await projectRoute(b.w, "controller/link-memory", false, {
      targetId: b.local.id,
      key: projectKey(a.local),
    });
    const old = a.w.controllerSignal;
    a.w.s.triaged.push("chat:15");
    a.local.memory = "已核对的项目资料";
    a.controller.controller!.memories = [
      { fact: "每周回顾", messageIds: ["chat:15"], scope: a.local.id },
    ];
    const archive = new ControllerArchive(a.controller.assistant.path);
    await archive.put("rounds", "chat:15", {
      sourceId: "chat:15",
      chatId: "chat",
      time: 10,
      summary: "回归完成",
      todoIds: [],
    });
    const entries = [
        { id: "s:1", role: "assistant", text: "归档内容", time: 1 },
      ],
      id = digest(entries);
    await archive.put("sessions", "checkpoint:" + id, entries);
    await archive.put("checkpoints", "progress:" + id, {
      offset: 1,
      digest: id,
      summary: "中间结论",
    });
    contextState(a.controller).summaryProgress = {
      id,
      offset: 1,
      total: 1,
      updatedAt: 10,
    };
    await projectRoute(b.w, "controller/start", false, {});
    assert.equal(old.aborted, true);
    assert.equal(a.w.handoff!.status.phase, "standby");
    assert.equal(b.w.handoff!.status.phase, "running");
    assert.equal(
      await readFile(join(b.local.assistant.path, "MEMORY.md"), "utf8"),
      "已核对的项目资料",
    );
    assert.equal(b.controller.controller!.memories[0]?.scope, b.local.id);
    assert.ok(b.w.s.triaged.includes("chat:15"));
    assert.equal(b.w.handoff!.view?.rounds[0]?.summary, "回归完成");
    assert.equal(contextState(b.controller).summaryProgress?.offset, 1);
    assert.equal(
      (
        await new ControllerArchive(b.controller.assistant.path).get<any>(
          "checkpoints",
          "progress:" + id,
        )
      )?.summary,
      "中间结论",
    );
    await projectRoute(b.w, "controller/stop", false, {});
    assert.equal(b.w.handoff!.signal.aborted, true);
    // Recover local changes from the same known head (e.g. a crash between uploads).
    b.controller.controller!.preferences = "恢复未上传的本地进度";
    await b.w.store.save();
    await b.w.handoff!.start();
    assert.equal(b.controller.controller!.preferences, "恢复未上传的本地进度");
    await b.w.handoff!.stop();
    await a.w.handoff!.refresh();
    assert.equal(a.w.handoff!.view?.preferences, "恢复未上传的本地进度");
  },
);
