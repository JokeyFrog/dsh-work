import type { MemoryFact, ControllerContextState, NativeEntry } from "./controller-context.js";
import type { ControllerResult, DispatchRule } from "./controller-schema.js";
export type Target =
  | { kind: "local"; workspaceId: string; name: string; path: string }
  | {
      kind: "cloud";
      projectId: string;
      agentId: string;
      modelId?: string;
      name: string;
    };
export type Action = "answer" | "summarize" | "investigate" | "test" | "change";
import type { Harness } from "./harness-options.js";
export type { Harness } from "./harness-options.js";
export type ModelProviderFilter = { provider: string; name?: string; includeByDefault: boolean; exceptions: string[] };
export type ConversationModelMenu = { harness: Harness; providers?: ModelProviderFilter[] };
export type ConversationHarness = {
  harness: Harness;
  source: "project" | "conversation" | "task";
  running: boolean;
  available: Harness[];
  requiresModel?: Harness[];
  hasCodexThread?: boolean;
  modelChoices?: Partial<Record<Harness, CatalogModelChoice[]>>;
  reason?: string;
};
export interface Message {
  id: string;
  chatId: string;
  seq: number;
  senderId: string;
  senderName: string;
  text: string;
  time: number;
  own: boolean;
  hikbotGeneration?: string;
  controllerInput?: {
    channel?: { projectId: string; appId: string; generation?: string };
    receiptId?: string;
    nativeReply?: { sessionId: string; state: "pending" | "completed" };
    answer?: string;
    completedAt?: number;
  };
  imType?: string;
  // On an image reply the attachment is the image identified by quote.
  quote?: QuotedMessage;
  attachment?: Attachment;
  mentions?: string[];
}
export interface QuotedMessage {
  kind: "text" | "image" | "unavailable";
  sourceId?: string;
  messageId?: string;
  seq?: number;
  senderName?: string;
  senderId?: string;
  time?: number;
  text?: string;
}
export interface Attachment {
  key: string;
  source: "im" | "doc";
  kind: "file" | "image";
  name: string;
  size: number;
  fileId: string;
  flag?: string;
  reading?: {
    state: "read" | "download_failed" | "recognition_failed" | "deferred";
    detail: string;
    attemptedAt: number;
  };
}
export interface DownloadRecord {
  key: string;
  owner: string;
  attachment: Attachment;
  path: string;
  state: "downloading" | "downloaded" | "missing" | "failed";
  downloadedAt?: number;
  error?: string;
}
export interface Chat {
  id: string;
  name: string;
  kind: "direct" | "group" | "file-helper" | "service";
  lastTime: number;
  latestSeq: number;
  preview: string;
  unread: number;
}
export function canSendChatMessage(chat: Chat) {
  return chat.kind === "direct" || chat.kind === "group" || chat.kind === "file-helper";
}
export interface Binding {
  chatId: string;
  target: Target;
  since: number;
  projectId?: string;
}
export interface Assistant {
  name: string;
  followProjectName?: boolean;
  provider: string;
  model: string;
  reasoningEffort?: string;
  workspaceId?: string;
  path: string;
}
export interface BotChannel {
  id: string;
  appId: string;
  name: string;
  avatarId?: number;
  avatarUrl?: string;
  avatarAvailable?: boolean;
  environment: "production" | "test";
  source: "moa" | "cloud";
  purpose: "agent" | "personal_notification";
  bound: boolean;
  dialogueId?: string;
  localTarget?: { project_name: string; online: boolean; last_seen: string | null };
}
export interface ProjectBot {
  conversation?: { sessionId: string; title: string; selectionId: string };
  introductionQueued?: boolean;
  channelId: string;
  appId: string;
  mode: "local" | "cloud";
  state: "connecting" | "online" | "offline" | "failed" | "unknown";
  dialogueId?: string;
  error?: string;
  nameSynced?: boolean;
  generation?: string;
}
export type ControllerWork = "messages" | "review" | "replies";
export type ControllerModels = Partial<Record<ControllerWork, Pick<Assistant, "provider" | "model" | "reasoningEffort">>>;
export interface ControllerConfiguration {
  provider: string;
  model: string;
  reasoningEffort?: string;
  workModels?: ControllerModels;
  enabled: boolean;
  autoReplyEnabled?: boolean;
  autoProgress?: "off" | "investigate" | "execute";
  intervalSeconds: number;
  maxWorkers: number;
  messageConcurrency?: number;
  reviewConcurrency?: number;
  replyConcurrency?: number;
  preferences: string;
  rules: DispatchRule[];
}
export interface ControllerState {
  cloudCheckpoint?: {revision:number; hash:string};
  autoReplyEnabled?: boolean;
  workModels?: ControllerModels;
  replyReview?: { manualSources?: string[]; checked: Record<string, { version: string; retryAt?: number; error?: string; checkedAt?:number;
    outcome?:"prepared"|"no_reply"|"insufficient_evidence"|"failed"|"superseded";reason?:string;confidence?:number;sourceIds?:string[];reviewedFocusIds?:string[] }> };
  savedSshInputs?: string[];
  maskedLegacySshInputs?: string[];
  pendingConfiguration?: ControllerConfiguration;
  autoProgress?: "off" | "investigate" | "execute";
  enabled: boolean;
  since: number;
  historyImportedAt?: number;
  greeted?: boolean;
  intervalSeconds: number;
  maxWorkers: number;
  messageConcurrency?: number;
  reviewConcurrency?: number;
  replyConcurrency?: number;
  lastRun?: number;
  lastStartedAt?: number;
  lastFinishedAt?: number;
  error?: string;
  noticeError?: string;
  phase: "idle" | "running" | "error";
  rules: DispatchRule[];
  preferences: string;
  memories: MemoryFact[];
  context?: ControllerContextState;
}
export interface ProjectRepository {
  host: string;
  path: string;
  directory: string;
  providerId?: string;
}

