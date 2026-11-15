import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { PeriodicTask } from "../src/periodic-task.js";

test("periodic wakeups never overlap or revive a stopped loop, including restart during a pass", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let count = 0, release!: () => void;
  const task = new PeriodicTask(async () => { count++; await new Promise<void>(resolve => { release = resolve; }); }, () => 10);
  task.start(1); task.start(1);
  t.mock.timers.tick(1); await setImmediate();
  assert.equal(count, 1);
  t.mock.timers.tick(100); await setImmediate(); assert.equal(count, 1);
  task.stop(); task.start(1);
  t.mock.timers.tick(100); await setImmediate(); assert.equal(count, 1);
  release(); await setImmediate();
  t.mock.timers.tick(1); await setImmediate(); assert.equal(count, 2);
  task.stop(); release(); await setImmediate();
  t.mock.timers.tick(100); await setImmediate(); assert.equal(count, 2);
});

test("a failed periodic pass reports once and resumes at its next bounded wakeup", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let count = 0, errors = 0;
  const task = new PeriodicTask(async () => { count++; throw Error("offline"); }, () => 10, () => { errors++; });
  task.start(1); t.mock.timers.tick(1); await setImmediate();
  assert.equal(errors, 1);
  t.mock.timers.tick(9); await setImmediate(); assert.equal(count, 1);
  t.mock.timers.tick(1); await setImmediate(); assert.equal(count, 2);
  task.stop();
});
