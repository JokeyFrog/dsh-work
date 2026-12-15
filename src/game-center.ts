import { playtestCurrent, qaCurrent, releaseLabels, uploadLabels } from "./game-release.js";
import { randomUUID } from "node:crypto";
import { lstat, mkdir, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { preflightWechat } from "./game-preflight.js";
import { loadStudioEngine } from "./studio-engine-loader.js";
import { PeriodicTask } from "./periodic-task.js";
import type { Workbench } from "./workbench.js";
import type {
  GameCenterComplianceState,
  GameCenterEntry,
  GameCenterLocalFacts,
  GameCenterQaState,
  GameCenterState,
  GameCenterSyncConfig,
  GameCenterViewEntry,
  GameLifecycleStage,
  GameStageMode,
  GameStageSummary,
  GameTemplateKind,
  GameTimelineEvent,
  GameTimelineKind,
  GameTimelineSource,
  WechatAuditStatus,
} from "./game-center-types.js";
import {
  deleteWechatCredentials,
  isOfficialWechatAppId,
  readLocalWechatProjectConfig,
  readWechatCredentials,
  syncWechatGameStatus,
  validateCustomStatusUrl,
  writeWechatCredentials,
} from "./wechat-minigame-sync.js";

const STAGE_ORDER: GameLifecycleStage[] = [
  "ideation",
  "design",
  "developing",
  "testing",
  "review",
  "released",
  "iterating",
  "archived",
];

const STAGE_LABELS: Record<GameLifecycleStage, string> = {
  ideation: "立项调研",
  design: "原型设计",
  developing: "开发制作",
  testing: "测试验收",
  review: "合规提审",
  released: "发布上线",
  iterating: "运营迭代",
  archived: "下架归档",
};

const MAX_TIMELINE = 50;

function normalizeRel(root: string, target: string): string {
  return relative(root, target).replace(/\\/g, "/") || ".";
}

function isContained(root: string, target: string): boolean {
  const rel = relative(root, target);
  return !isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + sep);
}

async function statOptional(filePath: string) {
  try {
    return await lstat(filePath);
  } catch {
    return null;
  }
}

async function readJsonOptional(filePath: string): Promise<any | undefined> {
  try {
    const info = await lstat(filePath);
    if (!info.isFile() || info.size > 4 * 1024 * 1024) return undefined;
    const raw = (await readFile(filePath, "utf8")).replace(/^\uFEFF/, "");
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : undefined;
  } catch {
    return undefined;
  }
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  if (!items.length) return [];
  const results = new Array<R>(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await fn(items[idx]!);
    }
  });
  await Promise.all(workers);
  return results;
}

function localFactsEqual(a: GameCenterLocalFacts, b: GameCenterLocalFacts): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof GameCenterLocalFacts>;
  for (const k of keys) {
    if (k === "lastScannedAt") continue;
    if (a[k] !== b[k]) return false;
  }
  return true;
}

async function resolveCoverDataUrl(
  gameDir: string,
  coverCache: Map<string, { filePath: string; mtimeMs: number; size: number; dataUrl?: string }>,
  coverPath?: string,
): Promise<string | undefined> {
  const candidates = [
    coverPath,
    join(gameDir, ".studio", "cover.jpg"),
    join(gameDir, "assets", "hero.png"),
  ].filter((p): p is string => Boolean(p));
  for (const filePath of candidates) {
    try {
      const info = await lstat(filePath);
      if (!info.isFile() || info.size > 2 * 1024 * 1024) continue;
      const lower = filePath.toLowerCase();
      const mime = lower.endsWith(".jpg") || lower.endsWith(".jpeg") ? "image/jpeg"
        : lower.endsWith(".png") ? "image/png"
        : lower.endsWith(".webp") ? "image/webp"
        : undefined;
      if (!mime) continue;
      const cached = coverCache.get(gameDir);
      if (cached && cached.filePath === filePath && cached.mtimeMs === info.mtimeMs && cached.size === info.size) {
        return cached.dataUrl;
      }
      const bytes = await readFile(filePath);
      const dataUrl = `data:${mime};base64,${bytes.toString("base64")}`;
      coverCache.set(gameDir, { filePath, mtimeMs: info.mtimeMs, size: info.size, dataUrl });
      return dataUrl;
    } catch {
      // Try next candidate.
    }
  }
  coverCache.delete(gameDir);
  return undefined;
}

function mergePlaytestFacts(existing: GameCenterLocalFacts, inspected: GameCenterLocalFacts): GameCenterLocalFacts {
  const existingAt = existing.playtestAt ? Date.parse(existing.playtestAt) : 0;
  const inspectedAt = inspected.playtestAt ? Date.parse(inspected.playtestAt) : 0;
  const useInspected =
    inspected.playtestPassed !== undefined &&
    (existing.playtestPassed === undefined || (Number.isFinite(inspectedAt) && (!Number.isFinite(existingAt) || inspectedAt >= existingAt)));
  return {
    ...inspected,
    playtestPassed: useInspected ? inspected.playtestPassed : existing.playtestPassed,
    playtestAt: useInspected ? inspected.playtestAt : existing.playtestAt,
    playtestFpsAvg: useInspected ? (inspected.playtestFpsAvg ?? existing.playtestFpsAvg) : existing.playtestFpsAvg,
  };
}

async function readLatestPlaytest(gameDir: string): Promise<{
  playtestPassed?: boolean;
  playtestAt?: string;
  playtestFpsAvg?: number;
  qualityScore?: number;
  qualityGrade?: "S" | "A" | "B" | "C";
  qualityReady?: boolean;
}> {
  try {
    const root = join(gameDir, ".studio", "playtest");
    const runs = (await readdir(root, { withFileTypes: true }))
      .filter(e => e.isDirectory() && e.name.startsWith("run-"))
      .map(e => e.name)
      .sort()
      .reverse();
    for (const run of runs) {
      const reportFile = join(root, run, "report.json");
      try {
        const info = await lstat(reportFile);
        if (!info.isFile() || info.size > 2 * 1024 * 1024) continue;
        const report = JSON.parse(await readFile(reportFile, "utf8"));
        const passed = typeof report?.passed === "boolean"
          ? report.passed
          : (!report?.errors?.length && !report?.requests?.length && Boolean(report?.phases?.some((p: any) => p?.phase === "playing")));
        const q = report?.quality;
        const grade = q?.grade === "S" || q?.grade === "A" || q?.grade === "B" || q?.grade === "C" ? q.grade : undefined;
        return {
          playtestPassed: passed,
          playtestAt: new Date(info.mtimeMs).toISOString(),
          playtestFpsAvg: typeof report?.fps?.avg === "number" ? report.fps.avg : undefined,
          qualityScore: typeof q?.score === "number" ? q.score : undefined,
          qualityGrade: grade,
          qualityReady: typeof q?.readyForShelf === "boolean" ? q.readyForShelf : undefined,
        };
      } catch { /* try older run */ }
    }
  } catch { /* no playtest directory */ }
  return {};
}

function formatDesignBriefSummary(design: any): string | undefined {
  if (!design || typeof design !== "object") return undefined;
  const parts = [
    typeof design.coreLoop === "string" && design.coreLoop.trim() ? `核心循环：${design.coreLoop.trim()}` : "",
    typeof design.touchControls === "string" && design.touchControls.trim() ? `触控手势：${design.touchControls.trim()}` : "",
    typeof design.artStyle === "string" && design.artStyle.trim() ? `美术质感：${design.artStyle.trim()}` : "",
    typeof design.juiceAndAudio === "string" && design.juiceAndAudio.trim() ? `反馈声效：${design.juiceAndAudio.trim()}` : "",
  ].filter(Boolean);
  return parts.length ? parts.join(" ｜ ").slice(0, 1000) : undefined;
}

function emptyLocalFacts(): GameCenterLocalFacts {
  return {
    exists: false,
    built: false,
    versionsCount: 0,
    wxExported: false,
    slotsTotal: 0,
    slotsCustomized: 0,
    todosPending: 0,
    todosRunning: 0,
    todosDone: 0,
    sourcesCount: 0,
  };
}

