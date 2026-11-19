import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import type { IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addAbortSignal, Readable } from "node:stream";
import { buffer } from "node:stream/consumers";
import { finished, pipeline } from "node:stream/promises";
import { setTimeout as delay } from "node:timers/promises";

export interface Retry503Context {
  disabled: AbortSignal;
  turnSignal?: AbortSignal;
  intervalSeconds(): number;
  stop(): void;
  report(waiting: boolean): void;
}

function retryAt(header: string | null, seconds: number) {
  const now = Date.now(), minimum = now + seconds * 1000;
  if (!header) return minimum;
  const hinted = /^\d+$/.test(header) ? now + Number(header) * 1000 : Date.parse(header);
  return Number.isFinite(hinted) ? Math.max(minimum, hinted) : minimum;
}

/** Only replay a model POST that returned HTTP 503 before any output reached Codex. */
export async function fetchWith503Wait(url: string, options: RequestInit & { duplex?: "half" }, req: IncomingMessage, ctx: Retry503Context) {
  const signals = [options.signal!, ...(ctx.turnSignal ? [ctx.turnSignal] : [])];
  const signal = AbortSignal.any(signals);
  let directory: string | undefined;
  const stopRequest = new AbortController();
  const stopWaiting = () => { stopRequest.abort(); ctx.stop(); };
  let waiting = false;
  try {
    // Large context windows and inline images must not be buffered in host memory.
    const length = Number(req.headers["content-length"]);
    let bytes: Uint8Array<ArrayBuffer> | undefined, file: string | undefined;
    if (length >= 0 && length <= 2 * 1024 * 1024) {
      bytes = new Uint8Array(await buffer(addAbortSignal(signal, req)));
    } else {
      directory = await mkdtemp(join(tmpdir(), "amr-codex-request-"));
      file = join(directory, "body");
      await pipeline(req, createWriteStream(file, { mode: 0o600 }), { signal });
    }
    let attemptSignal = signal;
    for (;;) {
      attemptSignal.throwIfAborted();
      const stream = file ? createReadStream(file) : undefined;
      let response;
      try {
        response = await fetch(url, { ...options, signal: attemptSignal, body: stream ? Readable.toWeb(stream) as ReadableStream<Uint8Array> : bytes });
      } finally {
        if (stream) { stream.destroy(); await finished(stream).catch(() => {}); }
      }
      if (response.status !== 503 || ctx.disabled.aborted) {
        if (waiting && response.ok) ctx.report(false);
        return response;
      }
      if (!waiting) {
        waiting = true;
        ctx.disabled.addEventListener("abort", stopWaiting, { once: true });
        attemptSignal = AbortSignal.any([...signals, stopRequest.signal]);
        ctx.report(true);
      }
      const next = retryAt(response.headers.get("retry-after"), ctx.intervalSeconds());
      await response.body?.cancel();
      while (Date.now() < next) await delay(Math.min(next - Date.now(), 2_147_483_647), undefined, { signal: attemptSignal });
    }
  } finally {
    if (waiting) ctx.disabled.removeEventListener("abort", stopWaiting);
    if (directory) await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}
