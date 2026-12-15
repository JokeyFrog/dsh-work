import test from "node:test";
import assert from "node:assert/strict";
import { IdleClients } from "../src/idle-clients.js";

test("each harness keeps two idle clients, waits out live work and forgets resumed clients", t => {
  t.mock.timers.enable({apis:["Date","setInterval"]});
  const pool = new IdleClients(), closed: string[] = [];
  let busy = true;
  for (const key of ["child-still-running","a","b","c"])
    pool.retain(key, () => key !== "child-still-running" || !busy, () => closed.push(key));
  assert.deepEqual(closed, ["a"]);
  pool.forget("b");
  t.mock.timers.tick(300_000);
  assert.deepEqual(closed, ["a","c"]);
  busy = false;
  t.mock.timers.tick(270_000);
  assert.deepEqual(closed, ["a","c"]);
  t.mock.timers.tick(30_000);
  assert.deepEqual(closed, ["a","c","child-still-running"]);
});

test("route pressure only retires idle clients, even below the pool limit", () => {
  const clients = new IdleClients(), closed:string[] = [];
  let busy = true;
  clients.retain("active", () => !busy, () => closed.push("active"), () => true);
  clients.retain("idle", () => true, () => closed.push("idle"), () => true);
  assert.deepEqual(closed,["idle"]);
  busy = false;
  clients.retain("warm", () => true, () => closed.push("warm"));
  assert.deepEqual(closed,["idle","active"]);
  clients.forget("warm");
});
