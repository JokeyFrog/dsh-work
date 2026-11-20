import { build } from "esbuild";
import { readFile } from "node:fs/promises";

/** Keep the public DSH loader entry while bundling the typed native Codex projection. */
export async function clientBundle() {
  const helper = await build({ entryPoints: ["src/client-entry.ts"], bundle: true, write: false, format: "iife", globalName: "AmrCodexChat", platform: "browser", target: "es2022" });
  const source = await readFile("src/client.js", "utf8");
  const marker = "/* AMR_CODEX_CHAT_INSTALL */";
  if (!source.includes(marker)) throw Error("Codex native client installation marker is missing");
  return helper.outputFiles[0].text + "\n" + source.replace(marker, 'AmrCodexChat.installSessionReferenceDrag(ctx, React, decorate); AmrCodexChat.installControllerRecordChat(ctx.uiConversation.events); AmrCodexChat.installCodexChat(ctx, React, require("@deepseek-ai/dsh-client-ui-primitives"), decorate, api); AmrCodexChat.installConversationHarness(ctx, React, require("@deepseek-ai/dsh-client-ui-primitives"), api, () => Boolean(useMode().account), decorate);');
}
