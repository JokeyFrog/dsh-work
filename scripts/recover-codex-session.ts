import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { verifiedSessionCopy } from "./verified-session-copy.js";

export function codexSessionRecovery(sdk: string) {
  return verifiedSessionCopy(sdk, () => {
    let active: { turn: number; step: number } | undefined;
    return {
      update(event) {
        const data = event.data;
        if (event.type === "plugin:amr-codex/start" && Number.isInteger(data?.turn) && Number.isInteger(data?.step)) {
          active = { turn: data.turn, step: data.step };
          return;
        }
        if (["turn/start", "step/start", "turn/end", "step/end"].includes(event.type)) active = undefined;
        if (!active || event.type !== "assistant/message" || event.surfaceOp !== "append" ||
            data?.turn !== active.turn || data.step !== active.step) return;
        const message = data.message, source = message?.source;
        if (message?.role !== "assistant" || !source || Object.hasOwn(source, "kind") ||
            typeof source.provider !== "string" || typeof source.model !== "string") return;
        return { ...event, data: { stream: [], ...data, message: { ...message, source: { ...source, kind: "model" } } } };
      },
    };
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [sdk, input, output] = process.argv.slice(2);
  if (!sdk || !input || !output) throw Error("用法：node --import tsx scripts/recover-codex-session.ts <DSH node_modules> <原日志> <新副本>");
  const recover = await codexSessionRecovery(sdk);
  console.log(JSON.stringify({ changed: await recover(input, output) }));
}
