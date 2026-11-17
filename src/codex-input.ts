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
  const images: WorkerImage[] = [], indices = new Map<string, number>();
  const inputs: string[] = [];
  for (const message of messages) {
    signal.throwIfAborted();
    // DSH labels generated rules, skills and reminders as user messages too.
    // Native Codex discovers these itself; forward only actual submitted input.
    if (!codexUserMessage(message)) continue;
    const content: any[] = [];
    for (const block of message.content ?? []) {
      if (block.type === "file") {
        // CLI tools run on the host, which can differ from DSH's execution-world path.
        const path = ctx.attachments.fileHostPath(block.attachment);
        content.push({ type: "text", text: `文件附件 ${JSON.stringify(block.attachment.name)}；路径：${path ? JSON.stringify(path) : "不可用"}` });
      } else if (block.type === "image") {
        const ref = block.attachment;
        const path = ctx.attachments.imageHostPath?.(ref);
        if (block.offloaded === true) {
          content.push({ type: "text", text: `图片附件 ${JSON.stringify(ref.name)}；预览未包含；路径：${path ? JSON.stringify(path) : "不可用"}` });
          continue;
        }
        let index = indices.get(ref.attachmentId);
        if (index === undefined) {
          const target = ctx.llm.imageRequestTarget(route.provider, route.model, ref);
          const image = await ctx.attachments.readImageRequest(ref, target, signal);
          index = images.length;
          indices.set(ref.attachmentId, index);
          images.push({ bytes: image.data, mime: image.mediaType, name: ref.name ?? "image-" + index, sourceId: message.id ?? "native" });
          content.push({ type: "text", text: `图片附件 ${JSON.stringify(ref.name)}${path ? `；路径：${JSON.stringify(path)}` : ""}` });
        }
        content.push({ type: "text", text: `附图 ${index + 1}，对应本条输入。` });
      } else if (block.type === "text") content.push(block);
    }
    if (content.length) inputs.push(content.map(b => b.text).join("\n"));
  }
  return { prompt: inputs.join("\n\n"), images };
}