export function inferLifecycleStage(entry: GameCenterEntry): GameLifecycleStage {
  if (entry.stageMode === "manual") return entry.stage;
  if (entry.archived || entry.wechat.release?.status === "offline") return "archived";

  const release = entry.wechat.release;
  const audit = entry.wechat.audit;
  const devUpload = entry.wechat.devUpload;
  const exp = entry.wechat.experience;

  if (release && (release.status === "live" || release.status === "gray")) {
    const releasedAt = release.releasedAt ?? 0;
    const builtAtMs = entry.local.builtAt ? Date.parse(entry.local.builtAt) : 0;
    const hasNewerVersion = Boolean(
      (devUpload?.version && release.version && devUpload.version !== release.version && devUpload.uploadedAt > releasedAt) ||
      (exp?.version && release.version && exp.version !== release.version && (exp.updatedAt ?? 0) > releasedAt) ||
      (audit && audit.status !== "none" && audit.version && release.version && audit.version !== release.version) ||
      (Number.isFinite(builtAtMs) && releasedAt > 0 && builtAtMs > releasedAt + 5_000 && entry.local.versionsCount > 1),
    );
    return hasNewerVersion ? "iterating" : "released";
  }

  if (audit && audit.status !== "none") {
    return "review";
  }

  if (
    entry.local.wxExported ||
    entry.local.playtestPassed !== undefined ||
    Boolean(devUpload) ||
    Boolean(exp?.version) ||
    Boolean(entry.qa?.iosTested || entry.qa?.androidTested)
  ) {
    return "testing";
  }

  if (
    entry.local.built &&
    (entry.local.versionsCount > 1 || entry.local.slotsCustomized > 0 || entry.local.todosRunning > 0)
  ) {
    return "developing";
  }

  if (entry.local.githubPagesUrl && !entry.local.wxExported) {
    return "released";
  }

  if (entry.local.built || entry.local.slotsTotal > 0 || Boolean(entry.designBrief?.trim())) {
    return "design";
  }

  return "ideation";
}

