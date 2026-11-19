import { once } from "node:events";
import type { Run, State } from "./types.js";
import type { WorkerWait } from "./codex-503.js";

const active = (run: Run) => ["queued", "running", "unknown"].includes(run.state);

/** Project ownership stays on the Run. Only the live controller worker reservation moves. */
export class ControllerWorkerWaits {
  private changes = new EventTarget();
  wake() { if (this.queue.size) this.changes.dispatchEvent(new Event("change")); }

  private parked = new Set<Run>();
  private requests = new Map<Run, Set<object>>();
  private waiting = new Map<Run, Set<object>>();
  private queue = new Map<object, Run>();
  constructor(private state: () => State, private signal: () => AbortSignal, private onReleased: () => void) {}

  isWaiting(run: Run) { return this.waiting.has(run); }

  private workers(controller: string) {
    const state = this.state();
    const todos = new Set(state.todos.filter(t => t.controllerId === controller).map(t => t.id));
    return state.runs.filter(r => active(r) && r.todoIds.some(id => todos.has(id)));
  }

  occupied(controller: string) {
    const workers = this.workers(controller);
    // Slots opening while recoveries are queued are reserved for those recoveries.
    return workers.filter(r => !this.parked.has(r)).length +
      new Set([...this.queue.values()].filter(r => this.parked.has(r) && workers.includes(r))).size;
  }

  open(session: string, canYield: () => boolean): WorkerWait | undefined {
    const state = this.state(), run = state.runs.find(r => active(r) && r.sessionId === session && (r.dispatch || r.progression));
    const controller = run && state.todos.find(t => run.todoIds.includes(t.id) && t.controllerId)?.controllerId;
    const config = state.projects.find(p => p.id === controller)?.controller;
    if (!run || !controller || !config) return;
    const owner = {}, stop = this.signal(), requests = this.requests.get(run) ?? new Set();
    this.requests.set(run, requests); requests.add(owner);
    const clearWait = () => {
      const owners = this.waiting.get(run);
      owners?.delete(owner);
      if (!owners?.size) this.waiting.delete(run);
    };
    return {
      park: () => {
        const owners = this.waiting.get(run) ?? new Set();
        owners.add(owner); this.waiting.set(run, owners);
        if (canYield() && requests.size === 1 && !this.parked.has(run) &&
          this.workers(controller).filter(r => this.parked.has(r)).length < config.maxWorkers) {
          this.parked.add(run);
          this.wake();
          this.onReleased();
        }
        return this.parked.has(run);
      },
      acquire: async (signal, onQueued) => {
        const current = AbortSignal.any([stop, signal]);
        try {
          while (this.parked.has(run)) {
            current.throwIfAborted();
            if (this.state() !== state || !state.runs.includes(run) || !active(run)) throw Error("原任务已结束");
            this.queue.set(owner, run);
            const workers = this.workers(controller);
            const first = [...this.queue.values()].find(r => workers.includes(r) && this.parked.has(r));
            if (first === run && workers.filter(r => !this.parked.has(r)).length < config.maxWorkers) {
              this.parked.delete(run);
              break;
            }
            const changed = once(this.changes, "change", { signal: current });
            onQueued?.(); onQueued = undefined;
            await changed;
          }
          current.throwIfAborted();
          clearWait();
        } finally { if (this.queue.delete(owner)) this.wake(); }
      },
      close: () => {
        clearWait(); this.queue.delete(owner); requests.delete(owner);
        if (!requests.size) { this.requests.delete(run); this.parked.delete(run); }
        this.wake();
      },
    };
  }
}
