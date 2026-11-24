import { randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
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

async function resolveCoverDataUrl(gameDir: string, coverPath?: string): Promise<string | undefined> {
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
      const bytes = await readFile(filePath);
      return `data:${mime};base64,${bytes.toString("base64")}`;
    } catch {
      // Try next candidate.
    }
  }
  return undefined;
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
    { label: "核心玩法与设计简述", done: Boolean(entry.designBrief?.trim()), detail: entry.designBrief?.trim() || "待补充核心玩法与关卡循环" },
    { label: "工程规格与屏幕方向", done: Boolean(entry.title), detail: `${entry.dimension.toUpperCase()} · ${entry.orientation === "landscape" ? "横屏" : "竖屏"}` },
    { label: "美术槽位规划", done: entry.local.slotsTotal > 0 || entry.template === "native", detail: entry.local.slotsTotal > 0 ? `${entry.local.slotsTotal} 个槽位` : "原生工程结构" },
  ];

  const devChecklist = [
    { label: "可运行构建产物", done: entry.local.built, detail: entry.local.buildId ? `构建 ${entry.local.buildId}` : "尚未构建" },
    { label: "素材定制与版本快照", done: entry.local.slotsCustomized > 0 || entry.local.versionsCount > 1, detail: `已定制 ${entry.local.slotsCustomized}/${entry.local.slotsTotal} · ${entry.local.versionsCount} 个快照` },
    { label: "微信小游戏包导出", done: entry.local.wxExported, detail: entry.local.wxExported ? "已导出 wx-minigame/" : "待导出微信包" },
  ];

  const testingChecklist = [
    { label: "自动试玩验证", done: entry.local.playtestPassed === true, detail: entry.local.playtestPassed === true ? `通过${entry.local.playtestFpsAvg ? ` (${entry.local.playtestFpsAvg} FPS)` : ""}` : entry.local.playtestPassed === false ? "存在异常" : "待试玩" },
    { label: "微信包预检（4 MiB 预算）", done: entry.local.wxExported && entry.local.preflightVerdict !== "fail", detail: entry.local.preflightSummary || (entry.local.wxExported ? "待预检" : "未导出微信包") },
    { label: "上传微信体验版", done: entry.wechat.devUpload?.status === "uploaded" || Boolean(entry.wechat.experience?.version), detail: entry.wechat.devUpload ? `v${entry.wechat.devUpload.version}` : entry.wechat.experience?.version ? `v${entry.wechat.experience.version}` : "未上传" },
    { label: "iOS / Android 真机与胶囊留白", done: Boolean(qa.iosTested && qa.androidTested && qa.coldStartOk && qa.capsuleSafeOk), detail: [qa.iosTested ? "iOS✓" : "iOS待测", qa.androidTested ? "Android✓" : "Android待测", qa.capsuleSafeOk ? "胶囊留白✓" : "留白待核"].join(" · ") },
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
    { label: "微信线上发布", done: releaseStatus === "live" || releaseStatus === "gray", detail: entry.wechat.release?.version ? `v${entry.wechat.release.version} (${releaseStatus === "gray" ? "灰度中" : "已上线"})` : "尚未发布微信线上版" },
    { label: "GitHub Pages 公开试玩", done: Boolean(entry.local.githubPagesUrl), detail: entry.local.githubPagesUrl || "未发布网页试玩" },
  ];

  const analytics = entry.wechat.analytics;
  const iterChecklist = [
    { label: "微信日趋势与留存同步", done: Boolean(analytics?.fetchedAt), detail: analytics?.refDate ? `${analytics.refDate} · UV ${analytics.visitUv ?? 0}${analytics.retainD1 !== undefined ? ` · 次留 ${analytics.retainD1}%` : ""}` : "待同步微信运营数据" },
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
      const bytes = await readFile(this.qrFilePath(gameId));
      if (!bytes.length) return undefined;
      return `data:image/png;base64,${bytes.toString("base64")}`;
    } catch {
      return undefined;
    }
  }

  private appendTimeline(entry: GameCenterEntry, event: Omit<GameTimelineEvent, "id">) {
    entry.timeline.unshift({ ...event, id: randomUUID() });
    if (entry.timeline.length > MAX_TIMELINE) {
      entry.timeline = entry.timeline.slice(0, MAX_TIMELINE);
    }
  }

  private projectStats(projectId?: string) {
    if (!projectId) return { todosPending: 0, todosRunning: 0, todosDone: 0, sourcesCount: 0 };
    let todosPending = 0, todosRunning = 0, todosDone = 0;
    for (const t of this.w.s.todos) {
      if (t.projectId !== projectId) continue;
      if (t.state === "pending" || t.state === "tracking") todosPending++;
      else if (t.state === "running") todosRunning++;
      else if (t.state === "done") todosDone++;
    }
    const lib = this.w.s.gameLibraries?.find(l => l.projectId === projectId);
    return { todosPending, todosRunning, todosDone, sourcesCount: lib?.sources.length ?? 0 };
  }

  private async inspectGameDir(gameDir: string, projectId?: string): Promise<{
    title?: string;
    template?: GameTemplateKind;
    dimension?: "2d" | "3d";
    orientation?: "portrait" | "landscape";
    appid?: string;
    local: GameCenterLocalFacts;
  }> {
    const stats = this.projectStats(projectId);
    const info = await lstat(gameDir).catch(() => null);
    if (!info || !info.isDirectory()) {
      return { local: { ...emptyLocalFacts(), ...stats, lastScannedAt: Date.now() } };
    }

    const eng = await loadStudioEngine(this.w.packageRoot);
    let title: string | undefined;
    let template: GameTemplateKind | undefined;
    let dimension: "2d" | "3d" | undefined;
    let orientation: "portrait" | "landscape" | undefined;
    let local: GameCenterLocalFacts = { ...emptyLocalFacts(), exists: true, ...stats, lastScannedAt: Date.now() };

    try {
      const studioState = await eng.operations.readState(gameDir);
      title = studioState.title;
      template = studioState.template === "voxel" ? "voxel" : "collector";
      dimension = studioState.template === "voxel" ? "3d" : "2d";
      orientation = studioState.orientation === "landscape" ? "landscape" : "portrait";
      const slotEntries = Object.values<any>(studioState.slots ?? {});
      const slotsCustomized = slotEntries.filter(s => s?.record && s.record.source !== "template").length;
      local = {
        ...local,
        exists: true,
        built: Boolean(studioState.build),
        buildId: studioState.build?.buildId,
        buildBytes: studioState.build?.bytes,
        builtAt: studioState.build?.builtAt,
        versionsCount: Array.isArray(studioState.versions) ? studioState.versions.length : 0,
        latestVersionNote: studioState.versions?.[0]?.note,
        wxExported: Boolean(studioState.wxExported),
        slotsTotal: slotEntries.length,
        slotsCustomized,
        shareUrl: studioState.share?.url,
        shareExpiresAt: studioState.share?.expiresAt,
        githubPagesUrl: studioState.published?.siteUrl || studioState.published?.url,
        githubRepo: studioState.published?.repo,
        githubPublishedAt: studioState.published?.publishedAt,
      };
    } catch {
      try {
        const rawGame = JSON.parse((await readFile(join(gameDir, "game.json"), "utf8")).replace(/^\uFEFF/, ""));
        if (rawGame && typeof rawGame === "object") {
          template = "native";
          dimension = "2d";
          orientation = rawGame.deviceOrientation === "landscape" ? "landscape" : "portrait";
        }
      } catch { /* ignore */ }
    }

    const wxCfg = await readLocalWechatProjectConfig(gameDir);
    if (!title && wxCfg?.projectname) title = wxCfg.projectname;

    if (local.wxExported || template === "native") {
      try {
        const preflight = await preflightWechat(gameDir);
        local.wxPackageBytes = preflight.bytes;
        local.preflightVerdict = preflight.verdict;
        const passCount = preflight.checks.filter(c => c.status === "pass").length;
        local.preflightSummary = `${preflight.verdict === "pass" ? "通过" : preflight.verdict === "warn" ? "需留意" : "未通过"} (${passCount}/${preflight.checks.length})`;
      } catch { /* ignore */ }
    }

    return { title, template, dimension, orientation, appid: wxCfg?.appid, local };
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
    const project = input.projectId
      ? this.w.s.projects.find(p => p.id === input.projectId && !p.controller)
      : this.w.s.projects.find(p => !p.controller && p.target.kind === "local" && isContained(resolve(p.target.path), realDir));
    const localTargetPath = project?.target.kind === "local" ? project.target.path : input.projectPath;
    const projectRoot = localTargetPath
      ? await realpath(localTargetPath).catch(() => resolve(localTargetPath))
      : undefined;
    const relPath = projectRoot && isContained(projectRoot, realDir) ? normalizeRel(projectRoot, realDir) : realDir;
    const inspected = await this.inspectGameDir(realDir, project?.id);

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
          designBrief: input.designBrief?.trim() || undefined,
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
        entry.local = {
          ...inspected.local,
          playtestPassed: entry.local.playtestPassed,
          playtestAt: entry.local.playtestAt,
          playtestFpsAvg: entry.local.playtestFpsAvg,
        };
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
                  ? `上传微信体验版 v${input.version ?? ""}`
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

  async scanWorkspaceGames(projectId?: string): Promise<GameCenterEntry[]> {
    const eng = await loadStudioEngine(this.w.packageRoot);
    const projects = this.w.s.projects.filter(p => !p.controller && p.target.kind === "local" && (!projectId || p.id === projectId));
    const discovered: Array<{ project: typeof projects[number]; gameDir: string; relPath: string; inspected: Awaited<ReturnType<GameCenterService["inspectGameDir"]>> }> = [];

    for (const project of projects) {
      if (project.target.kind !== "local") continue;
      let realRoot: string;
      try {
        realRoot = await realpath(project.target.path);
      } catch {
        continue;
      }
      const seenDirs = new Set<string>();
      try {
        const scan = await eng.operations.listGames(realRoot);
        for (const g of scan.games ?? []) {
          const realGame = await realpath(g.project).catch(() => g.project);
          seenDirs.add(realGame.toLowerCase());
          discovered.push({
            project,
            gameDir: realGame,
            relPath: normalizeRel(realRoot, realGame),
            inspected: await this.inspectGameDir(realGame, project.id),
          });
        }
      } catch { /* ignore scan errors on unavailable folders */ }

      if (!seenDirs.has(realRoot.toLowerCase())) {
        try {
          const cfg = JSON.parse((await readFile(join(realRoot, "project.config.json"), "utf8")).replace(/^\uFEFF/, ""));
          const hasGameJs = Boolean(await lstat(join(realRoot, "game.js")).catch(() => null));
          const hasGameJson = Boolean(await lstat(join(realRoot, "game.json")).catch(() => null));
          if (cfg?.compileType === "game" && hasGameJs && hasGameJson) {
            discovered.push({
              project,
              gameDir: realRoot,
              relPath: ".",
              inspected: await this.inspectGameDir(realRoot, project.id),
            });
          }
        } catch { /* not a native mini-game root */ }
      }
    }

    const existingSnapshot = this.ensureState().games.map(g => ({ id: g.id, absolutePath: g.absolutePath, projectId: g.projectId }));
    const refreshedExisting = new Map<string, Awaited<ReturnType<GameCenterService["inspectGameDir"]>>>();
    for (const item of existingSnapshot) {
      if (item.absolutePath && !discovered.some(d => d.gameDir.toLowerCase() === item.absolutePath!.toLowerCase())) {
        refreshedExisting.set(item.id, await this.inspectGameDir(item.absolutePath, item.projectId));
      }
    }

    return this.w.serial(async () => {
      const state = this.ensureState();
      const now = Date.now();
      for (const item of discovered) {
        let entry = this.findEntry(state.games, {
          absolutePath: item.gameDir,
          projectId: item.project.id,
          gamePath: item.relPath,
        });
        if (!entry) {
          entry = {
            id: randomUUID(),
            projectId: item.project.id,
            projectName: item.project.name,
            gamePath: item.relPath,
            absolutePath: item.gameDir,
            title: item.inspected.title || item.project.name,
            template: item.inspected.template ?? "collector",
            dimension: item.inspected.dimension ?? "2d",
            orientation: item.inspected.orientation ?? "portrait",
            stage: "design",
            stageMode: "auto",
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
            detail: `${item.project.name} · ${item.relPath}`,
            source: "studio",
          });
          state.games.unshift(entry);
        } else {
          entry.projectId = item.project.id;
          entry.projectName = item.project.name;
          entry.gamePath = item.relPath;
          entry.absolutePath = item.gameDir;
          if (item.inspected.title) entry.title = item.inspected.title;
          if (item.inspected.template) entry.template = item.inspected.template;
          if (item.inspected.dimension) entry.dimension = item.inspected.dimension;
          if (item.inspected.orientation) entry.orientation = item.inspected.orientation;
          entry.local = {
            ...item.inspected.local,
            playtestPassed: entry.local.playtestPassed,
            playtestAt: entry.local.playtestAt,
            playtestFpsAvg: entry.local.playtestFpsAvg,
          };
          if (item.inspected.appid && (!entry.wechat.appid || (entry.wechat.appid === "touristappid" && isOfficialWechatAppId(item.inspected.appid)))) {
            entry.wechat.appid = item.inspected.appid;
          }
          entry.stage = inferLifecycleStage(entry);
          entry.updatedAt = now;
        }
      }

      for (const entry of state.games) {
        const refreshed = refreshedExisting.get(entry.id);
        if (refreshed) {
          entry.local = {
            ...refreshed.local,
            playtestPassed: entry.local.playtestPassed,
            playtestAt: entry.local.playtestAt,
            playtestFpsAvg: entry.local.playtestFpsAvg,
          };
          entry.stage = inferLifecycleStage(entry);
        } else if (!entry.absolutePath) {
          const stats = this.projectStats(entry.projectId);
          entry.local = { ...entry.local, ...stats };
        }
      }

      await this.w.store.save();
      return structuredClone(state.games);
    });
  }

  async listViewEntries(): Promise<{ games: GameCenterViewEntry[]; sync: GameCenterSyncConfig }> {
    const state = this.ensureState();
    const snapshot = structuredClone(state.games);
    const views = await Promise.all(snapshot.map(async entry => {
      const stats = this.projectStats(entry.projectId);
      entry.local = { ...entry.local, ...stats };
      const [creds, coverPreview, qrCodePreview] = await Promise.all([
        readWechatCredentials(this.w.credentialEntry, entry.id),
        entry.absolutePath ? resolveCoverDataUrl(entry.absolutePath) : Promise.resolve(undefined),
        entry.wechat.experience?.qrCodeAvailable ? this.readQrDataUrl(entry.id) : Promise.resolve(undefined),
      ]);
      return {
        ...entry,
        coverPreview,
        qrCodePreview,
        hasSecret: Boolean(creds.appSecret),
        hasAuthorizerToken: Boolean(creds.authorizerToken),
        hasCustomToken: Boolean(creds.customToken),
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
    const project = input.projectId ? this.w.s.projects.find(p => p.id === input.projectId && !p.controller) : undefined;
    if (input.projectId && !project) throw new Error("所选本地项目不存在");
    let absPath: string | undefined;
    let relPath = input.gamePath?.trim() || "";
    if (project?.target.kind === "local" && relPath) {
      const realRoot = await realpath(project.target.path);
      const candidate = resolve(realRoot, relPath);
      if (!isContained(realRoot, candidate)) throw new Error("游戏目录超出了当前已关联项目");
      absPath = await realpath(candidate).catch(() => candidate);
      relPath = normalizeRel(realRoot, absPath);
    }
    const inspected = absPath ? await this.inspectGameDir(absPath, project?.id) : undefined;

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
        projectName: project?.name,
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
        local: inspected?.local ?? { ...emptyLocalFacts(), ...this.projectStats(project?.id) },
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
          version: input.audit.version ?? entry.wechat.audit?.version ?? entry.currentVersion,
          status: input.audit.status,
          reason: input.audit.reason,
          submittedAt: entry.wechat.audit?.submittedAt ?? now,
          checkedAt: now,
          source: "manual",
        };
      }
      if (input.release) {
        entry.wechat.release = {
          version: input.release.version ?? entry.wechat.release?.version ?? entry.currentVersion,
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

    if (
      input.appSecret !== undefined ||
      input.authorizerToken !== undefined ||
      input.customToken !== undefined ||
      input.clearSecret ||
      input.clearAuthorizerToken ||
      input.clearCustomToken
    ) {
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

    const creds = await readWechatCredentials(this.w.credentialEntry, gameId);
    const eng = await loadStudioEngine(this.w.packageRoot);
    const wechatCliAvailable = Boolean(eng.wechat.findWechatCli());
    const inspected = snapshot.absolutePath ? await this.inspectGameDir(snapshot.absolutePath, snapshot.projectId) : undefined;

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

    if (result.qrCodePng?.length) {
      await mkdir(join(this.w.store.root, "game-center"), { recursive: true, mode: 0o700 });
      await writeFile(this.qrFilePath(gameId), result.qrCodePng, { mode: 0o600 });
    }

    return this.w.serial(async () => {
      const target = this.ensureState().games.find(g => g.id === gameId);
      if (!target) throw new Error("找不到指定的游戏记录");
      if (inspected) {
        target.local = {
          ...inspected.local,
          playtestPassed: target.local.playtestPassed,
          playtestAt: target.local.playtestAt,
          playtestFpsAvg: target.local.playtestFpsAvg,
        };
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
