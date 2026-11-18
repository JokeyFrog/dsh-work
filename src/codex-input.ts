import type { WorkerImage } from "./types.js";

/** Event APIs come from the installed DSH SDK. */
export interface CodexInputSdk {
  appendRecord(session: any, type: string, data: unknown): unknown;
  emitAgentEvent?(ctx: any, agent: any, name: string, data: unknown): void;
}

/** DSH-generated rules and runtime notices are not native user input. */
export function codexUserMessage(message: any): boolean {
  return message.role === "user" && (!message.source || message.source.kind === "user");
}

/** Convert only newly admitted DSH inputs; Codex retains and compacts its own history. */
export async function codexInput(
  ctx: any, messages: any[],
  route: { provider: string; model: string }, signal: AbortSignal,
) {
  const images: WorkerImage[] = [], submitted: string[] = [];
  const orderedInputs: Record<string, unknown>[] = [];
  for (const message of messages.filter(codexUserMessage)) {
    const texts: string[] = [];
    for (const block of message.content ?? []) {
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
