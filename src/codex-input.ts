import type { WorkerImage } from "./types.js";

/** Event APIs come from the installed DSH SDK. */
export interface CodexInputSdk {
  parseSessionReferenceText?(text: string): { text: string; references: { sessionId: string; label?: string }[] };
  appendRecord(session: any, type: string, data: unknown): unknown;
  emitAgentEvent?(ctx: any, agent: any, name: string, data: unknown): void;
}

/** DSH-generated rules and runtime notices are not native user input. */
export function codexUserMessage(message: any): boolean {
  return message.role === "user" && (!message.source || message.source.kind === "user");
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
        text = path;
      } else continue;
      texts.push(text);
      orderedInputs.push({ type: "text", text, text_elements: [] });
    }
    if (texts.length) submitted.push(texts.join("\n"));
  }
  return { prompt: submitted.join("\n\n"), images, orderedInputs };
}