export function buildStageSummaries(entry: GameCenterEntry): GameStageSummary[] {
  const currentIdx = STAGE_ORDER.indexOf(entry.stage);
  const auditStatus = entry.wechat.audit?.status ?? "none";
  const releaseStatus = entry.wechat.release?.status ?? "unreleased";
  const qa = entry.qa ?? {};
  const comp = entry.compliance ?? {};

  const statusFor = (stage: GameLifecycleStage): GameStageSummary["status"] => {
    if (stage === "archived") {
      return entry.stage === "archived" ? "active" : "pending";
    }
    if (entry.stage === "archived") {
      return "done";
    }
    const idx = STAGE_ORDER.indexOf(stage);
    if (stage === "review" && auditStatus === "rejected" && entry.stage === "review") return "blocked";
    if (stage === "testing" && entry.local.playtestPassed === false && entry.stage === "testing") return "blocked";
    if (idx < currentIdx) return "done";
    if (idx === currentIdx) return "active";
    return "pending";
  };

  const monetizationLabel = comp.monetization === "ads" ? "激励视频广告" : comp.monetization === "iap" ? "内购（需版号）" : "纯免费/无内购";

  const ideationChecklist = [
    { label: "灵感与竞品来源收录", done: entry.local.sourcesCount > 0, detail: entry.local.sourcesCount > 0 ? `已收录 ${entry.local.sourcesCount} 条来源` : "可在「灵感素材」补充参考" },
    { label: "商业化与变现模式", done: Boolean(comp.monetization), detail: comp.monetization ? monetizationLabel : "待确定（免费 / 广告 / 内购）" },
    { label: "需求拆解与待办", done: entry.local.todosDone + entry.local.todosPending + entry.local.todosRunning > 0, detail: `待办 ${entry.local.todosPending + entry.local.todosRunning} · 已完成 ${entry.local.todosDone}` },
  ];

  const designChecklist = [
    {
      label: "立项确认与核心玩法",
      done: Boolean(entry.local.designConfirmed || entry.designBrief?.trim()),
      detail: entry.local.designConfirmed
        ? `已确认 · ${entry.designBrief?.trim() || "立项需求单已落盘"}`
        : (entry.designBrief?.trim() || "待与用户确认核心循环、直觉触控与美术调性"),
    },
    { label: "工程规格与屏幕方向", done: Boolean(entry.title), detail: `${entry.dimension.toUpperCase()} · ${entry.orientation === "landscape" ? "横屏" : "竖屏"}` },
    { label: "美术槽位规划", done: entry.local.slotsTotal > 0 || entry.template === "native", detail: entry.local.slotsTotal > 0 ? `${entry.local.slotsTotal} 个槽位` : "原生工程结构" },
  ];

  const devChecklist = [
    { label: "可运行构建产物", done: entry.local.built, detail: entry.local.buildId ? `构建 ${entry.local.buildId}` : "尚未构建" },
    { label: "素材定制与版本快照", done: entry.local.slotsCustomized > 0 || entry.local.versionsCount > 1, detail: `已定制 ${entry.local.slotsCustomized}/${entry.local.slotsTotal} · ${entry.local.versionsCount} 个快照` },
    { label: "微信小游戏包导出", done: entry.local.wxExported, detail: entry.local.wxExported ? "已导出 wx-minigame/" : "待导出微信包" },
  ];

  const qualitySummary = entry.local.qualityGrade
    ? ` · 品质 ${entry.local.qualityGrade}${typeof entry.local.qualityScore === "number" ? ` (${entry.local.qualityScore}分)` : ""}`
    : "";
  const testingChecklist = [
    { label: "自动试玩与品质评分", done: playtestCurrent(entry) && entry.local.qualityReady === true, detail: playtestCurrent(entry) ? `通过${entry.local.playtestFpsAvg ? ` (${entry.local.playtestFpsAvg} FPS)` : ""}${qualitySummary}` : entry.local.playtestPassed === false ? "存在异常" : "待试玩" },
    { label: "微信包预检（4 MiB 预算）", done: (entry.local.wxExported || entry.template === "native") && entry.local.preflightVerdict === "pass", detail: entry.local.preflightSummary || (entry.local.wxExported ? "待预检" : "未导出微信包") },
    { label: "上传微信开发版", done: entry.wechat.devUpload?.status === "uploaded", detail: entry.wechat.devUpload ? `v${entry.wechat.devUpload.version} · ${uploadLabels[entry.wechat.devUpload.status]}` : "暂无记录" },
    { label: "iOS / Android 真机与胶囊留白", done: qaCurrent(entry), detail: [qa.iosTested ? "iOS✓" : "iOS待测", qa.androidTested ? "Android✓" : "Android待测", qa.capsuleSafeOk ? "胶囊留白✓" : "留白待核", qaCurrent(entry) ? "已验收" : "当前构建待验收"].join(" · ") },
  ];

  const auditLabels: Record<WechatAuditStatus, string> = {
    none: "未提审",
    pending: "审核中",
    approved: "审核通过",
    rejected: "审核被驳回",
    withdrawn: "已撤回",
    delayed: "审核延后",
  };
  const reviewChecklist = [
    { label: "绑定正式微信 AppID", done: isOfficialWechatAppId(entry.wechat.appid), detail: entry.wechat.appid || "未绑定正式 AppID" },
    { label: "ICP 备案与软著资质", done: Boolean(comp.icpNumber?.trim() && comp.copyrightChecked), detail: comp.icpNumber?.trim() ? `备案 ${comp.icpNumber.trim()}` : "待登记备案号与软著" },
    { label: "隐私指引、适龄提示与防沉迷", done: Boolean(comp.privacyChecked && comp.ageRating && comp.ageRating !== "none" && comp.antiAddictionChecked), detail: `${comp.privacyChecked ? "隐私✓" : "隐私待核"} · 适龄 ${comp.ageRating && comp.ageRating !== "none" ? comp.ageRating : "未设"}` },
    { label: "微信审核状态", done: auditStatus === "approved", detail: entry.wechat.audit?.reason ? `${auditLabels[auditStatus]}：${entry.wechat.audit.reason}` : `${auditLabels[auditStatus]}${entry.wechat.audit?.auditId ? ` (#${entry.wechat.audit.auditId})` : ""}` },
  ];

  const releaseChecklist = [
    { label: "微信线上发布", done: releaseStatus === "live" || releaseStatus === "gray", detail: entry.wechat.release?.version ? `v${entry.wechat.release.version} (${releaseLabels[releaseStatus]})` : "尚未发布微信线上版" },
    { label: "GitHub Pages 公开试玩", done: Boolean(entry.local.githubPagesUrl), detail: entry.local.githubPagesUrl || "未发布网页试玩" },
  ];

  const analytics = entry.wechat.analytics;
  const iterChecklist = [
    { label: "微信日趋势与留存同步", done: Boolean(analytics?.fetchedAt), detail: analytics?.refDate ? `${analytics.refDate} · UV ${analytics.visitUv ?? "—"}${analytics.retainD1 !== undefined ? ` · 次留 ${analytics.retainD1}%` : ""}` : "待同步微信运营数据" },
    { label: "新版本迭代开发", done: entry.stage === "iterating" || Boolean(entry.currentVersion && entry.wechat.release?.version && entry.currentVersion !== entry.wechat.release.version), detail: entry.currentVersion ? `当前开发 v${entry.currentVersion}` : "暂无新迭代版本" },
  ];

  const archiveChecklist = [
    { label: "下架 / 暂停运营状态", done: Boolean(entry.archived || releaseStatus === "offline"), detail: entry.archivedReason || (entry.archived ? "已归档" : "正常运营中") },
  ];

  return [
    {
      stage: "ideation",
      label: STAGE_LABELS.ideation,
      status: statusFor("ideation"),
      summary: entry.stageNotes?.ideation || `${entry.local.sourcesCount} 条来源 · ${monetizationLabel}`,
      checklist: ideationChecklist,
    },
    {
      stage: "design",
      label: STAGE_LABELS.design,
      status: statusFor("design"),
      summary: entry.stageNotes?.design || entry.designBrief || `${entry.dimension.toUpperCase()} · ${entry.orientation === "landscape" ? "横屏" : "竖屏"}`,
      checklist: designChecklist,
    },
    {
      stage: "developing",
      label: STAGE_LABELS.developing,
      status: statusFor("developing"),
      summary: entry.stageNotes?.developing || (entry.local.built ? `构建 ${entry.local.buildId ?? ""} · ${entry.local.versionsCount} 版` : "待构建"),
      checklist: devChecklist,
    },
    {
      stage: "testing",
      label: STAGE_LABELS.testing,
      status: statusFor("testing"),
      summary: entry.stageNotes?.testing || (entry.wechat.experience?.version ? `体验版 v${entry.wechat.experience.version}` : entry.local.playtestPassed ? "试玩通过" : "待测试验收"),
      checklist: testingChecklist,
    },
    {
      stage: "review",
      label: STAGE_LABELS.review,
      status: statusFor("review"),
      summary: entry.stageNotes?.review || auditLabels[auditStatus],
      checklist: reviewChecklist,
    },
    {
      stage: "released",
      label: STAGE_LABELS.released,
      status: statusFor("released"),
      summary: entry.stageNotes?.released || (entry.wechat.release?.version ? `线上 v${entry.wechat.release.version}` : entry.local.githubPagesUrl ? "已发布网页版" : "待发布"),
      checklist: releaseChecklist,
    },
    {
      stage: "iterating",
      label: STAGE_LABELS.iterating,
      status: statusFor("iterating"),
      summary: entry.stageNotes?.iterating || (analytics?.visitUv !== undefined ? `日 UV ${analytics.visitUv}${analytics.retainD1 !== undefined ? ` · 次留 ${analytics.retainD1}%` : ""}` : "待进入迭代"),
      checklist: iterChecklist,
    },
    {
      stage: "archived",
      label: STAGE_LABELS.archived,
      status: statusFor("archived"),
      summary: entry.stageNotes?.archived || entry.archivedReason || (entry.archived ? "已下架归档" : "未归档"),
      checklist: archiveChecklist,
    },
  ];
}

export interface StudioLifecycleEventInput {
  projectId?: string;
  projectPath?: string;
  gameDir: string;
  kind: GameTimelineKind;
  title?: string;
  template?: GameTemplateKind;
  orientation?: "portrait" | "landscape";
  detail?: string;
  source?: GameTimelineSource;
  version?: string;
  desc?: string;
  uploadStatus?: "uploaded" | "confirmation_required" | "failed";
  appid?: string;
  playtestPassed?: boolean;
  playtestFpsAvg?: number;
  githubPagesUrl?: string;
  githubRepo?: string;
  designBrief?: string;
}

export class GameCenterService {
  wechatApiBase?: string;
  fetchImpl?: typeof fetch;
  private syncInFlight?: Promise<void>;
  private scanInFlight?: Promise<GameCenterEntry[]>;
  private lastScanAt = 0;
  private readonly coverCache = new Map<string, { filePath: string; mtimeMs: number; size: number; dataUrl?: string }>();
  private readonly qrCache = new Map<string, { mtimeMs: number; size: number; dataUrl?: string }>();
  private readonly preflightCache = new Map<string, { stamp: string; bytes: number; verdict: "pass" | "warn" | "fail"; summary: string }>();
  private readonly credFlagsCache = new Map<string, { at: number; hasSecret: boolean; hasAuthorizerToken: boolean; hasCustomToken: boolean }>();
  private wechatCliCache?: { at: number; available: boolean };
  private readonly scheduler: PeriodicTask;

  constructor(private w: Workbench) {
    this.scheduler = new PeriodicTask(
      () => this.runScheduledSync(),
      () => 60_000,
      error => {
        const state = this.ensureState();
        state.sync.lastError = error instanceof Error ? error.message : "微信定时同步失败";
      },
    );
  }

  ensureState(): GameCenterState {
    if (!this.w.s.gameCenter) {
      this.w.s.gameCenter = {
        games: [],
        sync: { enabled: true, intervalMinutes: 15 },
      };
    }
    this.w.s.gameCenter.games ??= [];
    this.w.s.gameCenter.sync ??= { enabled: true, intervalMinutes: 15 };
    return this.w.s.gameCenter;
  }

  start() {
    if (this.w.legacyMessages) return;
    this.scheduler.start(15_000);
  }

  stop() {
    this.scheduler.stop();
  }

  private qrFilePath(gameId: string) {
    return join(this.w.store.root, "game-center", `${gameId}-exp-qr.png`);
  }

  private async readQrDataUrl(gameId: string): Promise<string | undefined> {
    try {
      const filePath = this.qrFilePath(gameId);
      const info = await lstat(filePath);
      if (!info.isFile() || !info.size) return undefined;
      const cached = this.qrCache.get(gameId);
      if (cached && cached.mtimeMs === info.mtimeMs && cached.size === info.size) {
        return cached.dataUrl;
      }
      const bytes = await readFile(filePath);
      if (!bytes.length) return undefined;
      const dataUrl = `data:image/png;base64,${bytes.toString("base64")}`;
      this.qrCache.set(gameId, { mtimeMs: info.mtimeMs, size: info.size, dataUrl });
      return dataUrl;
    } catch {
      this.qrCache.delete(gameId);
      return undefined;
    }
  }

  private appendTimeline(entry: GameCenterEntry, event: Omit<GameTimelineEvent, "id">) {
    entry.timeline.unshift({ ...event, id: randomUUID() });
    if (entry.timeline.length > MAX_TIMELINE) {
      entry.timeline = entry.timeline.slice(0, MAX_TIMELINE);
    }
  }

  private projectStats(projectId?: string, gamePath?: string) {
    if (!projectId) return { todosPending: 0, todosRunning: 0, todosDone: 0, sourcesCount: 0 };
    let todosPending = 0, todosRunning = 0, todosDone = 0;
    for (const t of this.w.s.todos) {
      if (t.projectId !== projectId || (t.gamePath && t.gamePath !== gamePath) || t.consolidatedInto) continue;
      if (t.state === "pending" || t.state === "tracking") todosPending++;
      else if (t.state === "running") todosRunning++;
      else if (t.state === "done") todosDone++;
    }
    const lib = this.w.s.gameLibraries?.find(l => l.projectId === projectId);
    return { todosPending, todosRunning, todosDone, sourcesCount: lib?.sources.length ?? 0 };
  }

  private async inspectGameDir(
    gameDir: string,
    projectId?: string,
    options: { forcePreflight?: boolean; gamePath?: string } = {},
  ): Promise<{
    title?: string;
    template?: GameTemplateKind;
    dimension?: "2d" | "3d";
    orientation?: "portrait" | "landscape";
    appid?: string;
    designBrief?: string;
    local: GameCenterLocalFacts;
  }> {
    const stats = this.projectStats(projectId, options.gamePath);
    const info = await statOptional(gameDir);
    if (!info || !info.isDirectory()) {
      return { local: { ...emptyLocalFacts(), ...stats, lastScannedAt: Date.now() } };
    }

    let title: string | undefined;
    let template: GameTemplateKind | undefined;
    let dimension: "2d" | "3d" | undefined;
    let orientation: "portrait" | "landscape" | undefined;
    let local: GameCenterLocalFacts = { ...emptyLocalFacts(), exists: true, ...stats, lastScannedAt: Date.now() };

    const [studioState, rawDesign, rawGame, published, distInfo, wxGameJsInfo, playtest, wxCfg] = await Promise.all([
      readJsonOptional(join(gameDir, ".studio", "state.json")),
      readJsonOptional(join(gameDir, ".studio", "design.json")),
      readJsonOptional(join(gameDir, "game.json")),
      readJsonOptional(join(gameDir, ".studio", "published.json")),
      statOptional(join(gameDir, "dist", "index.html")),
      statOptional(join(gameDir, "wx-minigame", "game.js")),
      readLatestPlaytest(gameDir),
      readLocalWechatProjectConfig(gameDir),
    ]);

    const isStudioManifest = Boolean(rawGame && rawGame.schema === 1 && (rawGame.template === "collector" || rawGame.template === "voxel"));
    if (studioState && (isStudioManifest || studioState.template === "collector" || studioState.template === "voxel")) {
      const tpl = (studioState.template ?? rawGame?.template) === "voxel" ? "voxel" : "collector";
      title = typeof studioState.title === "string" && studioState.title.trim() ? studioState.title : (typeof rawGame?.title === "string" ? rawGame.title : undefined);
      template = tpl;
      dimension = tpl === "voxel" ? "3d" : "2d";
      orientation = (studioState.orientation ?? rawGame?.orientation) === "landscape" ? "landscape" : "portrait";
      const slotEntries = Object.values<any>(studioState.slots ?? {});
      const slotsCustomized = slotEntries.filter(s => s?.record && s.record.source !== "template").length;
      const pub = studioState.published ?? published;
      local = {
        ...local,
        exists: true,
        built: Boolean(studioState.build || distInfo?.isFile()),
        buildId: studioState.build?.buildId,
        buildBytes: studioState.build?.bytes ?? (distInfo?.isFile() ? distInfo.size : undefined),
        builtAt: studioState.build?.builtAt,
        versionsCount: Array.isArray(studioState.versions) ? studioState.versions.length : 0,
        latestVersionNote: studioState.versions?.[0]?.note,
        wxExported: Boolean(studioState.wxExported || wxGameJsInfo?.isFile()),
        slotsTotal: slotEntries.length,
        slotsCustomized,
        shareUrl: studioState.share?.url,
        shareExpiresAt: studioState.share?.expiresAt,
        githubPagesUrl: pub?.siteUrl || pub?.url,
        githubRepo: pub?.repo,
        githubPublishedAt: pub?.publishedAt,
      };
    } else if (isStudioManifest) {
      const tpl = rawGame.template === "voxel" ? "voxel" : "collector";
      title = typeof rawGame.title === "string" && rawGame.title.trim() ? rawGame.title : undefined;
      template = tpl;
      dimension = tpl === "voxel" ? "3d" : "2d";
      orientation = rawGame.orientation === "landscape" ? "landscape" : "portrait";
      const slotEntries = Object.values<any>(rawGame.slots ?? {});
      local = {
        ...local,
        exists: true,
        built: Boolean(distInfo?.isFile()),
        buildBytes: distInfo?.isFile() ? distInfo.size : undefined,
        wxExported: Boolean(wxGameJsInfo?.isFile()),
        slotsTotal: slotEntries.length,
        slotsCustomized: 0,
        githubPagesUrl: published?.siteUrl || published?.url,
        githubRepo: published?.repo,
        githubPublishedAt: published?.publishedAt,
      };
    } else if (rawGame) {
      template = "native";
      dimension = "2d";
      orientation = rawGame.deviceOrientation === "landscape" ? "landscape" : "portrait";
    }

    if (playtest.playtestPassed !== undefined) {
      local.playtestPassed = playtest.playtestPassed;
      local.playtestAt = playtest.playtestAt;
      local.playtestFpsAvg = playtest.playtestFpsAvg;
    }

    const designSpec = studioState?.design ?? rawDesign;
    const designBrief = formatDesignBriefSummary(designSpec);
    if (typeof designSpec?.confirmed === "boolean") {
      local.designConfirmed = designSpec.confirmed;
    }
    const q = studioState?.quality;
    if (typeof q?.score === "number") local.qualityScore = q.score;
    else if (playtest.qualityScore !== undefined) local.qualityScore = playtest.qualityScore;
    if (q?.grade === "S" || q?.grade === "A" || q?.grade === "B" || q?.grade === "C") local.qualityGrade = q.grade;
    else if (playtest.qualityGrade) local.qualityGrade = playtest.qualityGrade;
    if (typeof q?.readyForShelf === "boolean") local.qualityReady = q.readyForShelf;
    else if (playtest.qualityReady !== undefined) local.qualityReady = playtest.qualityReady;

    if (!title && wxCfg?.projectname) title = wxCfg.projectname;

    if (local.wxExported || template === "native") {
      try {
        const pkgDir = local.wxExported ? join(gameDir, "wx-minigame") : gameDir;
        const [pkgStat, cfgStat, gmStat, jsStat] = await Promise.all([
          statOptional(pkgDir),
          statOptional(join(pkgDir, "project.config.json")),
          statOptional(join(pkgDir, "game.json")),
          statOptional(join(pkgDir, "game.js")),
        ]);
        const stamp = [pkgStat?.mtimeMs, cfgStat?.mtimeMs, cfgStat?.size, gmStat?.mtimeMs, gmStat?.size, jsStat?.mtimeMs, jsStat?.size].join(":");
        const cachedPreflight = !options.forcePreflight ? this.preflightCache.get(gameDir) : undefined;
        if (cachedPreflight && cachedPreflight.stamp === stamp) {
          local.wxPackageBytes = cachedPreflight.bytes;
          local.preflightVerdict = cachedPreflight.verdict;
          local.preflightSummary = cachedPreflight.summary;
        } else {
          const preflight = await preflightWechat(gameDir);
          const passCount = preflight.checks.filter(c => c.status === "pass").length;
          const summary = `${preflight.verdict === "pass" ? "通过" : preflight.verdict === "warn" ? "需留意" : "未通过"} (${passCount}/${preflight.checks.length})`;
          this.preflightCache.set(gameDir, { stamp, bytes: preflight.bytes, verdict: preflight.verdict, summary });
          local.wxPackageBytes = preflight.bytes;
          local.preflightVerdict = preflight.verdict;
          local.preflightSummary = summary;
        }
      } catch { /* ignore */ }
    }

    return { title, template, dimension, orientation, appid: wxCfg?.appid, designBrief, local };
  }

  private findEntry(games: GameCenterEntry[], opts: { id?: string; absolutePath?: string; projectId?: string; gamePath?: string }): GameCenterEntry | undefined {
    if (opts.id) return games.find(g => g.id === opts.id);
    if (opts.absolutePath) {
      const norm = opts.absolutePath.toLowerCase();
      const byAbs = games.find(g => g.absolutePath?.toLowerCase() === norm);
      if (byAbs) return byAbs;
    }
    if (opts.projectId && opts.gamePath) {
      return games.find(g => g.projectId === opts.projectId && g.gamePath === opts.gamePath);
    }
    return undefined;
  }

  async recordStudioEvent(input: StudioLifecycleEventInput): Promise<GameCenterEntry> {
    const realDir = await realpath(input.gameDir).catch(() => resolve(input.gameDir));
    this.preflightCache.delete(realDir);
    this.coverCache.delete(realDir);
    const project = input.projectId
      ? this.w.s.projects.find(p => p.id === input.projectId && !p.controller)
      : this.w.s.projects.find(p => !p.controller && p.target.kind === "local" && isContained(resolve(p.target.path), realDir));
    const localTargetPath = project?.target.kind === "local" ? project.target.path : input.projectPath;
    const projectRoot = localTargetPath
      ? await realpath(localTargetPath).catch(() => resolve(localTargetPath))
      : undefined;
    const relPath = projectRoot && isContained(projectRoot, realDir) ? normalizeRel(projectRoot, realDir) : realDir;
    const inspected = await this.inspectGameDir(realDir, project?.id, {gamePath:relPath});

    return this.w.serial(async () => {
      const state = this.ensureState();
      const now = Date.now();
      let entry = this.findEntry(state.games, {
        absolutePath: realDir,
        projectId: project?.id,
        gamePath: relPath,
      });

      if (!entry) {
        entry = {
          id: randomUUID(),
          projectId: project?.id,
          projectName: project?.name,
          gamePath: relPath,
          absolutePath: realDir,
          title: input.title?.trim() || inspected.title || "未命名小游戏",
          template: input.template ?? inspected.template ?? "collector",
          dimension: inspected.dimension ?? (input.template === "voxel" ? "3d" : "2d"),
          orientation: input.orientation ?? inspected.orientation ?? "portrait",
          stage: "design",
          stageMode: "auto",
          designBrief: input.designBrief?.trim() || inspected.designBrief || undefined,
          local: inspected.local,
          wechat: {
            appid: input.appid || inspected.appid,
            syncEnabled: true,
            syncIntervalMinutes: state.sync.intervalMinutes || 15,
            lastSyncStatus: "idle",
          },
          timeline: [],
          createdAt: now,
          updatedAt: now,
        };
        state.games.unshift(entry);
      } else {
        entry.projectId = project?.id ?? entry.projectId;
        entry.projectName = project?.name ?? entry.projectName;
        entry.gamePath = relPath;
        entry.absolutePath = realDir;
        if (inspected.title) entry.title = inspected.title;
        if (inspected.template) entry.template = inspected.template;
        if (inspected.dimension) entry.dimension = inspected.dimension;
        if (inspected.orientation) entry.orientation = inspected.orientation;
        if (input.designBrief?.trim()) entry.designBrief = input.designBrief.trim();
        else if (!entry.designBrief?.trim() && inspected.designBrief) entry.designBrief = inspected.designBrief;
        entry.local = mergePlaytestFacts(entry.local, inspected.local);
        if (input.appid && (isOfficialWechatAppId(input.appid) || !entry.wechat.appid)) {
          entry.wechat.appid = input.appid;
        } else if (inspected.appid && (!entry.wechat.appid || (entry.wechat.appid === "touristappid" && isOfficialWechatAppId(inspected.appid)))) {
          entry.wechat.appid = inspected.appid;
        }
      }

      if (input.kind === "playtest" && input.playtestPassed !== undefined) {
        entry.local.playtestPassed = input.playtestPassed;
        entry.local.playtestAt = new Date(now).toISOString();
        if (input.playtestFpsAvg !== undefined) entry.local.playtestFpsAvg = input.playtestFpsAvg;
      }
      if (input.kind === "wx-upload" && input.version) {
        entry.currentVersion = input.version;
        entry.wechat.devUpload = {
          version: input.version,
          desc: input.desc,
          uploadedAt: now,
          status: input.uploadStatus ?? "uploaded",
          source: "wechat-cli",
        };
      }
      if (input.kind === "release" && input.githubPagesUrl) {
        entry.local.githubPagesUrl = input.githubPagesUrl;
        entry.local.githubRepo = input.githubRepo;
        entry.local.githubPublishedAt = new Date(now).toISOString();
      }

      const eventTitle = input.title && input.kind !== "created"
        ? input.title
        : input.kind === "created"
          ? `新建游戏《${entry.title}》`
          : input.kind === "build"
            ? `构建版本 ${entry.local.buildId ?? ""}`.trim()
            : input.kind === "playtest"
              ? `自动试玩${input.playtestPassed ? "通过" : "发现问题"}`
              : input.kind === "wx-export"
                ? "导出微信小游戏包"
                : input.kind === "wx-upload"
                  ? `上传微信开发版 v${input.version ?? ""}`
                  : input.kind === "release"
                    ? "发布公开试玩版本"
                    : "更新游戏状态";

      entry.stage = inferLifecycleStage(entry);
      this.appendTimeline(entry, {
        at: now,
        stage: entry.stage,
        kind: input.kind,
        title: eventTitle,
        detail: input.detail,
        source: input.source ?? "studio",
      });
      entry.updatedAt = now;
      await this.w.store.save();
      return structuredClone(entry);
    });
  }

  async scanWorkspaceGamesIfStale(maxAgeMs = 15_000): Promise<GameCenterEntry[]> {
    const state = this.ensureState();
    if (this.scanInFlight) return this.scanInFlight;
    if (this.lastScanAt > 0 && Date.now() - this.lastScanAt < maxAgeMs) {
      return structuredClone(state.games);
    }
    return this.scanWorkspaceGames(undefined, { forcePreflight: false });
  }

  async scanWorkspaceGames(projectId?: string, options: { forcePreflight?: boolean } = { forcePreflight: true }): Promise<GameCenterEntry[]> {
    if (this.scanInFlight && !projectId) return this.scanInFlight;
    const forcePreflight = options.forcePreflight ?? true;
    const run = (async () => {
      const eng = await loadStudioEngine(this.w.packageRoot);
      const boundProjects = this.w.s.projects.filter(p => !p.controller && p.target.kind === "local" && (!projectId || p.id === projectId));
      const scanRoots: Array<{ projectId?: string; projectName: string; workspaceId?: string; path: string }> = boundProjects.map(p => ({
        projectId: p.id,
        projectName: p.name,
        workspaceId: p.target.kind === "local" ? p.target.workspaceId : undefined,
        path: p.target.kind === "local" ? p.target.path : "",
      }));
      if (!projectId) {
        const openedWorkspaces = await this.w.localProjects().catch(() => []);
        for (const ws of openedWorkspaces) {
          scanRoots.push({ projectId: undefined, projectName: ws.name, workspaceId: ws.id, path: ws.path });
        }
      }

      const resolvedRoots = await mapLimit(scanRoots, 6, async root => {
        if (!root.path) return null;
        const realRoot = await realpath(root.path).catch(() => null);
        if (!realRoot) return null;
        return {
          projectId: root.projectId,
          projectName: root.projectName,
          workspaceId: root.workspaceId,
          realRoot,
          rootKey: realRoot.toLowerCase(),
        };
      });
      const uniqueRoots: Array<{ projectId?: string; projectName: string; workspaceId?: string; realRoot: string; rootKey: string }> = [];
      const scannedRoots = new Set<string>();
      for (const root of resolvedRoots) {
        if (!root || scannedRoots.has(root.rootKey)) continue;
        scannedRoots.add(root.rootKey);
        uniqueRoots.push(root);
      }

      const candidatesByKey = new Map<string, {
        projectId?: string;
        projectName: string;
        workspaceId?: string;
        workspacePath: string;
        gameDir: string;
        relPath: string;
      }>();

      const perRootCandidates = await mapLimit(uniqueRoots, 4, async root => {
        const found: Array<{
          gameKey: string;
          projectId?: string;
          projectName: string;
          workspaceId?: string;
          workspacePath: string;
          gameDir: string;
          relPath: string;
        }> = [];
        const seenDirs = new Set<string>();
        try {
          const scan = await eng.operations.listGames(root.realRoot);
          for (const g of scan.games ?? []) {
            const realGame = await realpath(g.project).catch(() => g.project);
            const gameKey = realGame.toLowerCase();
            if (seenDirs.has(gameKey)) continue;
            seenDirs.add(gameKey);
            found.push({
              gameKey,
              projectId: root.projectId,
              projectName: root.projectName,
              workspaceId: root.workspaceId,
              workspacePath: root.realRoot,
              gameDir: realGame,
              relPath: normalizeRel(root.realRoot, realGame),
            });
          }
        } catch { /* ignore scan errors on unavailable folders */ }

        if (!seenDirs.has(root.rootKey)) {
          const [cfg, hasGameJs, hasGameJson] = await Promise.all([
            readJsonOptional(join(root.realRoot, "project.config.json")),
            statOptional(join(root.realRoot, "game.js")),
            statOptional(join(root.realRoot, "game.json")),
          ]);
          if (cfg?.compileType === "game" && hasGameJs && hasGameJson) {
            found.push({
              gameKey: root.rootKey,
              projectId: root.projectId,
              projectName: root.projectName,
              workspaceId: root.workspaceId,
              workspacePath: root.realRoot,
              gameDir: root.realRoot,
              relPath: ".",
            });
          }
        }
        return found;
      });

      for (const list of perRootCandidates) {
        for (const item of list) {
          if (!candidatesByKey.has(item.gameKey)) {
            candidatesByKey.set(item.gameKey, {
              projectId: item.projectId,
              projectName: item.projectName,
              workspaceId: item.workspaceId,
              workspacePath: item.workspacePath,
              gameDir: item.gameDir,
              relPath: item.relPath,
            });
          }
        }
      }

      const discovered = await mapLimit([...candidatesByKey.values()], 6, async item => ({
        ...item,
        inspected: await this.inspectGameDir(item.gameDir, item.projectId, { forcePreflight, gamePath:item.relPath }),
      }));

      const existingSnapshot = this.ensureState().games.map(g => ({ id: g.id, absolutePath: g.absolutePath, projectId: g.projectId, gamePath:g.gamePath }));
      const unvisited = existingSnapshot.filter(item => item.absolutePath && !candidatesByKey.has(item.absolutePath.toLowerCase()));
      const refreshedEntries = await mapLimit(unvisited, 6, async item => ({
        id: item.id,
        inspected: await this.inspectGameDir(item.absolutePath!, item.projectId, { forcePreflight, gamePath:item.gamePath }),
      }));
      const refreshedExisting = new Map(refreshedEntries.map(r => [r.id, r.inspected]));

      const saved = await this.w.serial(async () => {
        const state = this.ensureState();
        const now = Date.now();
        let dirty = false;

        for (const item of discovered) {
          let entry = this.findEntry(state.games, {
            absolutePath: item.gameDir,
            projectId: item.projectId,
            gamePath: item.relPath,
          });
          if (!entry) {
            entry = {
              id: randomUUID(),
              projectId: item.projectId,
              projectName: item.projectName,
              workspaceId: item.workspaceId,
              workspacePath: item.workspacePath,
              gamePath: item.relPath,
              absolutePath: item.gameDir,
              title: item.inspected.title || item.projectName,
              template: item.inspected.template ?? "collector",
              dimension: item.inspected.dimension ?? "2d",
              orientation: item.inspected.orientation ?? "portrait",
              stage: "design",
              stageMode: "auto",
              designBrief: item.inspected.designBrief,
              local: item.inspected.local,
              wechat: {
                appid: item.inspected.appid,
                syncEnabled: true,
                syncIntervalMinutes: state.sync.intervalMinutes || 15,
                lastSyncStatus: "idle",
              },
              timeline: [],
              createdAt: now,
              updatedAt: now,
            };
            entry.stage = inferLifecycleStage(entry);
            this.appendTimeline(entry, {
              at: now,
              stage: entry.stage,
              kind: "created",
              title: `扫描收录游戏《${entry.title}》`,
              detail: `${item.projectName} · ${item.relPath}`,
              source: "studio",
            });
            state.games.unshift(entry);
            dirty = true;
          } else {
            const nextTitle = item.inspected.title || entry.title;
            const nextTemplate = item.inspected.template ?? entry.template;
            const nextDimension = item.inspected.dimension ?? entry.dimension;
            const nextOrientation = item.inspected.orientation ?? entry.orientation;
            const nextLocal = mergePlaytestFacts(entry.local, item.inspected.local);
            const nextAppId = (item.inspected.appid && (!entry.wechat.appid || (entry.wechat.appid === "touristappid" && isOfficialWechatAppId(item.inspected.appid))))
              ? item.inspected.appid
              : entry.wechat.appid;

            const entryChanged =
              entry.projectId !== item.projectId ||
              entry.projectName !== item.projectName ||
              entry.workspaceId !== item.workspaceId ||
              entry.workspacePath !== item.workspacePath ||
              entry.gamePath !== item.relPath ||
              entry.absolutePath !== item.gameDir ||
              entry.title !== nextTitle ||
              entry.template !== nextTemplate ||
              entry.dimension !== nextDimension ||
              entry.orientation !== nextOrientation ||
              entry.wechat.appid !== nextAppId ||
              !localFactsEqual(entry.local, nextLocal);

            entry.projectId = item.projectId;
            entry.projectName = item.projectName;
            entry.workspaceId = item.workspaceId;
            entry.workspacePath = item.workspacePath;
            entry.gamePath = item.relPath;
            entry.absolutePath = item.gameDir;
            entry.title = nextTitle;
            entry.template = nextTemplate;
            entry.dimension = nextDimension;
            entry.orientation = nextOrientation;
            if (!entry.designBrief?.trim() && item.inspected.designBrief) {
              entry.designBrief = item.inspected.designBrief;
            }
            entry.local = nextLocal;
            entry.wechat.appid = nextAppId;
            const nextStage = inferLifecycleStage(entry);
            if (entry.stage !== nextStage || entryChanged) {
              entry.stage = nextStage;
              entry.updatedAt = now;
              dirty = true;
            }
          }
        }

        for (const entry of state.games) {
          const refreshed = refreshedExisting.get(entry.id);
          if (refreshed) {
            const nextLocal = mergePlaytestFacts(entry.local, refreshed.local);
            const factsChanged = !localFactsEqual(entry.local, nextLocal);
            entry.local = nextLocal;
            const nextStage = inferLifecycleStage(entry);
            if (entry.stage !== nextStage || factsChanged) {
              entry.stage = nextStage;
              dirty = true;
            }
          } else if (!entry.absolutePath) {
            const stats = this.projectStats(entry.projectId, entry.gamePath);
            const nextLocal = { ...entry.local, ...stats };
            if (!localFactsEqual(entry.local, nextLocal)) {
              entry.local = nextLocal;
              dirty = true;
            }
          }
        }

        if (dirty) await this.w.store.save();
        return structuredClone(state.games);
      });
      this.lastScanAt = Date.now();
      return saved;
    })();
    if (!projectId) {
      this.scanInFlight = run;
      try { return await run; }
      finally { this.scanInFlight = undefined; }
    }
    return run;
  }

  private async readCredentialFlags(gameId: string) {
    const now = Date.now();
    const cached = this.credFlagsCache.get(gameId);
    if (cached && now - cached.at < 30_000) return cached;
    const creds = await readWechatCredentials(this.w.credentialEntry, gameId);
    const flags = {
      at: now,
      hasSecret: Boolean(creds.appSecret),
      hasAuthorizerToken: Boolean(creds.authorizerToken),
      hasCustomToken: Boolean(creds.customToken),
    };
    this.credFlagsCache.set(gameId, flags);
    return flags;
  }

  async listViewEntries(): Promise<{ games: GameCenterViewEntry[]; sync: GameCenterSyncConfig }> {
    const state = this.ensureState();
    const snapshot = structuredClone(state.games);
    const views = await Promise.all(snapshot.map(async entry => {
      const stats = this.projectStats(entry.projectId, entry.gamePath);
      entry.local = { ...entry.local, ...stats };
      const [credFlags, coverPreview, qrCodePreview] = await Promise.all([
        this.readCredentialFlags(entry.id),
        entry.absolutePath ? resolveCoverDataUrl(entry.absolutePath, this.coverCache) : Promise.resolve(undefined),
        entry.wechat.experience?.qrCodeAvailable ? this.readQrDataUrl(entry.id) : Promise.resolve(undefined),
      ]);
      return {
        ...entry,
        coverPreview,
        qrCodePreview,
        hasSecret: credFlags.hasSecret,
        hasAuthorizerToken: credFlags.hasAuthorizerToken,
        hasCustomToken: credFlags.hasCustomToken,
        stages: buildStageSummaries(entry),
      } satisfies GameCenterViewEntry;
    }));
    return { games: views, sync: structuredClone(state.sync) };
  }

  async registerGame(input: {
    projectId?: string;
    gamePath?: string;
    title: string;
    template?: GameTemplateKind;
    dimension?: "2d" | "3d";
    orientation?: "portrait" | "landscape";
    designBrief?: string;
    appid?: string;
    stage?: GameLifecycleStage;
    currentVersion?: string;
    compliance?: GameCenterComplianceState;
    source?: GameTimelineSource;
  }): Promise<GameCenterEntry> {
    let project = input.projectId ? this.w.s.projects.find(p => p.id === input.projectId && !p.controller) : undefined;
    if (input.projectId && !project) throw new Error("所选本地项目不存在");
    let projectName = project?.name;
    let absPath: string | undefined;
    let relPath = input.gamePath?.trim() || "";
    if (project?.target.kind === "local" && relPath) {
      const realRoot = await realpath(project.target.path);
      const candidate = resolve(realRoot, relPath);
      if (!isContained(realRoot, candidate)) throw new Error("游戏目录超出了当前已关联项目");
      absPath = await realpath(candidate).catch(() => candidate);
      relPath = normalizeRel(realRoot, absPath);
    } else if (!project && relPath && isAbsolute(relPath)) {
      const realCandidate = await realpath(relPath).catch(() => resolve(relPath));
      for (const p of this.w.s.projects) {
        if (p.controller || p.target.kind !== "local") continue;
        const realRoot = await realpath(p.target.path).catch(() => undefined);
        if (realRoot && isContained(realRoot, realCandidate)) {
          project = p;
          projectName = p.name;
          absPath = realCandidate;
          relPath = normalizeRel(realRoot, absPath);
          break;
        }
      }
      if (!absPath) {
        const opened = await this.w.localProjects().catch(() => []);
        for (const ws of opened) {
          const wsRoot = await realpath(ws.path).catch(() => undefined);
          if (wsRoot && isContained(wsRoot, realCandidate)) {
            projectName = ws.name;
            absPath = realCandidate;
            relPath = normalizeRel(wsRoot, absPath);
            break;
          }
        }
      }
      if (!absPath) throw new Error("游戏目录不在当前 DSH 已打开的工作区或已关联项目中，请先在 DSH 打开对应目录");
    }
    const inspected = absPath ? await this.inspectGameDir(absPath, project?.id, {gamePath:relPath}) : undefined;

    return this.w.serial(async () => {
      const state = this.ensureState();
      const now = Date.now();
      const existing = absPath ? this.findEntry(state.games, { absolutePath: absPath, projectId: project?.id, gamePath: relPath }) : undefined;
      if (existing) {
        if (input.title.trim()) existing.title = input.title.trim();
        if (input.designBrief !== undefined) existing.designBrief = input.designBrief.trim() || undefined;
        if (input.appid !== undefined) existing.wechat.appid = input.appid.trim() || undefined;
        if (input.currentVersion !== undefined) existing.currentVersion = input.currentVersion.trim() || undefined;
        if (input.compliance) existing.compliance = { ...(existing.compliance ?? {}), ...input.compliance };
        if (inspected) {
          existing.local = mergePlaytestFacts(existing.local, inspected.local);
          if (!input.stage) existing.stage = inferLifecycleStage(existing);
        }
        if (input.stage) {
          existing.stage = input.stage;
          existing.stageMode = "manual";
        }
        existing.updatedAt = now;
        await this.w.store.save();
        return structuredClone(existing);
      }

      const entry: GameCenterEntry = {
        id: randomUUID(),
        projectId: project?.id,
        projectName,
        gamePath: relPath || `ideation/${input.title.trim()}`,
        absolutePath: absPath,
        title: input.title.trim(),
        template: input.template ?? inspected?.template ?? "native",
        dimension: input.dimension ?? inspected?.dimension ?? (input.template === "voxel" ? "3d" : "2d"),
        orientation: input.orientation ?? inspected?.orientation ?? "portrait",
        stage: input.stage ?? "ideation",
        stageMode: input.stage ? "manual" : "auto",
        designBrief: input.designBrief?.trim() || undefined,
        currentVersion: input.currentVersion?.trim() || undefined,
        local: inspected?.local ?? { ...emptyLocalFacts(), ...this.projectStats(project?.id, relPath) },
        compliance: input.compliance,
        wechat: {
          appid: input.appid?.trim() || inspected?.appid,
          syncEnabled: true,
          syncIntervalMinutes: state.sync.intervalMinutes || 15,
          lastSyncStatus: "idle",
        },
        timeline: [],
        createdAt: now,
        updatedAt: now,
      };
      if (!input.stage) entry.stage = inferLifecycleStage(entry);
      this.appendTimeline(entry, {
        at: now,
        stage: entry.stage,
        kind: "created",
        title: `登记游戏《${entry.title}》`,
        detail: entry.designBrief || (project ? `${project.name} · ${entry.gamePath}` : "立项调研阶段"),
        source: input.source ?? "user",
      });
      state.games.unshift(entry);
      await this.w.store.save();
      return structuredClone(entry);
    });
  }

  async updateGame(input: {
    gameId: string;
    title?: string;
    stage?: GameLifecycleStage;
    stageMode?: GameStageMode;
    designBrief?: string;
    currentVersion?: string;
    appid?: string;
    archived?: boolean;
    archivedReason?: string;
    qa?: GameCenterQaState;
    compliance?: GameCenterComplianceState;
    stageNotes?: Partial<Record<GameLifecycleStage, string>>;
    audit?: { status: WechatAuditStatus; version?: string; auditId?: string; reason?: string };
    release?: { status: "unreleased" | "live" | "gray" | "offline"; version?: string; desc?: string };
    note?: string;
    source?: GameTimelineSource;
  }): Promise<GameCenterEntry> {
    return this.w.serial(async () => {
      const state = this.ensureState();
      const entry = state.games.find(g => g.id === input.gameId);
      if (!entry) throw new Error("找不到指定的游戏记录");
      const now = Date.now();
      const prevStage = entry.stage;

      if (input.title !== undefined && input.title.trim()) entry.title = input.title.trim();
      if (input.designBrief !== undefined) entry.designBrief = input.designBrief.trim() || undefined;
      if (input.currentVersion !== undefined) entry.currentVersion = input.currentVersion.trim() || undefined;
      if (input.appid !== undefined) entry.wechat.appid = input.appid.trim() || undefined;
      if (input.archived !== undefined) entry.archived = input.archived;
      if (input.archivedReason !== undefined) entry.archivedReason = input.archivedReason.trim() || undefined;
      if (input.qa) {
        entry.qa = { ...(entry.qa ?? {}), ...input.qa, testedAt: now };
      }
      if (input.compliance) {
        entry.compliance = { ...(entry.compliance ?? {}), ...input.compliance };
      }
      if (input.stageNotes) {
        entry.stageNotes = { ...(entry.stageNotes ?? {}), ...input.stageNotes };
      }
      if (input.audit) {
        entry.wechat.audit = {
          auditId: input.audit.auditId ?? entry.wechat.audit?.auditId,
          version: input.audit.version ?? entry.wechat.audit?.version,
          status: input.audit.status,
          reason: input.audit.reason,
          submittedAt: entry.wechat.audit?.submittedAt ?? now,
          checkedAt: now,
          source: "manual",
        };
      }
      if (input.release) {
        entry.wechat.release = {
          version: input.release.version ?? entry.wechat.release?.version,
          desc: input.release.desc,
          releasedAt: input.release.status === "unreleased" ? undefined : (entry.wechat.release?.releasedAt ?? now),
          status: input.release.status,
          source: "manual",
        };
        if (input.release.status === "offline") entry.archived = true;
      }
      if (input.stageMode) entry.stageMode = input.stageMode;
      if (input.stage) {
        entry.stage = input.stage;
        if (input.stage === "archived") entry.archived = true;
        else if (input.archived === undefined && prevStage === "archived") entry.archived = false;
        if (!input.stageMode) entry.stageMode = "manual";
      } else {
        entry.stage = inferLifecycleStage(entry);
      }

      if (input.note?.trim()) {
        this.appendTimeline(entry, {
          at: now,
          stage: entry.stage,
          kind: "note",
          title: input.note.trim(),
          source: input.source ?? "user",
        });
      } else if (prevStage !== entry.stage) {
        this.appendTimeline(entry, {
          at: now,
          stage: entry.stage,
          kind: entry.stage === "review" ? "audit" : entry.stage === "released" ? "release" : entry.stage === "iterating" ? "iterate" : entry.stage === "archived" ? "archive" : "note",
          title: `生命周期切换：${STAGE_LABELS[prevStage]} → ${STAGE_LABELS[entry.stage]}`,
          source: input.source ?? "user",
        });
      }

      entry.updatedAt = now;
      await this.w.store.save();
      return structuredClone(entry);
    });
  }

  async configureWechat(input: {
    gameId: string;
    appid?: string;
    appSecret?: string;
    authorizerToken?: string;
    customStatusUrl?: string;
    customToken?: string;
    syncEnabled?: boolean;
    syncIntervalMinutes?: number;
    clearSecret?: boolean;
    clearAuthorizerToken?: boolean;
    clearCustomToken?: boolean;
  }): Promise<GameCenterEntry> {
    const state = this.ensureState();
    const entry = state.games.find(g => g.id === input.gameId);
    if (!entry) throw new Error("找不到指定的游戏记录");

    const nextAppId = input.appid !== undefined ? input.appid.trim() : entry.wechat.appid;
    if (nextAppId && nextAppId !== "touristappid" && !isOfficialWechatAppId(nextAppId)) {
      throw new Error("微信 AppID 格式须为 wx 加 16 位十六进制字符");
    }
    const nextCustomUrl = input.customStatusUrl !== undefined ? validateCustomStatusUrl(input.customStatusUrl) : entry.wechat.customStatusUrl;

    const appChanged = (nextAppId || "") !== (entry.wechat.appid || "");
    const gatewayChanged = (nextCustomUrl || "") !== (entry.wechat.customStatusUrl || "");
    if (appChanged || gatewayChanged) {
      const saved = await readWechatCredentials(this.w.credentialEntry, entry.id);
      if (appChanged && ((saved.appSecret && !input.clearSecret && !input.appSecret?.trim()) ||
          (saved.authorizerToken && !input.clearAuthorizerToken && !input.authorizerToken?.trim())))
        throw Error("更换 AppID 时请重新填写或勾选清除原有微信凭据。");
      if (gatewayChanged && saved.customToken && !input.clearCustomToken && !input.customToken?.trim())
        throw Error("更换网关地址时请重新填写或勾选清除原网关令牌。");
    }

    if (
      input.appSecret !== undefined ||
      input.authorizerToken !== undefined ||
      input.customToken !== undefined ||
      input.clearSecret ||
      input.clearAuthorizerToken ||
      input.clearCustomToken
    ) {
      this.credFlagsCache.delete(entry.id);
      await writeWechatCredentials(this.w.credentialEntry, entry.id, {
        appid: nextAppId,
        appSecret: input.appSecret,
        authorizerToken: input.authorizerToken,
        customToken: input.customToken,
        clearSecret: input.clearSecret,
        clearAuthorizerToken: input.clearAuthorizerToken,
        clearCustomToken: input.clearCustomToken,
      });
    }

    return this.w.serial(async () => {
      const target = this.ensureState().games.find(g => g.id === input.gameId);
      if (!target) throw new Error("找不到指定的游戏记录");
      if (target !== entry) throw Error("游戏记录已变更，请刷新后重试。");
      if (appChanged && entry.wechat.appid) {
        const {syncEnabled, syncIntervalMinutes, customStatusUrl} = target.wechat;
        target.wechat = {syncEnabled, syncIntervalMinutes, customStatusUrl, lastSyncStatus:"idle"};
        this.qrCache.delete(entry.id);
      }
      if (input.appid !== undefined) target.wechat.appid = nextAppId || undefined;
      if (input.customStatusUrl !== undefined) target.wechat.customStatusUrl = nextCustomUrl || undefined;
      if (input.syncEnabled !== undefined) target.wechat.syncEnabled = input.syncEnabled;
      if (input.syncIntervalMinutes !== undefined) target.wechat.syncIntervalMinutes = input.syncIntervalMinutes;
      target.updatedAt = Date.now();
      await this.w.store.save();
      return structuredClone(target);
    });
  }

  async updateSyncConfig(input: { enabled?: boolean; intervalMinutes?: number }): Promise<GameCenterSyncConfig> {
    return this.w.serial(async () => {
      const state = this.ensureState();
      if (input.enabled !== undefined) state.sync.enabled = input.enabled;
      if (input.intervalMinutes !== undefined) state.sync.intervalMinutes = input.intervalMinutes;
      await this.w.store.save();
      return structuredClone(state.sync);
    });
  }

  async removeGame(gameId: string): Promise<void> {
    this.credFlagsCache.delete(gameId);
    this.qrCache.delete(gameId);
    await deleteWechatCredentials(this.w.credentialEntry, gameId);
    await rm(this.qrFilePath(gameId), { force: true }).catch(() => undefined);
    await this.w.serial(async () => {
      const state = this.ensureState();
      const before = state.games.length;
      state.games = state.games.filter(g => g.id !== gameId);
      if (state.games.length === before) throw new Error("找不到指定的游戏记录");
      await this.w.store.save();
    });
  }

  async syncGame(gameId: string, signal?: AbortSignal): Promise<GameCenterEntry> {
    const state = this.ensureState();
    const snapshot = state.games.find(g => g.id === gameId);
    if (!snapshot) throw new Error("找不到指定的游戏记录");

    // A background refresh may overlap manual QA, configuration or another sync.
    const inputKey = JSON.stringify([snapshot.wechat, snapshot.absolutePath, snapshot.updatedAt]);
    const owner = this.w.s.account;
    const creds = await readWechatCredentials(this.w.credentialEntry, gameId);
    const nowCli = Date.now();
    let wechatCliAvailable: boolean;
    if (this.wechatCliCache && nowCli - this.wechatCliCache.at < 60_000) {
      wechatCliAvailable = this.wechatCliCache.available;
    } else {
      const eng = await loadStudioEngine(this.w.packageRoot);
      wechatCliAvailable = Boolean(eng.wechat.findWechatCli());
      this.wechatCliCache = { at: nowCli, available: wechatCliAvailable };
    }
    const inspected = snapshot.absolutePath ? await this.inspectGameDir(snapshot.absolutePath, snapshot.projectId, { forcePreflight: true, gamePath:snapshot.gamePath }) : undefined;

    const result = await syncWechatGameStatus({
      gameId,
      current: snapshot.wechat,
      credentials: creds,
      gameDir: snapshot.absolutePath,
      wechatCliAvailable,
      apiBase: this.wechatApiBase,
      fetchImpl: this.fetchImpl,
      signal,
    });

    return this.w.serial(async () => {
      const target = this.ensureState().games.find(g => g.id === gameId);
      if (!target || owner !== this.w.s.account || target !== snapshot ||
          JSON.stringify([target.wechat, target.absolutePath, target.updatedAt]) !== inputKey)
        throw new Error("游戏记录已变更，旧的同步结果已丢弃，请重新同步。");
      if (result.qrCodePng?.length) {
        await mkdir(join(this.w.store.root, "game-center"), { recursive: true, mode: 0o700 });
        this.qrCache.delete(gameId);
        await writeFile(this.qrFilePath(gameId), result.qrCodePng, { mode: 0o600 });
      }
      if (inspected) {
        target.local = mergePlaytestFacts(target.local, inspected.local);
      }
      target.wechat = result.wechat;
      target.stage = inferLifecycleStage(target);
      for (const ev of result.events) {
        this.appendTimeline(target, ev);
      }
      target.updatedAt = Date.now();
      await this.w.store.save();
      return structuredClone(target);
    });
  }

  async syncAll(options: { scheduledOnly?: boolean; signal?: AbortSignal } = {}): Promise<{ synced: number; errors: number }> {
    if (this.syncInFlight) {
      await this.syncInFlight;
      return { synced: 0, errors: 0 };
    }
    let synced = 0;
    let errors = 0;
    const run = (async () => {
      const state = this.ensureState();
      const now = Date.now();
      const candidates = state.games.filter(g => {
        if (g.archived) return false;
        if (!options.scheduledOnly) return true;
        if (!g.wechat.syncEnabled) return false;
        const intervalMs = Math.max(1, g.wechat.syncIntervalMinutes || state.sync.intervalMinutes || 15) * 60_000;
        return now - (g.wechat.lastSyncAt ?? 0) >= intervalMs;
      });
      for (const g of candidates) {
        if (options.signal?.aborted) break;
        try {
          const updated = await this.syncGame(g.id, options.signal);
          synced++;
          if (updated.wechat.lastSyncStatus === "error") errors++;
        } catch {
          errors++;
        }
      }
      await this.w.serial(async () => {
        const s = this.ensureState();
        s.sync.lastRunAt = Date.now();
        s.sync.lastError = errors > 0 ? `${errors} 款游戏同步异常` : undefined;
        await this.w.store.save();
      });
    })();
    this.syncInFlight = run;
    try {
      await run;
    } finally {
      this.syncInFlight = undefined;
    }
    return { synced, errors };
  }

  private async runScheduledSync() {
    if (this.w.s.paused || !this.w.s.account) return;
    const state = this.ensureState();
    if (!state.sync.enabled) return;
    await this.syncAll({ scheduledOnly: true, signal: this.w.accountSignal });
  }
}