export interface WorkProject {
  repository?: ProjectRepository;
  repositoryChanged?: true;
  memorySourceKey?: string;
  memoryRestorePending?: true;
  harness?: Harness;
  sshLogin?: import("./controller-credentials.js").ProjectLogin;
  activity?: import("./project-activity.js").ProjectActivity;
  profile?: { summary: string; sources: string[]; fingerprint: string; updatedAt: number; available: boolean; understanding?: { summary: string; responsibilities: string[]; keywords: string[] }; attemptedAt?: number; error?: string };
  controller?: ControllerState;
  id: string;
  name: string;
  target: Target;
  assistant: Assistant;
  policies: Policy[];
  createdAt: number;
  bot?: ProjectBot;
  chatSessionId?: string;
  controllerSync?: { generation: string; sessionId: string; afterSeq: number; sessions?: Record<string, number> };
  cloudDialogueId?: string;
  botMessages: {
    id: string;
    inputId?: string;
    state: "received" | "processed" | "unknown";
    receivedAt: number;
    mergeTodoId?: string;
    answer?: string;
    replyQueued?: boolean;
    conversation?: { sessionId: string; selectionId: string; requestId: string; textHash: string };
  }[];
  memory: string;
}
export interface Policy {
  id: string;
  name: string;
  chatIds: string[];
  senderIds: string[];
  actions: Action[];
  keyword: string;
  autoExecute: boolean;
  autoReply: boolean;
  expiresAt: number;
  enabled: boolean;
}
export interface MessageQuote {
  messageId: string;
  quote: string;
}
export interface DeploymentNotice extends MessageQuote {
  replyId?: string;
  manualReceipt?: MessageQuote;
  withdrawn?: MessageQuote;
}

