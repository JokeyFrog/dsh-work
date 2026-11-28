import type { WorkerImage } from "./types.js";

/** Event APIs come from the installed DSH SDK. */
export interface CodexInputSdk {
  builtinModels?: import("./dsh-codex-model.js").BuiltinModels;
  parseSessionReferenceText?(text: string): { text: string; references: { sessionId: string; label?: string }[] };
  appendRecord(session: any, type: string, data: unknown): unknown;
  emitAgentEvent?(ctx: any, agent: any, name: string, data: unknown): void;
}

/** DSH-generated rules and runtime notices are not native user input. */
export function codexUserMessage(message: any): boolean {
  return message.role === "user" && (!message.source || message.source.kind === "user");
}

/** Supply visible dialogue since this CLI last completed a turn, only at an explicit switch. */
export function switchHistory(session: any, harness: "codex", resume: boolean): string | undefined {
  const log = session.snapshotEvents();
  const boundary = log.findLastIndex((e: any) => e.type === "plugin:amr-codex/selection" && e.data?.inheritHistory);
  if (boundary < (session.inheritedEventCount ?? 0) || log[boundary].data.harness !== harness) return;
  const threadEvent = "plugin:amr-" + harness + "/thread";
  let nativeTurn: number | undefined, lastCompleted = -1;
  for (let i = 0; resume && i < log.length; i++) {
    const { type, data } = log[i];
    if (type === threadEvent) nativeTurn = data.turn;
    if (type === "turn/end" && nativeTurn !== undefined && nativeTurn === data.turn && data.reason?.kind === "completed")
      lastCompleted = i;
  }
  if (lastCompleted >= boundary) return;
  // Prefer recent messages within a bounded transfer. Files and tool results are never reopened.
  const messages: { role: string; text: string }[] = [];
  let remaining = 24000;
  for (let i = boundary - 1; i > lastCompleted && remaining > 0; i--) {
    const event = log[i];
    const message = event.type === "user/message" && codexUserMessage(event.data) ? event.data :
      event.type === "assistant/message" && event.data.message?.role === "assistant" ? event.data.message : undefined;
    if (!message) continue;
    const text = message.content?.filter((b: any) => b.type === "text").map((b: any) => b.text).join("\n");
    if (!text) continue;
    const excerpt = text.length > remaining ? "…" + text.slice(text.length - remaining + 1) : text;
    messages.push({ role: message.role, text: excerpt });
    remaining -= excerpt.length + 32;
  }
  // An empty transfer still marks the first turn after an explicit switch.
  return messages.length ? "以下是当前对话切换 CLI 前的历史摘录，仅作上下文。当前请求和工具授权以本轮为准。\n" + JSON.stringify(messages.reverse()) : "";
}

// The Codex port bypasses DSH pre-step. Expand only mentions in this direct user message
// through the same resolver, including its snapshot budget and untrusted-context framing.
async function referencedContent(ctx: any, agent: any, blocks: any[], route: { provider: string; model: string },
  signal: AbortSignal, parse?: CodexInputSdk["parseSessionReferenceText"]) {
  if (!blocks.some(b => b.type === "text" && b.text.includes("dsh-session:"))) return blocks;
  if (!parse) throw Error("当前 DSH SDK 缺少对话引用解析能力");
  const references: { sessionId: string; label?: string }[] = [];
  const content = blocks.map(block => {
    if (block.type !== "text") return block;
    const parsed = parse(block.text);
    references.push(...parsed.references);
    return { ...block, text: parsed.text };
  });
  if (!references.length) return blocks;
  const resolver = ctx.get("sessionReferenceResolver");
  if (!resolver || !agent) throw Error("当前 DSH 无法读取引用的对话");
  const prepared = await resolver.prepare(agent, content, references, route, signal);
  if (!prepared.additionalContext) throw Error("引用的对话内容未加载");
  return [...prepared.content, ...prepared.additionalContext.content];
}

/** Convert only newly admitted DSH inputs; Codex retains and compacts its own history. */
export async function codexInput(
  ctx: any, messages: any[],
  route: { provider: string; model: string }, signal: AbortSignal,
  reference?: { agent: any; parse: CodexInputSdk["parseSessionReferenceText"] },
) {
  const images: WorkerImage[] = [], submitted: string[] = [];
  const attachments: { index: number; path: string; name: string }[] = [];
  const orderedInputs: Record<string, unknown>[] = [];
  for (const message of messages.filter(codexUserMessage)) {
    const texts: string[] = [];
    for (const block of await referencedContent(ctx, reference?.agent, message.content ?? [], route, signal, reference?.parse)) {
      signal.throwIfAborted();
      if (block.type === "image" && !block.offloaded) {
        const ref = block.attachment;
        const target = ctx.llm.imageRequestTarget(route.provider, route.model, ref);
        const image = await ctx.attachments.readImageRequest(ref, target, signal);
        images.push({ bytes: image.data, mime: image.mediaType, name: ref.name ?? "image", sourceId: message.id ?? "native" });
        orderedInputs.push({ type: "image", url: `data:${image.mediaType};base64,${Buffer.from(image.data).toString("base64")}` });
        continue;
      }
      let text: string;
      if (block.type === "text") text = block.text;
      else if (block.type === "file" || block.type === "image") {
        const path = block.type === "file" ? ctx.attachments.fileHostPath(block.attachment) : (ctx.attachments.imageHostPath?.(block.attachment) ?? block.attachment.attachmentId);
        if (!path) throw Error("无法取得附件的本机路径：" + block.attachment.name);
        attachments.push({ index: orderedInputs.length, path, name: block.attachment.name ?? "attachment" });
        text = path;
      } else continue;
      texts.push(text);
      orderedInputs.push({ type: "text", text, text_elements: [] });
    }
    if (texts.length) submitted.push(texts.join("\n"));
  }
  return { prompt: submitted.join("\n\n"), images, orderedInputs, attachments };
}
