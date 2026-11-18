import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { controllerRecordMessage, controllerRecordType } from "../src/controller-record.js";
import { verifiedSessionCopy } from "./verified-session-copy.js";

export function controllerSessionRecovery(sdk: string) {
  return verifiedSessionCopy(sdk, () => {
    let prefix = true;
    return {
      finished: () => !prefix,
      update(event) {
        if (event.surfaceOp === undefined) return;
        const { surfaceOp, ...rest } = event;
        const record = { ...rest, type: controllerRecordType, ignorable: true };
        if (event.type === "user/message" && surfaceOp === "append" && controllerRecordMessage(record)) return record;
        prefix = false;
      },
    };
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [sdk, input, output] = process.argv.slice(2);
  if (!sdk || !input || !output) throw Error("用法：node --import tsx scripts/recover-controller-session.ts <DSH node_modules> <原日志> <新副本>");
  const recover = await controllerSessionRecovery(sdk);
  console.log(JSON.stringify({ changed: await recover(input, output) }));
}
