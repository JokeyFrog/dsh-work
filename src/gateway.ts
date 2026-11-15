import { randomUUID } from "node:crypto";
import { quotedEvidence, rows, type HiklinkPort } from "./hiklink.js";
import type { Cloud } from "./cloud.js";

export interface BotInbound {
  transId?: string;
  id: string;
  session: string;
  sender: string;
  text: string;
  unsupported: boolean;
  quoteMessage?: unknown;
  quoteSeq?: number;
}
// Older gateway frames can carry just the sequence for the quoting reply.
export async function resolveBotQuote(cli: HiklinkPort, appId: string, owner: string, message: BotInbound): Promise<BotInbound> {
  const snapshot = message.quoteMessage && message.text.trim() ? {...message, unsupported: false} : message;
  if (snapshot !== message && quotedEvidence(snapshot.quoteMessage, "").quote.kind !== "unavailable") return snapshot;
  const seq = message.quoteSeq;
  if (!seq || !Number.isSafeInteger(seq) || seq < 1) return snapshot;
  const pair = [appId + "," + owner, owner + "," + appId];
  const chats = rows(await cli.call(["im", "chat", "--username", appId]))
    .filter(row => row.chatType === "HIKLINK_ROBOT" && pair.includes(row.chatBizNo));
  if (chats.length !== 1 || !chats[0].chatNo) return snapshot;
  const chatId = String(chats[0].chatNo);
  const response = await cli.call(["im", "messages", "--chat-no", chatId, "--begin-seq", String(seq), "--end-seq", String(seq)]);
  const reply = rows(response).find(r => String(r.chatNo) === chatId && Number(r.seqId) === seq &&
    r.senderUid === owner && r.msgType === "quote_message" && r.status === "ENABLE" && ![true, "Y"].includes(r.removeStatus));
  if (!reply) return snapshot;
  let body = reply.content;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { return snapshot; } }
  const quote = body?.quoteMessage;
  if (!quote || (quote.chatNo != null && String(quote.chatNo) !== chatId) ||
      typeof body.text !== "string" || !body.text.trim()) return snapshot;
  return {...message, quoteMessage: quote, text: body.text, unsupported: false};
}

export interface RelayFence { connector_id: string; generation: string; instance_id: string }

/** Only the platform owns MOA sockets. Polling and processing have separate lifetimes. */
export class BotGateway {
  private stopped = true;
  private timer?: ReturnType<typeof setTimeout>;
  private processing = new Set<string>();
  private queue = Promise.resolve();
  private leased = false;
  private leaseUntil = 0;
  private get leaseValid() { return this.leased && performance.now() < this.leaseUntil; }
  constructor(
    private cloud: Pick<Cloud, "request">,
    private channelId: string,
    private fence: RelayFence,
    private inbound: (message: BotInbound, receivedAt: number) => Promise<void>,
    private state: (state: "connecting" | "online" | "offline" | "failed", error?: string) => void,
    private interval = 2000,
  ) {}
  private path(suffix: string) { return `/hikbot-channels/${encodeURIComponent(this.channelId)}/local-binding${suffix}`; }
  start() { this.stopped = false; this.state("connecting"); void this.poll(); }
  stop() { this.stopped = true; this.leased = false; clearTimeout(this.timer); }
  private async poll() {
    if (this.stopped) return;
    try {
      const started = performance.now();
      const result = await this.cloud.request(this.path("/polls"), this.fence);
      if (this.stopped) return;
      this.leased = true;
      this.leaseUntil = started + 30000;
      this.state(result.data.gateway_online ? "online" : "connecting",
        result.data.outbound_unknown ? `${result.data.outbound_unknown} 条消息发送结果未确认，请在 HikLink 核对` : undefined);
      const receivedAt = Date.now();
      for (const message of result.data.messages as BotInbound[]) {
        if (this.processing.has(message.id)) continue;
        this.processing.add(message.id);
        this.queue = this.queue.catch(() => {}).then(async () => {
          if (this.stopped || !this.leaseValid) return;
          await this.inbound(message, receivedAt);
          if (this.stopped || !this.leaseValid) return;
          await this.cloud.request(this.path("/receipts"), { ...this.fence, message_id: message.id });
        }).catch((e) => { if (!this.stopped) this.state("offline", e.message); })
          .finally(() => this.processing.delete(message.id));
      }
    } catch (e: any) {
      this.leased = false;
      if (this.stopped) return;
      const terminal = [401, 403, 404].includes(e.status) || e.code === "HIKBOT_BINDING_CHANGED";
      this.state(terminal ? "failed" : "offline", e.message);
      if (terminal) { this.stop(); return; }
    }
    if (!this.stopped) {
      this.timer = setTimeout(() => void this.poll(), this.interval);
      this.timer.unref?.();
    }
  }
  async send(text: string, key: string = randomUUID(), signal?: AbortSignal) {
    signal?.throwIfAborted();
    if (this.stopped || !this.leaseValid) throw new Error("平台通道尚未连接，请恢复连接后核对反馈");
    const result = await this.cloud.request(this.path("/messages"), { ...this.fence, key, text }, undefined, undefined, signal);
    if (["unknown", "cancelled", "expired"].includes(result.data.state))
      throw Object.assign(new Error("平台发送结果未确认，请核对 HikBot；不会自动重复发送"), { code: "HIKBOT_OUTCOME_UNKNOWN" });
  }
}
