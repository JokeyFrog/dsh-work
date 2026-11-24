export type GameLifecycleStage = "design" | "developing" | "review" | "released" | "iterating";

export type GameStageMode = "auto" | "manual";

export type GameTemplateKind = "collector" | "voxel" | "native" | "custom";

export type GameTimelineKind =
  | "created"
  | "build"
  | "playtest"
  | "asset"
  | "wx-export"
  | "wx-upload"
  | "wx-sync"
  | "audit"
  | "release"
  | "iterate"
  | "note";

export type GameTimelineSource = "studio" | "wechat-api" | "wechat-cli" | "custom-endpoint" | "agent" | "user";

export type GameTimelineEvent = GameCenterTimelineEvent;
export interface GameCenterTimelineEvent {
  id: string;
  at: number;
  stage: GameLifecycleStage;
  kind: GameTimelineKind;
  title: string;
  detail?: string;
  source: GameTimelineSource;
}

export interface GameCenterLocalFacts {
  exists: boolean;
  built: boolean;
  buildId?: string;
  buildBytes?: number;
  builtAt?: string;
  versionsCount: number;
  latestVersionNote?: string;
  wxExported: boolean;
  wxPackageBytes?: number;
  preflightVerdict?: "pass" | "warn" | "fail";
  preflightSummary?: string;
  playtestPassed?: boolean;
  playtestAt?: string;
  playtestFpsAvg?: number;
  slotsTotal: number;
  slotsCustomized: number;
  shareUrl?: string;
  shareExpiresAt?: string;
  githubPagesUrl?: string;
  githubRepo?: string;
  githubPublishedAt?: string;
  todosPending: number;
  todosRunning: number;
  todosDone: number;
  sourcesCount: number;
  lastScannedAt?: number;
}

export type WechatAuditStatus = "none" | "pending" | "approved" | "rejected" | "withdrawn" | "delayed";

export type WechatSyncStatus = "idle" | "ok" | "partial" | "error" | "unconfigured";

export type WechatCapabilityStatus = "ok" | "unauthorized" | "error" | "untested";

export interface GameCenterWechatState {
  appid?: string;
  customStatusUrl?: string;
  syncEnabled: boolean;
  syncIntervalMinutes: number;
  lastSyncAt?: number;
  lastSyncStatus: WechatSyncStatus;
  lastSyncSource?: "wechat-api" | "wechat-cli" | "custom-endpoint" | "local-config";
  lastSyncError?: string;
  devUpload?: {
    version: string;
    desc?: string;
    uploadedAt: number;
    status: "uploaded" | "confirmation_required" | "failed";
    source: "wechat-cli" | "wechat-api" | "manual";
  };
  experience?: {
    version?: string;
    desc?: string;
    updatedAt?: number;
    source: "wechat-api" | "wechat-cli" | "custom-endpoint" | "manual";
  };
  audit?: {
    auditId?: string;
    version?: string;
    status: WechatAuditStatus;
    reason?: string;
    submittedAt?: number;
    checkedAt?: number;
    source: "wechat-api" | "custom-endpoint" | "manual";
  };
  release?: {
    version?: string;
    desc?: string;
    releasedAt?: number;
    status: "unreleased" | "live" | "gray";
    source: "wechat-api" | "custom-endpoint" | "manual";
  };
  analytics?: {
    refDate?: string;
    visitTotal?: number;
    visitUv?: number;
    visitUvNew?: number;
    stayTimeUv?: number;
    shareUv?: number;
    fetchedAt?: number;
    source: "wechat-api" | "custom-endpoint";
  };
  apiCapabilities?: {
    tokenOk?: boolean;
    versionInfoStatus?: WechatCapabilityStatus;
    auditStatus?: WechatCapabilityStatus;
    analyticsStatus?: WechatCapabilityStatus;
    wechatCliAvailable?: boolean;
    note?: string;
  };
}

export interface GameCenterEntry {
  id: string;
  projectId?: string;
  projectName?: string;
  gamePath: string;
  absolutePath?: string;
  title: string;
  template: GameTemplateKind;
  dimension: "2d" | "3d";
  orientation: "portrait" | "landscape";
  stage: GameLifecycleStage;
  stageMode: GameStageMode;
  designBrief?: string;
  currentVersion?: string;
  local: GameCenterLocalFacts;
  wechat: GameCenterWechatState;
  stageNotes?: Partial<Record<GameLifecycleStage, string>>;
  timeline: GameCenterTimelineEvent[];
  createdAt: number;
  updatedAt: number;
}

export interface GameCenterSyncConfig {
  enabled: boolean;
  intervalMinutes: number;
  lastRunAt?: number;
  lastError?: string;
}

export interface GameCenterState {
  games: GameCenterEntry[];
  sync: GameCenterSyncConfig;
}

export interface GameStageChecklistItem {
  label: string;
  done: boolean;
  detail?: string;
}

export interface GameStageSummary {
  stage: GameLifecycleStage;
  label: string;
  status: "pending" | "active" | "done" | "blocked";
  summary: string;
  checklist: GameStageChecklistItem[];
}

export interface GameCenterViewEntry extends GameCenterEntry {
  coverPreview?: string;
  hasSecret: boolean;
  hasAuthorizerToken: boolean;
  hasCustomToken: boolean;
  stages: GameStageSummary[];
}