export interface Todo {
  gameLibraryOrigin?: import("./game-library-types.js").GameLibraryOrigin;
  coordinationReceipt?: {messageId:string;confirmationId:string;reason:string};
  coordinationUpdates?: {chatId:string;messageIds:string[];summary:string}[];
  consolidatedInto?: string;
  coordinationMerges?: {requestId:string;digest:string;at:number;relatedTodoIds:string[];messageIds:string[];previousQuestions:string[]}[];
  resolutionCheck?: {text:string; correctsAt:number; projectId:string; evidenceId:string; file:string; query:string};
  deploymentNotice?: DeploymentNotice;
  deploymentNoticeHistory?: DeploymentNotice[];
  questionResolutions?: {text:string; reason:string; sourceIds:string[]; at:number; previous?:{reason:string;sourceIds:string[];at:number}[]}[];
  answers?: { id: string; text: string; at: number; questions: string[] }[];
  closure?: { at: number; reason: string; messageIds: string[]; actor: "controller" | "user"; resolutionMessageId?: string; confirmationMessageId?: string;
    projectMerge?: NonNullable<ControllerResult["todoTransitions"]>[number]["projectMerge"] };
  transitions?: { kind: "close" | "reopen"; at: number; reason: string; messageIds: string[]; actor: "controller" | "user" }[];
  questionItems?: {id:string; text:string; sourceText?:string}[];
  assessmentReviewedRunId?: string;
  implementation?: { assessmentRunId: string; assessmentCriteria: string[]; approvalId: string };
  mergeApprovals?: import("./merge-state.js").MergeApproval[];
  mergeVerification?: import("./merge-state.js").MergeVerification;
  requestTracking?: import("./pull-request-tracking.js").TrackedRequest;
  pullRequest?: {url:string; branch:string; commit:string; targetBranch:string};
  projectFindings?: { projectId: string; evidence: import("./project-activity.js").ProjectEvidence[] };
  review?: { replyRejection?: string; ownerAttention?: ControllerResult["ownerAttention"] | Pick<NonNullable<ControllerResult["ownerAttention"]>, "summary" | "counterpart" | "reason" | "action">; projectActivityVersion?: string; evidenceReadVersion?:string; summary: string; nextStep: string; needsAttention: boolean; checkedAt: number; nextCheckAt: number; eventId: string };
  contextComplexity?: import("./context-budget.js").ContextComplexity;
  feedbackOnly?: boolean; // Owner requested passive tracking of incoming evidence on this item.
  autoAdvance?: boolean; // undefined: follow original request; true: delegated; false: paused
  followupAction?: Action;
  confirmedProject?: { id: string; action: Action; confirmedAt?: number };
  sourceQuestions?: string[];
  sourceClarification?: {context: string; purpose: string};
  requestMessageIds?: string[];
  requestAction?: Action;
  projectMatches?: import("zod").infer<typeof import("./controller-schema.js").projectMatchSchema>[];
  questions?: string[];
  gamePath?: string;
  acceptance?: string[];
  routingCheckedAt?: number;
  catalogReview?: { key: string; at: number; matches: NonNullable<Todo["projectMatches"]> };
  catalogRetry?: { key: string; after: number; attempts: number };
  progression?: { phase: "investigating" | "waiting" | "ready" | "executing" | "verified" | "review"; errorKind?: "report" | "execution" | "uncertain" | "delivery"; evidencePending?: boolean; waitKey?:string; inputKey: string; summary?: string; evidence?: string[]; nextStep?: string; autoProjectId?: string };
  recommendedProjectId?: string;
  controllerId?: string;
  topic?: string;
  steps?: string[];
  suggestion?: string;
  needsClarification?: boolean;
  dispatchRuleId?: string;
  id: string;
  title: string;
  detail: string;
  action: Action;
  messageIds: string[];
  chatId: string;
  senderId: string;
  senderName: string;
  target: Target;
  state: "pending" | "running" | "tracking" | "done" | "failed" | "dismissed" | "closed";
  createdAt: number;
  runId?: string;
  policyId?: string;
  projectId?: string;
}
export interface Run {
  modelWaiting?: boolean; // Live workbench projection.
  harness?: Harness;
  resumedFromRunId?: string;
  delivery?: import("./code-delivery.js").Delivery;
  reportRepair?: {state:"attempted"|"done"|"failed"; result?:string; error?:string};
  progression?: { phase: "investigate" | "execute"; contentKey?: string; inputKey: string; score: number; reason: string };
  dispatch?: { controllerId: string; rule: DispatchRule };
  id: string;
  todoIds: string[];
  target: Target;
  sessionId?: string;
  state: "queued" | "running" | "done" | "failed" | "unknown";
  createdAt: number;
  result?: string;
  error?: string;
  requestId: string;
  projectId?: string;
}
export interface Reply {
  recommendation?: {purpose?:"clarification"; styleKey?:string; todoId?:string; confidence?:number; evidence?: import("./reply-feedback.js").ReplyEvidenceBinding[]; owner:string; controllerId:string; sourceIds:string[]; snapshot:string; text:string; verifiedAt:number; reason:string};

