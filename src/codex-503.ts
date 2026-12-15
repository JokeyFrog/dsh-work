import type { IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { finished } from "node:stream/promises";
import { setTimeout as delay } from "node:timers/promises";
import { captureRequestBody } from "./codex-request-body.js";

export type WaitDetails = { since: number; nextAt: number; attempt: number; phase: "delay" | "capacity" | "request" };
export type WorkerWait = { park(): boolean; acquire(signal: AbortSignal, onQueued?: () => void): Promise<void>; close(): void };
export interface Retry503Context {
  send?: (url: string, init: RequestInit & { duplex?: "half" }) => Promise<Response>;
  disabled: AbortSignal;
  turnSignal?: AbortSignal;
  bodyRoot?: string;
  idempotent?: boolean;
  worker?: WorkerWait;
  onWait?(stop: () => void): () => void;
  intervalSeconds(): number;
  stop(): void;
  report(waiting: boolean, details?: WaitDetails): void;
}

export function retryAt(header: string | null, seconds: number, attempt: number, now = Date.now(), random = Math.random()) {
  const cap = Math.max(seconds, 300);
  const ceiling = Math.min(cap, seconds * Math.max(1.2, 2 ** Math.min(30, attempt - 1)));
  const floor = Math.max(seconds, ceiling / 2);
  const backoff = now + Math.round((floor + (ceiling - floor) * random) * 1000);
  const hinted = header && (/^\d+$/.test(header) ? now + Number(header) * 1000 : Date.parse(header));
  return typeof hinted === "number" && Number.isFinite(hinted) ? Math.max(backoff, hinted) : backoff;
}

/** Only replay a model POST that returned HTTP 503 before any output reached Codex. */
export async function fetchWith503Wait(url: string, options: RequestInit & { duplex?: "half" }, req: IncomingMessage, ctx: Retry503Context, captured?: (bytes:number)=>void) {
  const signal = AbortSignal.any([options.signal!, ...(ctx.turnSignal ? [ctx.turnSignal] : [])]);
  const stopRequest = new AbortController();
  const stopWaiting = () => { if (!stopRequest.signal.aborted) { stopRequest.abort(); ctx.stop(); } };
  let attempt = 0, since = 0, unregister: (() => void) | undefined;
  let body: Awaited<ReturnType<typeof captureRequestBody>> | undefined;
  try {
    await ctx.worker?.acquire(signal);
    body = await captureRequestBody(req, ctx.bodyRoot ?? join(tmpdir(), "amr-codex-requests"), signal);
    captured?.(body.size);
    let attemptSignal = signal;
    for (;;) {
      attemptSignal.throwIfAborted();
      const stream = body.stream?.();
      let response: Response;
      try {
        response = await (ctx.send ?? fetch)(url, { ...options, signal: attemptSignal, body: stream ? Readable.toWeb(stream) as ReadableStream<Uint8Array> : body.bytes });
      } finally {
        if (stream) { stream.destroy(); await finished(stream).catch(() => {}); }
      }
      if (response.status !== 503 || ctx.disabled.aborted) {
        if (attempt && response.ok) ctx.report(false);
        return response;
      }
      if (++attempt === 1) {
        since = Date.now();
        ctx.disabled.addEventListener("abort", stopWaiting, { once: true });
        attemptSignal = AbortSignal.any([signal, stopRequest.signal]);
        unregister = ctx.onWait?.(stopWaiting);
      }
      const nextAt = retryAt(response.headers.get("retry-after"), ctx.intervalSeconds(), attempt);
      const details = { since, nextAt, attempt, phase: "delay" as const };
      await response.body?.cancel();
      attemptSignal.throwIfAborted();
      ctx.worker?.park();
      ctx.report(true, details);
      while (Date.now() < nextAt) await delay(Math.min(nextAt - Date.now(), 2_147_483_647), undefined, { signal: attemptSignal });
      let queued = false;
      await ctx.worker?.acquire(attemptSignal, () => {
        queued = true;
        ctx.report(true, { ...details, phase: "capacity" });
      });
      if (queued) ctx.report(true, { ...details, phase: "request" });
    }
  } finally {
    ctx.disabled.removeEventListener("abort", stopWaiting);
    unregister?.();
    ctx.worker?.close();
    await body?.dispose();
  }
}
