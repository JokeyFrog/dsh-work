import type { CodexNotification } from "./codex-harness.js";
import type { ServerNotificationMethod, TurnDiffUpdatedNotification } from "./codex-protocol.generated.js";

// Service notifications are consumed by their owner or omitted from the transcript.
const route = {
  "account/gatewayOAuth/changed": "service",
  "account/login/completed": "service",
  "account/rateLimits/updated": "service",
  "account/updated": "service",
  "app/list/updated": "service",
  "autoApprovalReview/strictReviewRequired": "warning",
  "command/exec/outputDelta": "service",
  "configWarning": "warning",
  "deprecationNotice": "service",
  "error": "lifecycle",
  "externalAgentConfig/import/completed": "service",
  "externalAgentConfig/import/progress": "service",
  "fs/changed": "service",
  "fuzzyFileSearch/sessionCompleted": "service",
  "fuzzyFileSearch/sessionUpdated": "service",
  "guardianWarning": "warning",
  "hook/completed": "hook",
  "hook/started": "hook",
  "item/agentMessage/delta": "item",
  "item/autoApprovalReview/completed": "approval",
  "item/autoApprovalReview/started": "approval",
  "item/commandExecution/outputDelta": "item",
  "item/commandExecution/terminalInteraction": "item",
  "item/completed": "item",
  "item/fileChange/outputDelta": "item",
  "item/fileChange/patchUpdated": "item",
  "item/mcpToolCall/progress": "item",
  "item/plan/delta": "item",
  "item/reasoning/summaryPartAdded": "item",
  "item/reasoning/summaryTextDelta": "item",
  "item/reasoning/textDelta": "item",
  "item/started": "item",
  "mcpServer/event/stream/notification": "service",
  "mcpServer/oauthLogin/completed": "service",
  "mcpServer/startupStatus/updated": "warning",
  "model/rerouted": "route",
  "model/safetyBuffering/updated": "service",
  "model/verification": "service",
  "modelProvider/authRecoveryCompleted": "service",
  "modelProvider/authRecoveryStarted": "service",
  "process/exited": "service",
  "process/outputDelta": "service",
  "project/changed": "service",
  "rawResponse/completed": "service",
  "rawResponseItem/completed": "service",
  "remoteControl/status/changed": "service",
  "serverRequest/resolved": "service",
  "skills/changed": "service",
  "thread/archived": "service",
  "thread/attachment/updated": "service",
  "thread/closed": "lifecycle",
  "thread/compacted": "service",
  "thread/deleted": "service",
  "thread/environment/connected": "service",
  "thread/environment/disconnected": "service",
  "thread/goal/cleared": "goal",
  "thread/goal/updated": "goal",
  "thread/name/updated": "lifecycle",
  "thread/prediction/updated": "service",
  "thread/project/updated": "service",
  "thread/queue/changed": "service",
  "thread/readState/changed": "service",
  "thread/realtime/closed": "service",
  "thread/realtime/error": "service",
  "thread/realtime/item/completed": "service",
  "thread/realtime/item/started": "service",
  "thread/realtime/item/transcript/delta": "service",
  "thread/realtime/itemAdded": "service",
  "thread/realtime/outputAudio/delta": "service",
  "thread/realtime/sdp": "service",
  "thread/realtime/started": "service",
  "thread/realtime/transcript/delta": "service",
  "thread/realtime/transcript/done": "service",
  "thread/reverted": "service",
  // Provisional RPC results belong to search/sample callers, never to a live reply.
  "thread/sample/textDelta": "service",
  "thread/search/partial": "service",
  "thread/section/changed": "service",
  "thread/settings/updated": "service",
  "thread/started": "lifecycle",
  "thread/status/changed": "lifecycle",
  "thread/tokenUsage/updated": "service",
  "thread/unarchived": "service",
  "turn/completed": "lifecycle",
  "turn/diff/updated": "diff",
  "turn/moderationMetadata": "service",
  "turn/plan/updated": "plan",
  "turn/started": "lifecycle",
  "warning": "warning",
  "windows/worldWritableWarning": "warning",
  "windowsSandbox/setupCompleted": "service",
} as const satisfies Record<ServerNotificationMethod, string>;

function projectionScope(method: string) {
  return Object.hasOwn(route, method) ? route[method as ServerNotificationMethod] : undefined;
}

export function isCodexWarning(method: string) { return projectionScope(method) === "warning"; }

// These two CLI notices give general guidance. Permission and operational warnings require fresh attention.
const advice = {
  skills: "Skill descriptions were shortened to fit the skills context budget. Codex can still see every skill, but some descriptions are shorter. Disable unused skills or plugins to leave more room for the rest.",
  compaction: "Heads up: Long threads and multiple compactions can cause the model to be less accurate. Start a new thread when possible to keep threads small and targeted.",
};
export function codexAdvisory(item: { label?: string; text?: string }) {
  if (item.label !== "Codex 提醒") return;
  if (item.text === advice.skills) return "skills";
  if (item.text === advice.compaction) return "compaction";
}

export function childTranscriptEvent(method: string) {
  const scope = projectionScope(method);
  return scope ? scope !== "service" : ["amr/warning", "amr/child-offline", "amr/child-name", "amr/retry503", "amr/media"].includes(method);
}

function itemKey(id: unknown) {
  if (typeof id !== "string") return;
  return id.startsWith("turn-") || id.startsWith("item:") || id in Object.prototype ? "item:" + id : id;
}

function turnDiff(params: Partial<TurnDiffUpdatedNotification>) {
  return typeof params.diff === "string" && typeof params.threadId === "string" && typeof params.turnId === "string";
}

/** Use the same key for the parent timeline and each child's timeline. */
export function codexProjectionKey({ method, params = {} }: CodexNotification): string | undefined {
  if (["amr/settled", "amr/interrupted", "amr/plan-completed"].includes(method)) return params.itemId;
  if (method === "amr/turn-diff-gzip" && typeof params.gzip === "string" && typeof params.threadId === "string" && typeof params.turnId === "string") return "turn-diff:" + params.turnId;
  if (method === "amr/warning") return "turn-warning:" + params.warningId;
  const scope = projectionScope(method);
  if (scope === "warning") return;
  if (scope === "item" || method === "amr/media") return itemKey(params.item?.id ?? params.itemId);
  if (!scope || scope === "service" || scope === "lifecycle" || scope === "diff" && !turnDiff(params)) return;
  const id = scope === "goal" ? params.threadId : scope === "hook" ? params.run?.id
    : scope === "approval" ? params.reviewId : params.turnId;
  return typeof id === "string" ? "turn-" + scope + ":" + id : undefined;
}

// User-level configuration notices repeat on every native thread and cannot be resolved inside a DSH conversation.
const ignoredUserSettings = /^Codex is ignoring \d+ unrecognized configuration settings\. Check for typos or deprecated settings\.(?:\r?\n  user \([^)]*\): `[^`]+` is ignored\.)+$/;
const unsupportedTier = /^Configured service tier `[^`]*` is not advertised as supported for model `[^`]*` and will be omitted from requests\.$/;
export function codexUserConfigNotice(text: string) {
  return ignoredUserSettings.test(text) || unsupportedTier.test(text);
}