  unanswered?: { kind?: "followup"; focusTodoId?:string; verifiedAt?: number; contextVersion?: string; sourceIds: string[]; sourceVersion: string; snapshot: string; latestMessageId?: string; outgoingCount: number; replyCount: number };
  generatedText?: string;
  userEdited?: boolean;
  automatic?: {purpose?:"clarification"; styleKey?:string; todoId?:string; evidence?: import("./reply-feedback.js").ReplyEvidenceBinding[]; owner:string; controllerId:string; sourceIds:string[]; snapshot:string; text:string; confidence:number; verifiedAt:number};
  clarification?: { todoId: string; owner: string; contentKey: string; questions: string[]; questionIds?:string[];
    review?: {key:string; approved:boolean; reason:string; retryAfter?:number} };
  id: string;
  runId: string;
  chatId: string;
  at: string[];
  text: string;
  state: "draft" | "sending" | "sent" | "unknown";
  sentAt?: number;
}
export interface Event {
  id: string;
  time: number;
  stage: "sync" | "triage" | "confirm" | "execute" | "reply";
  title: string;
  detail?: string;
  projectId?: string;
}
export interface InboxItem {
  chatId: string;
  messageId: string;
  seq: number;
  time: number;
  senderName: string;
  preview: string;
  kind: "mention" | "direct";
}
export interface MessageReceipt {
  id: string;
  chatId: string;
  fingerprint: string;
  state: "sending" | "sent" | "unknown";
  createdAt: number;
}
export interface HikBotInput { generation: string; receivedAt: number; messageId?: string }
export interface ChannelNotice {
  attempts?: number;
  nextAttemptAt?: number;
  error?: string;
  queuedAt?: number;
  mergeReview?: import("./merge-state.js").MergeTarget & { todoId: string };
  native?: boolean;
  sessionId?: string;
  id: string;
  projectId: string;
  appId?: string;
  generation?: string;
  text: string;
  state: "pending" | "queued" | "unknown" | "cancelled";
  createdAt: number;
}
export interface State {
  gameLibraries?: import("./game-library-types.js").GameLibrarySnapshot[];
  gameCenter?: import("./game-center-types.js").GameCenterState;
  channelNotices?: ChannelNotice[];
  outgoingMessages?: MessageReceipt[];
  inbox: InboxItem[];
  inboxScanVersion?: number;
  groupMentionIntakeVersion?: number;
  inboxScans: Record<
    string,
    {
      observedTime: number;
      beforeSeq: number;
      complete: boolean;
      scannedAt: number;
    }
  >;
  inboxPending?: number;
  inboxError?: string;
  version: 2;
  owner?: string;
  platformOwner?: string;
  account?: {
    username: string;
    network: string;
    status?: "verified" | "expired";
  };
  projects: WorkProject[];
  bots: BotChannel[];
  botsUpdatedAt?: number;
  documentRoot?: { token: string; name: string };
  botCreateUnknown?: boolean;
  bindings: Binding[];
  chats: Chat[];
  blockedChatIds?: string[];
  chatResumedAt?: Record<string, number>;
  messages: Message[];
  cursors: Record<string, number>;
  triaged: string[];
  todos: Todo[];
  seenTodoIds?: string[];
  runs: Run[];
  replies: Reply[];
  events: Event[];
  paused: boolean;
  authRecovery?: { nextAttemptAt: number };
  cloudUrl: string;
  lastSync?: number;
  lastSyncAdded?: number;
  lastError?: string;
  triageActive?: boolean;
  syncStatus: "idle" | "syncing" | "error";
  coverage?: string;
}
export type CatalogModelChoice = Pick<Model, "provider" | "providerName" | "id" | "name">;
export interface Model {
  deploymentDefault?: { reasoningEffort?: string };
  providerName?: string;
  harnesses?: Harness[];
  reasoning?: { efforts: { id: string; name: string }[]; defaultEffort?: string };
  provider: string;
  id: string;
  name: string;
}
export interface Draft {
  title: string;
  detail: string;
  action: Action;
  messageIds: string[];
}
export interface WorkerImage {
  bytes: Uint8Array;
  mime: string;
  name: string;
  sourceId: string;
}
export interface Host {
  checkWorkerModel?(assistant: Assistant, harness: Harness, signal: AbortSignal): Promise<string | undefined>;
  analyzeGameSources?(assistant: Assistant, input: string, signal: AbortSignal): Promise<unknown>;
  studioImageConfig?(): Promise<import("./studio-image-config.js").StudioImageConfig>;
  stopControllerTurns?(): Promise<void>;
  available: boolean;
  projects(): Promise<{ id: string; name: string; path: string }[]>;
  projectConversations?(target: Extract<Target, { kind: "local" }>, signal: AbortSignal): Promise<{ id: string; title: string; running: boolean }[]>;
  promptProjectConversation?(target: Extract<Target, { kind: "local" }>, sessionId: string, text: string, requestId: string, signal: AbortSignal): Promise<string>;
  models(): Promise<Model[]>;
  studioCodexAvailable?(assistant: Assistant): Promise<boolean>;
  generateStudioAsset?(assistant: Assistant, input: import("./codex-studio-generation.js").StudioCodexInput): Promise<{ image: Uint8Array; tokens: number | null; seconds: number; model: string }>;
  openWorkspace(path: string, name: string): Promise<string>;
  renameWorkspace?(id: string, name: string): Promise<void>;
  triage(
    assistant: Assistant,
    messages: Message[],
    signal: AbortSignal,
    history?: Message[],
  ): Promise<Draft[]>;
  start(
    target: Target,
    assistant: Assistant,
    prompt: string,
    requestId: string,
    onCreated: (id: string) => Promise<void>,
    textOnly?: boolean,
    readOnly?: boolean,
    contextComplexity?: import("./context-budget.js").ContextComplexity,
    images?: WorkerImage[],
    delivery?: {branch:string; path:string; evidenceFiles?:string[]},
    reportFormat?: "amr-result",
    harness?: Harness,
  ): Promise<string>;
  dispose?(): void;
  bindProjectHarness?(resolve:(workspaceId:string)=>{harness:Harness;assistant:Assistant}|undefined):void;
  codexFilePaths?(sessionId: string, files: { attachmentId: string; name: string; bytes: number }[]): Promise<string[]>;
  conversationModelMenu?(sessionId: string): Promise<ConversationModelMenu | undefined>;
  conversationHarness?(sessionId: string, forHarness?: Harness | "current" | "selection"): Promise<ConversationHarness | undefined>;
  selectConversationHarness?(sessionId: string, harness: Harness, model?: Pick<Assistant, "provider" | "model">): Promise<ConversationHarness>;
  observe(
    sessionId: string,
  ): Promise<{ state: Run["state"]; result?: string; error?: string }>;
  chat?(
    assistant: Assistant,
    text: string,
    context: string,
    signal: AbortSignal,
  ): Promise<string>;
  ensureControllerSession?(assistant: Assistant, sessionId: string | undefined, onSession: (id: string) => Promise<void>): Promise<string>;
  controllerNotice?(assistant: Assistant, sessionId: string, text: string, signal: AbortSignal): Promise<void>;
  controllerChat?(assistant: Assistant, sessionId: string, text: string, signal: AbortSignal, generation?: string, hikbot?: HikBotInput): Promise<void>;
  controllerRecords?(sessionId: string, afterSeq: number): Promise<{ afterSeq: number; records: { seq: number; role: "assistant" | "record"; text: string }[] }>;
  controllerRecord?(sessionId: string, text: string, key: string, signal?: AbortSignal): Promise<void>;
  onControllerRecord?(listener: (sessionId: string) => void): void;
  onControllerMessage?(listener: (sessionId: string, text: string, sourceId?: string) => void): void;
  controllerBudget?(assistant: Assistant, signal?: AbortSignal): Promise<number>;
  readonly modelCancellationPending?: boolean;
  countTokens?(value: unknown): number;
  controllerHistory?(sessionId: string): Promise<NativeEntry[]>;
  controllerHistoryVersions?(sessionIds: string[]): Promise<Map<string,string>>;
  redactControllerHistory?(entries: NativeEntry[]): NativeEntry[];
  archiveControllerSession?(sessionId:string): Promise<boolean>;
  controllerTranscript?(sessionId: string): Promise<import("./controller-transcript.js").TranscriptEntry[]>;
  needsLoginRotation?(sessionId: string): boolean;
  clearLoginRedactions?(): void;
  protectLegacyLogin?(text: string): void;
  onControllerInput?(prepare: (sessionId: string, text: string, sourceId: string) => Promise<string>): void;
  bindControllerContext?(sessionId: string, context: (query: string, available?: { limit: number; remaining?: number; hikbot?: HikBotInput }) => Promise<{ text: string; limit: number }>): void;
  createControllerSession?(assistant: Assistant, sessionId: string): Promise<string>;
  summarizeController?(assistant: Assistant, entries: NativeEntry[], signal: AbortSignal): Promise<string>;
  withControllerMaintenance?<T>(sessionId: string, signal: AbortSignal, action: (signal: AbortSignal) => Promise<T>): Promise<T>;
  assessProjectCatalog?(assistant: Assistant, input: import("./controller-project-catalog.js").CatalogInput, signal: AbortSignal): Promise<import("zod").infer<typeof import("./controller-schema.js").catalogReviewSchema>>;
  describeProject?(assistant: Assistant, description: string, signal: AbortSignal): Promise<{ summary: string; responsibilities: string[]; keywords: string[] }>;
  control?(
    assistant: Assistant,
    prompt: string,
    signal: AbortSignal,
    instructions?: string,
    onOutput?: (text: string) => void,
    formatCorrection?: "host" | "caller",
  ): Promise<ControllerResult>;
  reviewOwnerAttention?(assistant: Assistant, input: string, signal: AbortSignal): Promise<import("zod").infer<typeof import("./controller-schema.js").ownerAttentionReviewSchema>>;
  reviewTodoIdentity?(assistant: Assistant, input: string, signal: AbortSignal): Promise<import("zod").infer<typeof import("./controller-schema.js").todoIdentityReviewSchema>>;
  reviewClosure?(assistant: Assistant, input: string, signal: AbortSignal, onOutput?: (text: string) => void): Promise<import("zod").infer<typeof import("./controller-schema.js").closureReviewSchema>>;
  replyImageSupport?(assistant: Assistant, signal: AbortSignal): Promise<boolean>;
  verifyReply?(assistant: Assistant, prompt:string, images:WorkerImage[], signal:AbortSignal): Promise<import("zod").infer<typeof import("./controller-schema.js").replyVerificationSchema>>;
  extractReport?(assistant: Assistant, report: string, acceptance: string[], signal: AbortSignal, previousError?: string, phase?: "investigate" | "execute"): Promise<string>;
  repairReport?(assistant:Assistant, report:string, error:string, signal:AbortSignal):Promise<string>;
  readImage?(
    assistant: Assistant,
    image: { bytes: Uint8Array; mime: string; name: string },
    context: string,
    signal: AbortSignal,
  ): Promise<{ state: "read" | "recognition_failed"; detail: string }>;
  refreshProjectSessions?(workspaceId?: string): Promise<void>;
  memoryInstallConversation?(assistant: Assistant, project: { id: string; name: string; workspaceId: string; path: string }, sessionId: string,
    text: string, requestId: string, signal: AbortSignal): Promise<void>;
}
