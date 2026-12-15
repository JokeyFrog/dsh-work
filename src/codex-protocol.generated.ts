// Codex 0.147.0, 0.169.0, 0.171.0 and 0.175.0 protocol union. See scripts/check-codex-protocol.mjs.
export type ServerRequestMethod =
  | "account/chatgptAuthTokens/refresh"
  | "applyPatchApproval"
  | "attestation/generate"
  | "currentTime/read"
  | "execCommandApproval"
  | "item/commandExecution/requestApproval"
  | "item/fileChange/requestApproval"
  | "item/permissions/requestApproval"
  | "item/tool/call"
  | "item/tool/requestUserInput"
  | "mcpServer/elicitation/request";
export type ServerNotificationMethod =
  | "account/gatewayOAuth/changed"
  | "account/login/completed"
  | "account/rateLimits/updated"
  | "account/updated"
  | "app/list/updated"
  | "autoApprovalReview/strictReviewRequired"
  | "command/exec/outputDelta"
  | "configWarning"
  | "deprecationNotice"
  | "error"
  | "externalAgentConfig/import/completed"
  | "externalAgentConfig/import/progress"
  | "fs/changed"
  | "fuzzyFileSearch/sessionCompleted"
  | "fuzzyFileSearch/sessionUpdated"
  | "guardianWarning"
  | "hook/completed"
  | "hook/started"
  | "item/agentMessage/delta"
  | "item/autoApprovalReview/completed"
  | "item/autoApprovalReview/started"
  | "item/commandExecution/outputDelta"
  | "item/commandExecution/terminalInteraction"
  | "item/completed"
  | "item/fileChange/outputDelta"
  | "item/fileChange/patchUpdated"
  | "item/mcpToolCall/progress"
  | "item/plan/delta"
  | "item/reasoning/summaryPartAdded"
  | "item/reasoning/summaryTextDelta"
  | "item/reasoning/textDelta"
  | "item/started"
  | "mcpServer/event/stream/notification"
  | "mcpServer/oauthLogin/completed"
  | "mcpServer/startupStatus/updated"
  | "model/rerouted"
  | "model/safetyBuffering/updated"
  | "model/verification"
  | "modelProvider/authRecoveryCompleted"
  | "modelProvider/authRecoveryStarted"
  | "process/exited"
  | "process/outputDelta"
  | "project/changed"
  | "rawResponse/completed"
  | "rawResponseItem/completed"
  | "remoteControl/status/changed"
  | "serverRequest/resolved"
  | "skills/changed"
  | "thread/archived"
  | "thread/attachment/updated"
  | "thread/closed"
  | "thread/compacted"
  | "thread/deleted"
  | "thread/environment/connected"
  | "thread/environment/disconnected"
  | "thread/goal/cleared"
  | "thread/goal/updated"
  | "thread/name/updated"
  | "thread/prediction/updated"
  | "thread/project/updated"
  | "thread/queue/changed"
  | "thread/readState/changed"
  | "thread/realtime/closed"
  | "thread/realtime/error"
  | "thread/realtime/item/completed"
  | "thread/realtime/item/started"
  | "thread/realtime/item/transcript/delta"
  | "thread/realtime/itemAdded"
  | "thread/realtime/outputAudio/delta"
  | "thread/realtime/sdp"
  | "thread/realtime/started"
  | "thread/realtime/transcript/delta"
  | "thread/realtime/transcript/done"
  | "thread/reverted"
  | "thread/sample/textDelta"
  | "thread/search/partial"
  | "thread/section/changed"
  | "thread/settings/updated"
  | "thread/started"
  | "thread/status/changed"
  | "thread/tokenUsage/updated"
  | "thread/unarchived"
  | "turn/completed"
  | "turn/diff/updated"
  | "turn/moderationMetadata"
  | "turn/plan/updated"
  | "turn/started"
  | "warning"
  | "windows/worldWritableWarning"
  | "windowsSandbox/setupCompleted";
export type TurnDiffUpdatedNotification = { threadId: string, turnId: string, diff: string, };
export type CurrentTimeReadResponse = { currentTimeAt: number, };
export type ReviewDelivery = "inline";
export type ReviewTarget = { "type": "uncommittedChanges" } | { "type": "baseBranch", branch: string, } | { "type": "commit", sha: string, title: string | null, } | { "type": "custom", instructions: string, };
export type ReviewStartParams = { threadId: string, target: ReviewTarget, delivery?: ReviewDelivery | null, };
export type ThreadCompactStartParams = { threadId: string, };
export type TurnPlanStepStatus = "pending" | "inProgress" | "completed";
export type TurnPlanStep = { step: string, status: TurnPlanStepStatus, };
export type TurnPlanUpdatedNotification = { threadId: string, turnId: string, explanation: string | null, plan: Array<TurnPlanStep>, };
export type ThreadActiveFlag = "waitingOnApproval" | "waitingOnUserInput";
export type ThreadStatus = { "type": "notLoaded" } | { "type": "idle" } | { "type": "systemError" } | { "type": "active", activeFlags: Array<ThreadActiveFlag>, };
export type ThreadGoalStatus = "active" | "paused" | "blocked" | "usageLimited" | "budgetLimited" | "complete";
export type ThreadGoal = { threadId: string, objective: string, status: ThreadGoalStatus, tokenBudget: number | null, tokensUsed: number, timeUsedSeconds: number, createdAt: number, updatedAt: number, };
export type AsyncUserInputQuestion = { title: string, options: Array<string> | null, };

export type SleepItem = { id: string, durationMs: number, };
export type SubAgentActivityKind = "started" | "interacted" | "interrupted" | "completed";
export type DynamicToolCallOutputContentItem = { "type": "inputText", text: string, } | { "type": "inputImage", imageUrl: string, } | { "type": "inputAudio", audioUrl: string, };
export type McpAppUi = { resourceUri: string, preferredModelDisplayMode: string, };
export type GitDiffToRemoteParams = { cwd: string, };
export type GitDiffToRemoteResponse = { sha: string, diff: string, };
