import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open } from "node:fs/promises";
import { join } from "node:path";
import type { Assistant } from "./types.js";
import { CodexHarness } from "./codex-harness.js";
import { CodexRunMetrics } from "./codex-metrics.js";
import { resolveCodexModel } from "./dsh-codex-model.js";

export type StudioCodexInput = {
  workDir: string;
  prompt: string;
  transparent: boolean;
  referenceFile?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
};

/** Run each image request through the same DSH model relay and native app-server as conversations. */
export async function generateStudioWithCodex(ctx: any, runner: Pick<CodexHarness, "start">,
  root: string, assistant: Assistant, input: StudioCodexInput) {
  const started = Date.now();
  const signal = AbortSignal.any([input.signal ?? new AbortController().signal, AbortSignal.timeout(input.timeoutMs ?? 15 * 60_000)]);
  const model = await resolveCodexModel(ctx, assistant);
  signal.throwIfAborted();
  const format = input.transparent
    ? "Square PNG with a real transparent background."
    : "Landscape 3:2 opaque PNG filling the frame.";
  if (input.referenceFile && (!/^[\w.-]+$/.test(input.referenceFile) || [".", ".."].includes(input.referenceFile))) throw Error("参考图片名称无效");
  const reference = input.referenceFile ? `\nReference: ./${input.referenceFile} is an input picture; preserve it.` : "";
  const prompt = "$imagegen Generate one image with the image generation tool and copy it as image.png in the current directory. " +
    "Do not modify any other files or request additional permissions.\n" + `Image: ${input.prompt}\nFormat: ${format}${reference}`;
  let outcome: { state: string; error?: string } | undefined;
  let tokens: number | null = null;
  const metrics = new CodexRunMetrics(() => undefined);
  const run = await runner.start({
    id: "studio-" + randomUUID(), root, cwd: input.workDir, model, prompt, images: [], signal,
    policy: { sandbox: "workspace-write", approvalPolicy: "never", writableRoots: [input.workDir] },
    message() {},
    notification(event) { tokens = metrics.accept(event)?.usage?.totalTokens ?? tokens; },
    async finished(value) { outcome = value; },
  });
  await run.settled;
  if (outcome?.state !== "done") throw Error(outcome?.error ?? "Codex 生图没有取得完成回执");
  signal.throwIfAborted();
  const file = join(input.workDir, "image.png");
  const stat = await lstat(file).catch(() => undefined);
  if (!stat?.isFile() || stat.isSymbolicLink() || stat.size === 0 || stat.size > 32 * 1024 * 1024)
    throw Error("Codex 未生成可读取的 image.png，或图片大小超出限制");
  const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const current = await handle.stat();
    if (!current.isFile() || current.size === 0 || current.size > 32 * 1024 * 1024) throw Error("Codex 图片大小超出限制");
    const bytes = await handle.readFile();
    if (bytes.byteLength > 32 * 1024 * 1024) throw Error("Codex 图片大小超出限制");
    return { image: new Uint8Array(bytes), tokens, seconds: Math.round((Date.now() - started) / 1000) };
  } finally { await handle.close(); }
}
