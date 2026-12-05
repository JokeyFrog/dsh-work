import * as dns from "node:dns";
import { once } from "node:events";
import * as http from "node:http";
import * as https from "node:https";
import * as net from "node:net";
import type { Duplex, Readable } from "node:stream";
import type { TLSSocket } from "node:tls";
import * as zlib from "node:zlib";

export type DnsResolver = typeof dns.lookup;

export function fastDnsLookup(
  hostname: string,
  options: dns.LookupOptions | number | ((err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void),
  callback?: (err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void,
  resolver: DnsResolver = dns.lookup,
): void {
  const done = typeof options === "function" ? options : callback!;
  const normalized: dns.LookupOptions = typeof options === "function" ? {} : typeof options === "number" ? { family: options } : { ...options };
  const numericFamily = normalized.family === "IPv4" ? 4 : normalized.family === "IPv6" ? 6 : normalized.family;
  if (net.isIP(hostname) !== 0 || numericFamily === 4 || numericFamily === 6) {
    resolver(hostname, normalized as dns.LookupAllOptions, done as any);
    return;
  }
  let settled = false;
  let ipv4Done = false;
  let ipv6Started = false;
  let ipv6Done = false;
  let firstError: NodeJS.ErrnoException | null = null;
  let staggerTimer: ReturnType<typeof setTimeout> | undefined;

  const clearStagger = () => {
    if (staggerTimer) {
      clearTimeout(staggerTimer);
      staggerTimer = undefined;
    }
  };
  const succeed = (result: string | dns.LookupAddress[], family: number) => {
    if (settled) return;
    settled = true;
    clearStagger();
    if (normalized.all) {
      const addresses = Array.isArray(result) ? result : [{ address: String(result), family }];
      done(null, addresses);
      return;
    }
    if (Array.isArray(result)) {
      const first = result[0];
      if (first) {
        done(null, first.address, first.family);
        return;
      }
    } else {
      done(null, String(result), family);
      return;
    }
  };
  const checkBothFailed = () => {
    if (settled || !ipv4Done || !ipv6Done) return;
    settled = true;
    clearStagger();
    done(firstError ?? Object.assign(new Error("getaddrinfo ENOTFOUND " + hostname), { code: "ENOTFOUND" }), "");
  };
  const startIpv6 = () => {
    if (settled || ipv6Started) return;
    ipv6Started = true;
    clearStagger();
    resolver(hostname, { ...normalized, family: 6, all: Boolean(normalized.all) } as dns.LookupAllOptions,
      (err6: NodeJS.ErrnoException | null, res6: string | dns.LookupAddress[], fam6?: number) => {
        ipv6Done = true;
        const hasIpv6 = !err6 && res6 && (!Array.isArray(res6) || res6.length > 0);
        if (hasIpv6) {
          succeed(res6, fam6 ?? 6);
          return;
        }
        firstError ??= err6;
        checkBothFailed();
      });
  };

  staggerTimer = setTimeout(startIpv6, 50);
  staggerTimer.unref();

  resolver(hostname, { ...normalized, family: 4, all: Boolean(normalized.all) } as dns.LookupAllOptions,
    (err4: NodeJS.ErrnoException | null, res4: string | dns.LookupAddress[], fam4?: number) => {
      ipv4Done = true;
      const hasIpv4 = !err4 && res4 && (!Array.isArray(res4) || res4.length > 0);
      if (hasIpv4) {
        succeed(res4, fam4 ?? 4);
        return;
      }
      firstError ??= err4;
      startIpv6();
      checkBothFailed();
    });
}

export interface UpstreamPoolOptions {
  connectTimeoutMs?: number;
  freeSocketTimeoutMs?: number;
  lookup?: DnsResolver;
}

export interface CodexUpstreamPool {
  fetch(url: string, init?: RequestInit & { duplex?: "half" }, connectTimeoutMs?: number): Promise<Response>;
  close(): void;
}

function createBodyDecoder(encoding: string): Duplex | undefined {
  if (encoding === "gzip" || encoding === "x-gzip") return zlib.createGunzip();
  if (encoding === "deflate") return zlib.createInflate();
  if (encoding === "br") return zlib.createBrotliDecompress();
  if (encoding === "zstd" && typeof (zlib as any).createZstdDecompress === "function") return (zlib as any).createZstdDecompress();
  return undefined;
}

function incomingToWebStream(res: http.IncomingMessage, source: Readable, signal?: AbortSignal | null): ReadableStream<Uint8Array> {
  let finished = false;
  let onAbort: (() => void) | undefined;
  const cleanup = () => {
    if (onAbort && signal) signal.removeEventListener("abort", onAbort);
    onAbort = undefined;
  };
  return new ReadableStream<Uint8Array>({
    start(controller) {
      const fail = (reason: unknown) => {
        if (finished) return;
        finished = true;
        cleanup();
        try { controller.error(reason instanceof Error ? reason : new Error(String(reason))); } catch {}
        res.destroy();
        if (source !== res) source.destroy();
      };
      if (signal) {
        if (signal.aborted) {
          fail(signal.reason ?? new DOMException("The operation was aborted", "AbortError"));
          return;
        }
        onAbort = () => fail(signal.reason ?? new DOMException("The operation was aborted", "AbortError"));
        signal.addEventListener("abort", onAbort, { once: true });
      }
      source.on("data", (chunk: Buffer) => {
        if (finished) return;
        controller.enqueue(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength));
        if ((controller.desiredSize ?? 1) <= 0) source.pause();
      });
      source.on("end", () => {
        if (finished) return;
        if (!res.complete) {
          fail(Object.assign(new Error("Premature close"), { code: "UND_ERR_SOCKET" }));
          return;
        }
        finished = true;
        cleanup();
        controller.close();
      });
      source.on("error", fail);
      if (source !== res) {
        res.on("error", err => source.destroy(err));
      }
      res.on("aborted", () => fail(Object.assign(new Error("Premature close"), { code: "UND_ERR_SOCKET" })));
      res.on("close", () => {
        if (!finished && !res.complete) fail(Object.assign(new Error("Premature close"), { code: "UND_ERR_SOCKET" }));
      });
    },
    pull() {
      source.resume();
    },
    cancel() {
      finished = true;
      cleanup();
      res.destroy();
      if (source !== res) source.destroy();
    },
  });
}

export function createCodexUpstreamPool(poolOptions: UpstreamPoolOptions = {}): CodexUpstreamPool {
  const defaultConnectTimeoutMs = poolOptions.connectTimeoutMs ?? 30_000;
  const freeSocketTimeoutMs = poolOptions.freeSocketTimeoutMs ?? 25_000;
  const lookup: net.LookupFunction = (hostname, opts, cb) => fastDnsLookup(hostname, opts, cb, poolOptions.lookup);
  const httpAgent = new http.Agent({ keepAlive: true, keepAliveMsecs: 15_000, maxFreeSockets: 16, lookup });
  const httpsAgent = new https.Agent({ keepAlive: true, keepAliveMsecs: 15_000, maxFreeSockets: 16, lookup });
  const freeTimers = new WeakMap<net.Socket, ReturnType<typeof setTimeout>>();

  const clearFreeTimer = (socket: net.Socket) => {
    const existing = freeTimers.get(socket);
    if (existing) {
      clearTimeout(existing);
      freeTimers.delete(socket);
    }
  };
  for (const agent of [httpAgent, httpsAgent]) {
    agent.on("free", (socket: net.Socket) => {
      clearFreeTimer(socket);
      const timer = setTimeout(() => {
        freeTimers.delete(socket);
        socket.destroy();
      }, freeSocketTimeoutMs);
      timer.unref();
      freeTimers.set(socket, timer);
    });
  }

  const sendOnce = (url: string, init: (RequestInit & { duplex?: "half" }) | undefined, timeoutMs: number): Promise<{ response: Response; reused: boolean }> => {
    const target = new URL(url);
    const isHttps = target.protocol === "https:";
    if (!isHttps && target.protocol !== "http:") {
      return Promise.reject(new TypeError("Unsupported protocol: " + target.protocol));
    }
    const signal = init?.signal;
    if (signal?.aborted) {
      return Promise.reject(signal.reason ?? new DOMException("The operation was aborted", "AbortError"));
    }
    const method = (init?.method ?? "GET").toUpperCase();
    const headerBag = new Headers(init?.headers);
    if (!headerBag.has("accept-encoding")) headerBag.set("accept-encoding", "gzip, deflate, br");
    const rawBody = init?.body;
    const isBufferedBody = rawBody == null || typeof rawBody === "string" || rawBody instanceof Uint8Array;
    if (rawBody != null && isBufferedBody && !headerBag.has("content-length")) {
      const byteLen = typeof rawBody === "string" ? Buffer.byteLength(rawBody) : rawBody.byteLength;
      headerBag.set("content-length", String(byteLen));
    }
    const outgoingHeaders: Record<string, string> = {};
    headerBag.forEach((headerValue, headerKey) => {
      outgoingHeaders[headerKey] = headerValue;
    });

    return new Promise((resolve, reject) => {
      let settled = false;
      let connectTimer: ReturnType<typeof setTimeout> | undefined;
      let onAbort: (() => void) | undefined;

      const clearConnect = () => {
        if (connectTimer) {
          clearTimeout(connectTimer);
          connectTimer = undefined;
        }
      };
      const detachAbort = () => {
        if (onAbort && signal) signal.removeEventListener("abort", onAbort);
        onAbort = undefined;
      };
      const fail = (err: unknown) => {
        if (settled) return;
        settled = true;
        clearConnect();
        detachAbort();
        const enriched = err instanceof Error ? err : new Error(String(err));
        (enriched as any).reusedSocket = Boolean(req.reusedSocket);
        reject(enriched);
      };

      const transport = isHttps ? https : http;
      const req = transport.request(target, {
        method,
        headers: outgoingHeaders,
        agent: isHttps ? httpsAgent : httpAgent,
      });

      connectTimer = setTimeout(() => {
        req.destroy(Object.assign(new Error("Connect Timeout Error (attempted address: " + target.host + ", timeout: " + timeoutMs + "ms)"), {
          code: "UND_ERR_CONNECT_TIMEOUT",
        }));
      }, timeoutMs);
      connectTimer.unref();

      if (signal) {
        onAbort = () => {
          const reason = signal.reason ?? new DOMException("The operation was aborted", "AbortError");
          req.destroy(reason instanceof Error ? reason : new Error(String(reason)));
          fail(reason);
        };
        signal.addEventListener("abort", onAbort, { once: true });
      }

      req.on("socket", (socket: net.Socket) => {
        clearFreeTimer(socket);
        if (isHttps) {
          const tlsSocket = socket as TLSSocket;
          if (!tlsSocket.connecting && tlsSocket.encrypted) clearConnect();
          else tlsSocket.once("secureConnect", clearConnect);
        } else if (!socket.connecting) {
          clearConnect();
        } else {
          socket.once("connect", clearConnect);
        }
      });

      req.on("error", fail);

      req.on("response", (res: http.IncomingMessage) => {
        clearConnect();
        detachAbort();
        if (settled) {
          res.destroy();
          return;
        }
        const status = res.statusCode ?? 502;
        if ((init?.redirect ?? "follow") === "error" && status >= 300 && status < 400) {
          settled = true;
          res.destroy();
          reject(Object.assign(new TypeError("Redirect is not allowed"), { code: "ERR_UNEXPECTED_REDIRECT" }));
          return;
        }
        const responseHeaders = new Headers();
        for (const [headerName, headerValue] of Object.entries(res.headers)) {
          if (headerValue === undefined) continue;
          if (Array.isArray(headerValue)) {
            if (headerName.toLowerCase() === "set-cookie") {
              for (const cookie of headerValue) responseHeaders.append(headerName, cookie);
            } else {
              responseHeaders.set(headerName, headerValue.join(", "));
            }
          } else {
            responseHeaders.set(headerName, headerValue);
          }
        }
        const noBody = status === 204 || status === 205 || status === 304 || method === "HEAD";
        let bodyStream: ReadableStream<Uint8Array> | null = null;
        if (!noBody) {
          const encoding = (res.headers["content-encoding"] ?? "").toLowerCase().trim();
          const decoder = encoding ? createBodyDecoder(encoding) : undefined;
          if (decoder) {
            responseHeaders.delete("content-encoding");
            responseHeaders.delete("content-length");
            res.pipe(decoder);
            bodyStream = incomingToWebStream(res, decoder, signal);
          } else {
            bodyStream = incomingToWebStream(res, res, signal);
          }
        } else {
          res.resume();
        }
        settled = true;
        resolve({
          response: new Response(bodyStream, { status, statusText: res.statusMessage ?? "", headers: responseHeaders }),
          reused: Boolean(req.reusedSocket),
        });
      });

      if (rawBody == null) {
        req.end();
      } else if (typeof rawBody === "string" || rawBody instanceof Uint8Array) {
        req.end(rawBody);
      } else {
        void (async () => {
          try {
            for await (const chunk of rawBody as unknown as AsyncIterable<Uint8Array>) {
              if (settled || req.destroyed) return;
              if (!req.write(chunk)) await once(req, "drain", signal ? { signal } : undefined);
            }
            if (!settled && !req.destroyed) req.end();
          } catch (streamErr) {
            req.destroy(streamErr instanceof Error ? streamErr : new Error(String(streamErr)));
            fail(streamErr);
          }
        })();
      }
    });
  };

  return {
    async fetch(url, init, connectTimeoutMs) {
      const timeoutMs = Math.max(1_000, connectTimeoutMs ?? defaultConnectTimeoutMs);
      const replayable = init?.body == null || typeof init.body === "string" || init.body instanceof Uint8Array;
      try {
        const { response } = await sendOnce(url, init, timeoutMs);
        return response;
      } catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code;
        if (replayable && (err as any)?.reusedSocket && !init?.signal?.aborted && (code === "ECONNRESET" || code === "EPIPE" || code === "UND_ERR_SOCKET")) {
          const { response } = await sendOnce(url, init, timeoutMs);
          return response;
        }
        throw err;
      }
    },
    close() {
      httpAgent.destroy();
      httpsAgent.destroy();
    },
  };
}
