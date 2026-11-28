import type { ServerRequestMethod } from "./codex-protocol.generated.js";

// Register only facilities this client actually owns. Codex uses its native tool catalog.
const handling = {
  "item/commandExecution/requestApproval": "question",
  "item/fileChange/requestApproval": "question",
  "item/permissions/requestApproval": "question",
  "item/tool/requestUserInput": "question",
  "mcpServer/elicitation/request": "question",
  "currentTime/read": "clock",
  "account/chatgptAuthTokens/refresh": "unsupported",
  "item/tool/call": "unsupported",
  "attestation/generate": "unsupported",
  "applyPatchApproval": "unsupported",
  "execCommandApproval": "unsupported",
} as const satisfies Record<ServerRequestMethod, "question" | "clock" | "unsupported">;

export class UnsupportedCodexRequest extends Error {}
export function codexRequestHandler(method: string) {
  if (Object.hasOwn(handling, method)) {
    const handler = handling[method as ServerRequestMethod];
    if (handler !== "unsupported") return handler;
  }
  throw new UnsupportedCodexRequest("Unsupported client interaction");
}
