import { inspectProjectRepositories } from "./project-repository.js";
import { matchProjectMemories, projectKey } from "./project-memory-match.js";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import {
  captureCheckpoint,
  decodeCheckpoint,
  encodeCheckpoint,
  preserveCheckpoint,
  restoreCheckpoint,
  type ControllerCheckpoint,
} from "./controller-checkpoint.js";
import { digest } from "./digest.js";
import type { Workbench } from "./workbench.js";

const base = "/files/controller/";
const generation = z.number().int().nonnegative();
const grant = z.object({
  state: z.enum(["held", "stop", "lost", "waiting", "contended", "draining"]),
  ttlMs: z.literal(30000).optional(),
  revision: generation.optional(),
});
const checkpoint = z.object({
  revision: generation,
  data: z.string().nullable(),
});
type Phase = "standby" | "waiting" | "restoring" | "running" | "stopping";
type Session = {
  token: string;
  owner: string;
  deadline: number;
  wallDeadline: number;
  abort: AbortController;
  revision: number;
  timer?: NodeJS.Timeout;
  heartbeat?: NodeJS.Timeout;
  saving?: Promise<void>;
  hash?: string;
  drainUntil?: number;
  stopping?: Promise<void>;
  suspended?: Promise<void>;
  pending?: { value: ControllerCheckpoint; hash: string; data: string };
  ready: boolean;
};
const stopped = AbortSignal.abort(new Error("请在此终端手动启动主控"));
export class ControllerHandoff {
  private session?: Session;
  private phase: Phase = "standby";
  private version = 0;
  private message = "";
  private cached?: ControllerCheckpoint;
  private viewer?: string;
  private reader?: Promise<void>;
  private refreshTimer?: NodeJS.Timeout;
  private lastUpload = 0;
  constructor(private w: Workbench) {}
  private get owner(): string | undefined {
    return this.w instanceof Object && Reflect.has(this.w, "memoryOwner") ? this.w.memoryOwner : this.w.s.account?.username;
  }
  get signal() {
    const s = this.session;
    if (
      s?.ready &&
      s.owner === this.owner &&
      performance.now() < s.deadline &&
      Date.now() < s.wallDeadline
    )
      return s.abort.signal;
    return stopped;
  }
  get status() {
    return {
      phase: this.phase,
      revision: this.version,
      otherActive: this.otherActive,
      message: this.message,
    };
  }
  get view() {
    return this.viewer === this.owner ? this.cached : undefined;
  }
  private otherActive = false;
  private call(path: string, body?: unknown) {
    return this.w.memory.panel(base + path, body);
  }
  private current(s: Session) {
    return this.session === s && this.owner === s.owner;
  }
  private assert(s: Session) {
    if (!this.current(s)) throw Error("主控接管已取消");
  }
  private clear(s: Session, message: string) {
    if (this.session !== s) return;
    clearTimeout(s.timer);
    clearTimeout(s.heartbeat);
    s.abort.abort(stopped.reason);
    this.session = undefined;
    this.phase = "standby";
    this.message = message;
  }
  reset() {
    if (this.session) this.clear(this.session, "");
    clearTimeout(this.refreshTimer);
    this.otherActive = false;
    this.reader = undefined;
    this.cached = undefined;
    this.viewer = undefined;
    this.version = 0;
    this.message = "";
  }
  observe() {
    clearTimeout(this.refreshTimer);
    if (!this.owner) return;
    void this.refresh()
      .catch(() => {})
      .finally(() => {
        if (!this.owner || this.closed) return;
        clearTimeout(this.refreshTimer);
        this.refreshTimer = setTimeout(() => this.observe(), 30000);
        this.refreshTimer.unref();
      });
  }
  private closed = false;
  async close() {
    this.closed = true;
    try {
      await this.stop();
    } finally {
      this.reset();
    }
  }
  refresh() {
    if (this.reader) return this.reader;
    const owner = this.owner;
    if (!owner || this.session || this.closed) return Promise.resolve();
    const reading = Promise.resolve()
      .then(async () => {
        const head = z
          .object({ revision: generation, active: z.boolean() })
          .parse(await this.call("status"));
        if (
          this.reader !== reading ||
          this.session ||
          this.owner !== owner
        )
          return;
        this.otherActive = head.active;
        if (head.revision === this.version && owner === this.viewer) return;
        return this.read(owner);
      })
      .then((row) => {
        if (
          !row ||
          this.reader !== reading ||
          this.session ||
          this.owner !== owner
        )
          return;
        this.cached = row.value;
        this.version = row.revision;
        this.viewer = owner;
        this.message = "";
      })
      .catch((error) => {
        if (
          this.reader === reading &&
          !this.session &&
          this.owner === owner
        )
          this.message = "读取云端记忆失败";
        throw error;
      })
      .finally(() => {
        if (this.reader === reading) this.reader = undefined;
      });
    this.reader = reading;
    return reading;
  }
  private async read(owner: string) {
    const row = checkpoint.parse(await this.call("checkpoint"));
    if ((row.revision === 0) !== (row.data === null))
      throw Error("记忆中心快照版本无效");
    return {
      revision: row.revision,
      value: row.data === null ? undefined : decodeCheckpoint(row.data, owner),
    };
  }
  private arm(s: Session, sent: number, wallSent: number) {
    this.assert(s);
    // Count from request dispatch. Time in transit cannot extend local authority.
    s.deadline = sent + 27000;
    s.wallDeadline = wallSent + 27000;
    clearTimeout(s.timer);
    if (performance.now() >= s.deadline || Date.now() >= s.wallDeadline)
      throw Error("主控租约响应已过期");
    s.timer = setTimeout(
      () => this.clear(s, "租约已到期，请手动重新启动"),
      s.deadline - performance.now(),
    );
    s.timer.unref();
    clearTimeout(s.heartbeat);
    s.heartbeat = setTimeout(() => void this.beat(s), 3000);
    s.heartbeat.unref();
  }
  private async beat(s: Session) {
    try {
      const sent = performance.now(),
        wallSent = Date.now();
      const draining = this.phase === "stopping";
      if (draining && Date.now() >= (s.drainUntil ?? 0))
        throw Error("交接等待超时，最后版本待核对");
      const row = grant.parse(
        await this.call(draining ? "drain" : "renew", { token: s.token }),
      );
      if (!this.current(s)) return;
      if (draining && row.state === "draining" && row.ttlMs === 30000) {
        this.arm(s, sent, wallSent);
        return;
      }
      if (this.phase === "stopping" && !draining) return;
      if (row.state === "stop") {
        await this.stop();
        return;
      }
      if (row.state !== "held" || row.ttlMs !== 30000)
        throw Error("本机已失去主控权");
      this.arm(s, sent, wallSent);
      if (s.ready && Date.now() - this.lastUpload >= 60000) {
        this.lastUpload = Date.now();
        void this.save(s).catch((error) => {
          if (this.current(s)) this.message = error.message;
        });
      }
    } catch (error) {
      this.clear(s, error instanceof Error ? error.message : "主控续租失败");
    }
  }
  async start() {
    this.w.requireLogin();
    if (this.closed || this.w.s.paused || !this.owner) throw Error("请先连接主控协调平台");
    const p = this.w.controller.project;
    if (!p?.controller) throw Error("请先保存主控配置");
    if (this.session) throw Error("本机已在运行或正在接管");
    this.reader = undefined;
    const s: Session = {
      owner: this.owner!,
      token: randomUUID(),
      deadline: 0,
      wallDeadline: 0,
      revision: 0,
      ready: false,
      abort: new AbortController(),
    };
    this.session = s;
    this.phase = "waiting";
    this.message = "";
    try {
      for (;;) {
        this.assert(s);
        const sent = performance.now(),
          wallSent = Date.now(),
          row = grant.parse(await this.call("claim", { token: s.token }));
        this.assert(s);
        if (row.state === "held" && row.ttlMs === 30000) {
          this.arm(s, sent, wallSent);
          break;
        }
        if (row.state !== "waiting")
          throw Error("另一终端正在接管，请稍后重试");
        await delay(1000, undefined, { signal: s.abort.signal });
      }
      this.phase = "restoring";
      const row = await this.read(s.owner);
      await this.w.serial(async () => {
        this.assert(s);
        if (this.phase !== "restoring" || this.w.controller.project !== p)
          throw Error("主控配置已变化");
        await inspectProjectRepositories(this.w.s.projects, true);
        this.assert(s);
        const local = p.controller!.cloudCheckpoint;
        const hash = row.value && digest(row.value);
        // A restart from the same base keeps newer durable local work. A different
        // remote head wins on takeover; preserve the previous local memory first.
        if (row.value) {
          const sameBase = local?.revision === row.revision && local.hash === hash;
          const { matches } = matchProjectMemories(this.w.s.projects, row.value.projects);
          const newBinding = this.w.s.projects.some(item => {
            const matched = matches.get(item.id);
            return matched && (matched.key !== projectKey(item) || item.memoryRestorePending);
          });
          if (!sameBase || newBinding) {
            await preserveCheckpoint(this.w.s, p);
            await restoreCheckpoint(this.w.s, p, row.value, sameBase, s.owner);
          }
        }
        this.assert(s);
        this.cached = row.value;
        this.viewer = s.owner;
        this.version = s.revision = row.revision;
        s.hash = hash;
        if (hash)
          p.controller!.cloudCheckpoint = { revision: row.revision, hash };
        await this.w.store.save();
      });
      this.assert(s);
      // Establish the initial durable checkpoint before admitting any work.
      await this.save(s);
      this.assert(s);
      if (
        this.phase !== "restoring" ||
        s.abort.signal.aborted ||
        performance.now() >= s.deadline ||
        Date.now() >= s.wallDeadline
      )
        throw Error("接管已中止");
      s.ready = true;
      this.phase = "running";
      this.otherActive = false;
      // Abort every existing native controller turn on revocation, including direct user input.
      s.abort.signal.addEventListener(
        "abort",
        () => {
          s.suspended = this.w.suspendController();
          void s.suspended.catch(() => {});
        },
        { once: true },
      );
      await this.w.connectControllerGateway();
      this.assert(s);
      this.lastUpload = Date.now();
      void this.w.controller.initialize().catch((error) => {
        if (this.current(s)) this.message = error.message;
      });
    } catch (error) {
      if (this.current(s)) {
        this.clear(s, error instanceof Error ? error.message : "接管失败");
        await this.call("release", { token: s.token }).catch(() => {});
      }
      throw error;
    }
  }
  private save(s: Session) {
    if (s.saving) return s.saving;
    const write = (async () => {
      this.assert(s);
      // Retry the identical payload if its acknowledgement was lost. Then publish
      // any additional changes against the acknowledged revision.
      const publish = async () => {
        const pending = s.pending!;
        const next = z.object({ revision: generation }).parse(
          await this.call("checkpoint", {
            token: s.token,
            revision: s.revision,
            data: pending.data,
          }),
        );
        this.assert(s);
        if (next.revision !== s.revision + 1)
          throw Error("主控快照提交版本异常");
        this.version = s.revision = next.revision;
        this.cached = pending.value;
        s.hash = pending.hash;
        s.pending = undefined;
        this.message = "";
        await this.w.serial(async () => {
          this.assert(s);
          this.w.controller.project!.controller!.cloudCheckpoint = {
            revision: s.revision,
            hash: pending.hash,
          };
          await this.w.store.save();
        });
      };
      if (s.pending) await publish();
      const value = await this.w.serial(async () => {
        this.assert(s);
        await inspectProjectRepositories(this.w.s.projects, false);
        this.assert(s);
        return captureCheckpoint(
          this.w.s,
          this.w.controller.project!,
          this.cached,
          false,
          s.owner,
        );
      });
      this.assert(s);
      const hash = digest(value);
      if (hash === s.hash) return;
      s.pending = { value, hash, data: encodeCheckpoint(value) };
      await publish();
    })().finally(() => {
      if (s.saving === write) s.saving = undefined;
    });
    s.saving = write;
    return write;
  }
  stop(): Promise<void> {
    const s = this.session;
    if (!s) return Promise.resolve();
    return (s.stopping ??= this.finish(s));
  }
  private async finish(s: Session) {
    const admitted = s.ready;
    this.phase = "stopping";
    s.ready = false;
    s.abort.abort(stopped.reason);
    clearTimeout(s.heartbeat);
    if (admitted) {
      s.drainUntil = Date.now() + 120000;
      s.heartbeat = setTimeout(() => void this.beat(s), 1000);
      s.heartbeat.unref();
    }
    try {
      if (admitted) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          await Promise.race([
            Promise.all([this.w.controller.settled(), s.suspended]),
            new Promise<never>((_, reject) => {
              timer = setTimeout(
                () => reject(Error("主控停止等待超时")),
                120000,
              );
              timer.unref();
            }),
          ]);
        } finally {
          clearTimeout(timer);
        }
        await s.saving?.catch(() => {});
        await this.save(s);
      }
      this.assert(s);
      await this.call("release", { token: s.token });
      this.clear(s, "");
    } catch (error) {
      this.clear(s, "已停机，最后一次同步未确认");
      throw error;
    }
  }
}
