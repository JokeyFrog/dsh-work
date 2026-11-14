import type { WorkerImage } from "./types.js";

/** Functions come from the installed DSH SDK, including its attachment vocabulary. */
export interface CodexInputSdk {
  appendRecord(session: any, type: string, data: unknown): unknown;
  emitAgentEvent?(ctx: any, agent: any, name: string, data: unknown): void;
  fileHandleText(ref: any, path: string | undefined): string;
  offloadedImageText(ref: any, access?: { readonlyPath: string }): string;
  requestImageHandleText(ref: any, version: any, access?: { readonlyPath: string }): string;
}

/** Convert only newly admitted DSH inputs; Codex retains and compacts its own history. */
export async function codexInput(
  ctx: any, sdk: CodexInputSdk, messages: any[],
  route: { provider: string; model: string }, signal: AbortSignal,
) {
  const images: WorkerImage[] = [], indices = new Map<string, number>();
  const history: unknown[] = [];
  for (const message of messages) {
    signal.throwIfAborted();
    if (["system", "developer"].includes(message.role)) continue;
    const content: any[] = [];
    for (const block of message.content ?? []) {
      if (block.type === "file") {
        // CLI tools run on the host, which can differ from DSH's execution-world path.
        content.push({ type: "text", text: sdk.fileHandleText(block.attachment, ctx.attachments.fileHostPath(block.attachment)) });
      } else if (block.type === "image") {
        const ref = block.attachment;
        const path = ctx.attachments.imageHostPath?.(ref);
        const access = path ? { readonlyPath: path } : undefined;
        if (block.offloaded === true) {
          content.push({ type: "text", text: sdk.offloadedImageText(ref, access) });
          continue;
        }
        let index = indices.get(ref.attachmentId);
        if (index === undefined) {
          const target = ctx.llm.imageRequestTarget(route.provider, route.model, ref);
          const image = await ctx.attachments.readImageRequest(ref, target, signal);
          index = images.length;
          indices.set(ref.attachmentId, index);
          images.push({ bytes: image.data, mime: image.mediaType, name: ref.name ?? "image-" + index, sourceId: message.id ?? "native" });
          content.push({ type: "text", text: sdk.requestImageHandleText(ref, image, access) });
        }
        content.push({ type: "text", text: `附图 ${index + 1}，对应本条输入。` });
      } else if (block.type !== "reasoning") content.push(block);
    }
    if (content.length) history.push({ role: message.role, content });
  }
  const only = history.length === 1 ? history[0] as any : undefined;
  return { prompt: only?.role === "user" && only.content.every((b: any) => b.type === "text")
    ? only.content.map((b: any) => b.text).join("\n")
    : "以下为从 DSH 导入的对话内容，请接续最后的用户输入：\n" + JSON.stringify(history), images };
}
