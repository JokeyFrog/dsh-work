import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity, AlertCircle, CheckCircle2, Clock, ExternalLink,
  FolderPlus, Gamepad2, LayoutGrid, Plus, RefreshCw, Search,
  Settings2, ShieldCheck, Sparkles, Trash2,
} from "lucide-react";
import type {
  GameCenterSyncConfig,
  GameCenterViewEntry,
  GameLifecycleStage,
  WechatAuditStatus,
} from "../src/game-center-types.js";
import { Modal } from "./modal.js";
import { BindLocalProjectModal, formatBytes, type StudioSection } from "./studio-shared.js";
import { api } from "./ui.js";
import "./game-studio.css";

type LocalProjectOption = { id: string; name: string; path: string };
type CenterEnv = { wechatCli: boolean; gh: boolean; ghLogin: string | null };
type GamesResponse = {
  games: GameCenterViewEntry[];
  sync: GameCenterSyncConfig;
  projects: LocalProjectOption[];
  env: CenterEnv;
};

const STAGES: Array<{ id: GameLifecycleStage; label: string; hint: string }> = [
  { id: "ideation", label: "立项调研", hint: "灵感来源与变现评估" },
  { id: "design", label: "原型设计", hint: "玩法规则与规格槽位" },
  { id: "developing", label: "开发制作", hint: "代码构建与微信导出" },
  { id: "testing", label: "测试验收", hint: "试玩预检与真机体验" },
  { id: "review", label: "合规提审", hint: "备案资质与微信审核" },
  { id: "released", label: "发布上线", hint: "灰度全量与公开试玩" },
  { id: "iterating", label: "运营迭代", hint: "留存数据与版本迭代" },
  { id: "archived", label: "下架归档", hint: "暂停运营与复盘归档" },
];

const STAGE_LABEL: Record<GameLifecycleStage, string> = {
  ideation: "立项调研",
  design: "原型设计",
  developing: "开发制作",
  testing: "测试验收",
  review: "合规提审",
  released: "发布上线",
  iterating: "运营迭代",
  archived: "下架归档",
};

const AUDIT_LABEL: Record<WechatAuditStatus, string> = {
  none: "未提审",
  pending: "审核中",
  approved: "审核通过",
  rejected: "审核被驳回",
  withdrawn: "已撤回",
  delayed: "审核延后",
};

const SOURCE_LABEL: Record<string, string> = {
  studio: "工坊",
  "wechat-api": "微信API",
  "wechat-cli": "微信CLI",
  "custom-endpoint": "状态网关",
  agent: "Agent",
  user: "人工",
};

function formatTime(ts?: number | string) {
  if (!ts) return "—";
  const ms = typeof ts === "string" ? Date.parse(ts) : ts;
  if (!Number.isFinite(ms)) return "—";
  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(ms);
}

function syncStatusText(game: GameCenterViewEntry) {
  const s = game.wechat.lastSyncStatus;
  if (s === "ok") return "已同步";
  if (s === "partial") return "部分同步";
  if (s === "error") return "同步异常";
  if (s === "unconfigured") return "仅本地";
  return "待同步";
}

export function GameCenterPage({
  projectId,
  onSelectProject,
  onNavigate,
}: {
  projectId?: string;
  onSelectProject: (id: string | undefined) => void;
  onNavigate: (view: StudioSection, projectId?: string) => void;
  onOpenController?: () => void;
}) {
  const [data, setData] = useState<GamesResponse>();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");

  const [stageFilter, setStageFilter] = useState<"all" | GameLifecycleStage>("all");
  const [projectFilter, setProjectFilter] = useState<string>(projectId ?? "all");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string>("");
  const [focusedStage, setFocusedStage] = useState<GameLifecycleStage>("design");

  const [binding, setBinding] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [syncModalOpen, setSyncModalOpen] = useState(false);
  const [wechatModalOpen, setWechatModalOpen] = useState(false);
  const [manualStatusOpen, setManualStatusOpen] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<GameCenterViewEntry>();

  // Create game form
  const [createMode, setCreateMode] = useState<"studio" | "register">("studio");
  const [createProjectId, setCreateProjectId] = useState("");
  const [createPath, setCreatePath] = useState("my-game");
  const [createTitle, setCreateTitle] = useState("星灯奇旅");
  const [createTemplate, setCreateTemplate] = useState<"collector" | "voxel" | "native">("collector");
  const [createOrientation, setCreateOrientation] = useState<"portrait" | "landscape">("portrait");
  const [createMonetization, setCreateMonetization] = useState<"free" | "ads" | "iap">("free");
  const [createBrief, setCreateBrief] = useState("");
  const [createAppId, setCreateAppId] = useState("");

  // WeChat config form
  const [wxAppId, setWxAppId] = useState("");
  const [wxSecret, setWxSecret] = useState("");
  const [wxAuthToken, setWxAuthToken] = useState("");
  const [wxCustomUrl, setWxCustomUrl] = useState("");
  const [wxCustomToken, setWxCustomToken] = useState("");
  const [wxSyncEnabled, setWxSyncEnabled] = useState(true);
  const [wxInterval, setWxInterval] = useState(15);
  const [wxClearSecret, setWxClearSecret] = useState(false);

  // Global sync settings form
  const [globalSyncEnabled, setGlobalSyncEnabled] = useState(true);
  const [globalSyncInterval, setGlobalSyncInterval] = useState(15);

  // QA, Compliance, Audit & Release modal form
  const [qaIos, setQaIos] = useState(false);
  const [qaAndroid, setQaAndroid] = useState(false);
  const [qaColdStart, setQaColdStart] = useState(false);
  const [qaCapsule, setQaCapsule] = useState(false);
  const [compIcp, setCompIcp] = useState("");
  const [compPrivacy, setCompPrivacy] = useState(false);
  const [compCopyright, setCompCopyright] = useState(false);
  const [compAntiAddiction, setCompAntiAddiction] = useState(false);
  const [compAge, setCompAge] = useState<"none" | "8+" | "12+" | "16+">("none");
  const [compMonetization, setCompMonetization] = useState<"free" | "ads" | "iap">("free");
  const [manualAuditStatus, setManualAuditStatus] = useState<WechatAuditStatus>("none");
  const [manualAuditVersion, setManualAuditVersion] = useState("");
  const [manualAuditId, setManualAuditId] = useState("");
  const [manualAuditReason, setManualAuditReason] = useState("");
  const [manualReleaseStatus, setManualReleaseStatus] = useState<"unreleased" | "live" | "gray" | "offline">("unreleased");
  const [manualReleaseVersion, setManualReleaseVersion] = useState("");

  // Inline edits
  const [briefDraft, setBriefDraft] = useState("");
  const [noteDraft, setNoteDraft] = useState("");

  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  useEffect(() => {
    if (projectId) setProjectFilter(projectId);
  }, [projectId]);

  const loadGames = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await api<GamesResponse>("game-center/games");
      if (!alive.current) return;
      setData(res);
      setError("");
      setGlobalSyncEnabled(res.sync.enabled);
      setGlobalSyncInterval(res.sync.intervalMinutes);
      setCreateProjectId(prev => (prev && res.projects.some(p => p.id === prev)) ? prev : (res.projects[0]?.id ?? ""));
      setSelectedId(prev => (prev && res.games.some(g => g.id === prev)) ? prev : (res.games[0]?.id ?? ""));
    } catch (e) {
      if (alive.current && !silent) setError(e instanceof Error ? e.message : "无法读取游戏中心数据");
    } finally {
      if (alive.current && !silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadGames();
    const timer = setInterval(() => {
      if (document.visibilityState !== "hidden") void loadGames(true);
    }, 30_000);
    return () => clearInterval(timer);
  }, [loadGames]);

  const games = data?.games ?? [];
  const projects = data?.projects ?? [];

  const filteredGames = useMemo(() => {
    const q = query.trim().toLowerCase();
    return games.filter(g => {
      if (stageFilter !== "all" && g.stage !== stageFilter) return false;
      if (projectFilter !== "all" && g.projectId !== projectFilter) return false;
      if (!q) return true;
      return [g.title, g.gamePath, g.projectName, g.wechat.appid, g.designBrief]
        .some(v => String(v ?? "").toLowerCase().includes(q));
    });
  }, [games, stageFilter, projectFilter, query]);

  const selected = useMemo(
    () => filteredGames.find(g => g.id === selectedId) ?? filteredGames[0] ?? games.find(g => g.id === selectedId) ?? games[0],
    [filteredGames, games, selectedId],
  );

  useEffect(() => {
    if (!selected) return;
    setBriefDraft(selected.designBrief ?? "");
    setFocusedStage(selected.stage);
  }, [selected?.id, selected?.stage, selected?.designBrief]);

  const runAction = async (tag: string, fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(tag);
    setError("");
    setStatus("");
    try {
      await fn();
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : "操作失败，请重试。");
    } finally {
      if (alive.current) setBusy("");
    }
  };

  const openWechatModal = (game: GameCenterViewEntry) => {
    setWxAppId(game.wechat.appid ?? "");
    setWxSecret("");
    setWxAuthToken("");
    setWxCustomUrl(game.wechat.customStatusUrl ?? "");
    setWxCustomToken("");
    setWxSyncEnabled(game.wechat.syncEnabled);
    setWxInterval(game.wechat.syncIntervalMinutes || 15);
    setWxClearSecret(false);
    setWechatModalOpen(true);
  };

  const openManualStatusModal = (game: GameCenterViewEntry) => {
    setQaIos(Boolean(game.qa?.iosTested));
    setQaAndroid(Boolean(game.qa?.androidTested));
    setQaColdStart(Boolean(game.qa?.coldStartOk));
    setQaCapsule(Boolean(game.qa?.capsuleSafeOk));
    setCompIcp(game.compliance?.icpNumber ?? "");
    setCompPrivacy(Boolean(game.compliance?.privacyChecked));
    setCompCopyright(Boolean(game.compliance?.copyrightChecked));
    setCompAntiAddiction(Boolean(game.compliance?.antiAddictionChecked));
    setCompAge(game.compliance?.ageRating ?? "none");
    setCompMonetization(game.compliance?.monetization ?? "free");
    setManualAuditStatus(game.wechat.audit?.status ?? "none");
    setManualAuditVersion(game.wechat.audit?.version ?? game.currentVersion ?? game.wechat.devUpload?.version ?? "1.0.0");
    setManualAuditId(game.wechat.audit?.auditId ?? "");
    setManualAuditReason(game.wechat.audit?.reason ?? "");
    setManualReleaseStatus(game.wechat.release?.status ?? "unreleased");
    setManualReleaseVersion(game.wechat.release?.version ?? game.currentVersion ?? "1.0.0");
    setManualStatusOpen(true);
  };

  const stageCounts = useMemo(() => {
    const counts: Record<GameLifecycleStage, number> = {
      ideation: 0, design: 0, developing: 0, testing: 0,
      review: 0, released: 0, iterating: 0, archived: 0,
    };
    for (const g of games) counts[g.stage]++;
    return counts;
  }, [games]);

  const wechatConnectedCount = games.filter(g => g.hasSecret || g.hasAuthorizerToken || Boolean(g.wechat.customStatusUrl)).length;
  const focusedSummary = selected?.stages.find(s => s.stage === focusedStage) ?? selected?.stages[0];

  return <div className="game-studio gc-page">
    <header className="studio-top">
      <div className="studio-identity">
        <span className="studio-mark"><LayoutGrid size={24} strokeWidth={1.6} aria-hidden="true" /></span>
        <div>
          <h2>游戏中心</h2>
          <p>全生命周期总览：立项调研 → 原型设计 → 开发制作 → 测试验收 → 合规提审 → 发布上线 → 运营迭代 → 下架归档</p>
        </div>
      </div>
      <div className="studio-buttons">
        <button className="primary" disabled={!!busy} onClick={() => setCreateOpen(true)}>
          <Plus size={15} aria-hidden="true" />新建游戏
        </button>
        <button disabled={!!busy} onClick={() => void runAction("scan", async () => {
          const res = await api<GamesResponse>("game-center/scan", {});
          if (alive.current) {
            setData(res);
            setStatus(`已扫描工作区，当前共收录 ${res.games.length} 款游戏。`);
          }
        })}>
          <RefreshCw size={14} aria-hidden="true" />{busy === "scan" ? "扫描中…" : "扫描工作区"}
        </button>
        <button disabled={!!busy || !games.length} onClick={() => void runAction("sync-all", async () => {
          const res = await api<GamesResponse & { synced: number; errors: number }>("game-center/sync", {});
          if (alive.current) {
            setData(res);
            setStatus(`已同步 ${res.synced} 款游戏${res.errors ? `（${res.errors} 款存在提示或异常）` : ""}。`);
          }
        })}>
          <Activity size={14} aria-hidden="true" />{busy === "sync-all" ? "同步中…" : "立即同步微信"}
        </button>
        <button disabled={!!busy} onClick={() => setSyncModalOpen(true)}>
          <Clock size={14} aria-hidden="true" />
          {data?.sync.enabled ? `定时同步 · ${data.sync.intervalMinutes}分钟` : "定时同步 · 已暂停"}
        </button>
        {!projects.length && (
          <button onClick={() => setBinding(true)}>
            <FolderPlus size={14} aria-hidden="true" />绑定本地项目
          </button>
        )}
      </div>
    </header>

    {error && <div className="studio-warning" role="alert"><strong>操作未完成</strong><p>{error}</p></div>}
    {status && <p className="studio-feedback" role="status">{status}</p>}

    <section className="gc-kpis" aria-label="游戏中心概览">
      <article className="gc-kpi">
        <span>全部游戏</span>
        <b>{games.length} <small>款</small></b>
        <small className="studio-muted">活跃 {games.length - stageCounts.archived} · 归档 {stageCounts.archived}</small>
      </article>
      <article className="gc-kpi">
        <span>立项与研发</span>
        <b>{stageCounts.ideation + stageCounts.design + stageCounts.developing + stageCounts.testing} <small>款</small></b>
        <small className="studio-muted">调研 {stageCounts.ideation} · 设计 {stageCounts.design} · 开发 {stageCounts.developing} · 验收 {stageCounts.testing}</small>
      </article>
      <article className="gc-kpi">
        <span>提审与上线</span>
        <b>{stageCounts.review + stageCounts.released + stageCounts.iterating} <small>款</small></b>
        <small className="studio-muted">提审 {stageCounts.review} · 上线 {stageCounts.released} · 迭代 {stageCounts.iterating}</small>
      </article>
      <article className="gc-kpi">
        <span>微信小游戏打通</span>
        <b>{wechatConnectedCount} <small>/ {games.length} 款</small></b>
        <small className="studio-muted">最近同步 {formatTime(data?.sync.lastRunAt)}</small>
      </article>
    </section>

    <section className="gc-toolbar" aria-label="筛选与搜索">
      <div className="studio-pills" role="group" aria-label="生命周期筛选">
        <button className={stageFilter === "all" ? "active" : ""} onClick={() => setStageFilter("all")}>
          全部 ({games.length})
        </button>
        {STAGES.map(st => (
          <button key={st.id} className={stageFilter === st.id ? "active" : ""} onClick={() => setStageFilter(st.id)}>
            {st.label} ({stageCounts[st.id]})
          </button>
        ))}
      </div>
      <div className="gc-toolbar-right">
        {projects.length > 0 && (
          <select aria-label="按项目筛选" value={projectFilter} onChange={e => setProjectFilter(e.target.value)}>
            <option value="all">全部项目</option>
            {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        )}
        <label className="studio-search">
          <Search size={15} aria-hidden="true" />
          <input
            aria-label="搜索游戏"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="搜索游戏名、AppID 或路径…"
          />
        </label>
      </div>
    </section>

    {loading && !data ? (
      <p role="status" className="studio-note">正在读取游戏中心…</p>
    ) : !games.length ? (
      <section className="studio-welcome">
        <Gamepad2 size={30} aria-hidden="true" />
        <h2>还没有收录的游戏</h2>
        <p>在工作台新建游戏会自动添加到这里；也可以扫描已绑定的本地项目，或直接登记一款立项调研中的微信小游戏。</p>
        <div className="studio-buttons">
          <button className="primary" onClick={() => setCreateOpen(true)}><Plus size={15} aria-hidden="true" />新建游戏</button>
          {projects.length > 0 ? (
            <button onClick={() => void runAction("scan", async () => {
              const res = await api<GamesResponse>("game-center/scan", {});
              if (alive.current) setData(res);
            })}><RefreshCw size={14} aria-hidden="true" />扫描工作区</button>
          ) : (
            <button onClick={() => setBinding(true)}><FolderPlus size={14} aria-hidden="true" />绑定本地项目</button>
          )}
        </div>
      </section>
    ) : (
      <div className="gc-layout">
        <section className="gc-list" aria-label="游戏列表">
          {!filteredGames.length ? (
            <div className="studio-blank">
              <h3>没有匹配的游戏</h3>
              <p>调整生命周期筛选或搜索关键词。</p>
              <button onClick={() => { setStageFilter("all"); setProjectFilter("all"); setQuery(""); }}>清除筛选</button>
            </div>
          ) : filteredGames.map(g => {
            const isSelected = selected?.id === g.id;
            const auditStatus = g.wechat.audit?.status ?? "none";
            const stageIdx = STAGES.findIndex(s => s.id === g.stage) + 1;
            const totalChecks = g.stages.reduce((n, s) => n + s.checklist.length, 0);
            const doneChecks = g.stages.reduce((n, s) => n + s.checklist.filter(c => c.done).length, 0);
            return (
              <article key={g.id} className={"gc-card" + (isSelected ? " selected" : "")}>
                <button
                  type="button"
                  className="gc-card-trigger"
                  aria-current={isSelected ? "true" : undefined}
                  onClick={() => setSelectedId(g.id)}
                >
                  <div className="gc-card-head">
                    <div className="gc-thumb">
                      {g.coverPreview
                        ? <img src={g.coverPreview} alt="" />
                        : <span>{g.template === "native" ? "原生" : g.dimension.toUpperCase()}</span>}
                    </div>
                    <div className="gc-card-title">
                      <div className="gc-title-row">
                        <strong>《{g.title}》</strong>
                        <span className={"gc-stage-pill stage-" + g.stage + (auditStatus === "rejected" && g.stage === "review" ? " blocked" : "")}>
                          {STAGE_LABEL[g.stage]}
                        </span>
                      </div>
                      <p className="studio-muted">
                        {g.projectName ? `${g.projectName} · ` : ""}{g.gamePath} · {g.orientation === "landscape" ? "横屏" : "竖屏"}
                      </p>
                    </div>
                  </div>

                  <div className="gc-progress-wrap" aria-label={`生命周期进度 ${stageIdx}/8`}>
                    <div className="gc-progress-track">
                      {g.stages.map(st => (
                        <span key={st.stage} title={`${st.label}：${st.summary}`} className={"gc-progress-seg " + st.status} />
                      ))}
                    </div>
                    <small className="studio-muted">第 {stageIdx}/8 阶段 · 核对 {doneChecks}/{totalChecks} 项</small>
                  </div>

                  <div className="gc-card-metrics">
                    <span>AppID: {g.wechat.appid || "未绑定"}</span>
                    <span>构建: {g.local.built ? (g.local.buildId ?? "已构建") : "待构建"}</span>
                    <span>审核: {AUDIT_LABEL[auditStatus]}</span>
                    <span>线上: {g.wechat.release?.version ? `v${g.wechat.release.version}` : "未发布"}</span>
                    {g.wechat.analytics?.visitUv !== undefined && <span>日UV: {g.wechat.analytics.visitUv}</span>}
                    <span>微信: {syncStatusText(g)}</span>
                  </div>
                </button>
              </article>
            );
          })}
        </section>

        {selected && (
          <section className="gc-detail studio-sheet" aria-label={`游戏详情：${selected.title}`}>
            <header className="studio-section-head">
              <div>
                <h2><Gamepad2 size={19} aria-hidden="true" />《{selected.title}》</h2>
                <p>
                  {selected.projectName ? `${selected.projectName} · ` : ""}{selected.gamePath}
                  {" · "}{selected.template === "voxel" ? "3D 体素" : selected.template === "collector" ? "2D 收集" : "原生小游戏"}
                  {" · "}{selected.orientation === "landscape" ? "横屏" : "竖屏"}
                  {selected.wechat.appid ? ` · ${selected.wechat.appid}` : ""}
                </p>
              </div>
              <div className="studio-buttons">
                {selected.projectId && (
                  <>
                    <button onClick={() => onNavigate("studio", selected.projectId)}>进入工坊</button>
                    <button onClick={() => onNavigate("research", selected.projectId)}>灵感素材</button>
                    <button onClick={() => onNavigate("publish", selected.projectId)}>预览发布</button>
                    <button onClick={() => onNavigate("todos", selected.projectId)}>开发待办</button>
                  </>
                )}
                <button className="primary" disabled={!!busy} onClick={() => void runAction("sync-one", async () => {
                  await api("game-center/sync", { gameId: selected.id });
                  await loadGames(true);
                  if (alive.current) setStatus(`已同步《${selected.title}》最新状态。`);
                })}>
                  <RefreshCw size={14} aria-hidden="true" />{busy === "sync-one" ? "同步中…" : "同步微信"}
                </button>
              </div>
            </header>

            <div className="gc-pipeline-bar">
              <div className="studio-pipeline" role="group" aria-label="切换生命周期阶段">
                {STAGES.map(st => (
                  <button
                    key={st.id}
                    className={"studio-stage" + (selected.stage === st.id ? " active" : "")}
                    disabled={!!busy}
                    onClick={() => void runAction("stage-" + st.id, async () => {
                      const res = await api<GamesResponse>("game-center/update", {
                        gameId: selected.id, stage: st.id, stageMode: "manual",
                      });
                      if (alive.current) { setData(res); setStatus(`已将《${selected.title}》阶段设为「${st.label}」。`); }
                    })}
                  >
                    {st.label}
                  </button>
                ))}
              </div>
              <div className="studio-buttons">
                <button
                  disabled={!!busy || selected.stageMode === "auto"}
                  onClick={() => void runAction("stage-auto", async () => {
                    const res = await api<GamesResponse>("game-center/update", {
                      gameId: selected.id, stageMode: "auto",
                    });
                    if (alive.current) { setData(res); setStatus("已恢复按工程与微信状态自动推进阶段。"); }
                  })}
                >
                  {selected.stageMode === "auto" ? "自动推进中" : "恢复自动推进"}
                </button>
                <button onClick={() => openManualStatusModal(selected)}>真机与合规登记</button>
              </div>
            </div>

            <div className="gc-stage-matrix" role="group" aria-label="八阶段生命周期总览">
              {selected.stages.map(st => {
                const doneCount = st.checklist.filter(c => c.done).length;
                const isFocused = focusedStage === st.stage;
                return (
                  <button
                    type="button"
                    key={st.stage}
                    className={"gc-matrix-cell status-" + st.status + (isFocused ? " focused" : "")}
                    aria-pressed={isFocused}
                    onClick={() => setFocusedStage(st.stage)}
                  >
                    <div className="gc-matrix-head">
                      <strong>{st.label}</strong>
                      <span className={"studio-status " + (st.status === "done" ? "pass" : st.status === "blocked" ? "fail" : st.status === "active" ? "warn" : "")}>
                        {doneCount}/{st.checklist.length}
                      </span>
                    </div>
                    <small>{st.summary}</small>
                  </button>
                );
              })}
            </div>

            {focusedSummary && (
              <section className="studio-card gc-focused-stage" aria-label={`阶段详情：${focusedSummary.label}`}>
                <header className="studio-section-head">
                  <div>
                    <h3>{focusedSummary.label} · 核对清单</h3>
                    <p>{focusedSummary.summary}</p>
                  </div>
                  <span className={"studio-status " + (focusedSummary.status === "done" ? "pass" : focusedSummary.status === "blocked" ? "fail" : focusedSummary.status === "active" ? "warn" : "")}>
                    {focusedSummary.status === "done" ? "已完成" : focusedSummary.status === "active" ? "当前阶段" : focusedSummary.status === "blocked" ? "需处理" : "待进入"}
                  </span>
                </header>
                <ul className="gc-checklist">
                  {focusedSummary.checklist.map((item, idx) => (
                    <li key={idx}>
                      {item.done
                        ? <CheckCircle2 size={14} className="gc-check-done" aria-hidden="true" />
                        : <span className="gc-check-dot" aria-hidden="true" />}
                      <div>
                        <b>{item.label}</b>
                        {item.detail && <span>{item.detail}</span>}
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <div className="gc-detail-columns">
              <section className="studio-card">
                <header className="studio-section-head">
                  <div>
                    <h3><ShieldCheck size={16} aria-hidden="true" />微信小游戏实时状态</h3>
                    <p>最近同步：{formatTime(selected.wechat.lastSyncAt)} · {syncStatusText(selected)}</p>
                  </div>
                  <button onClick={() => openWechatModal(selected)}>
                    <Settings2 size={14} aria-hidden="true" />配置微信接入
                  </button>
                </header>

                <dl className="gc-facts">
                  <div><dt>AppID</dt><dd>{selected.wechat.appid || "未绑定"}</dd></div>
                  <div><dt>密钥凭据</dt><dd>{selected.hasSecret ? "AppSecret 已保存" : selected.hasAuthorizerToken ? "授权令牌已保存" : "未配置密钥"}</dd></div>
                  <div><dt>本地微信包</dt><dd>{selected.local.wxExported ? `${formatBytes(selected.local.wxPackageBytes ?? 0)} · ${selected.local.preflightSummary ?? "已导出"}` : "未导出"}</dd></div>
                  <div><dt>体验版</dt><dd>{selected.wechat.experience?.version ? `v${selected.wechat.experience.version}` : selected.wechat.devUpload ? `v${selected.wechat.devUpload.version} (${selected.wechat.devUpload.status === "uploaded" ? "已上传" : "待确认"})` : "暂无"}</dd></div>
                  <div><dt>审核状态</dt><dd>{AUDIT_LABEL[selected.wechat.audit?.status ?? "none"]}{selected.wechat.audit?.version ? ` · v${selected.wechat.audit.version}` : ""}</dd></div>
                  <div><dt>线上版本</dt><dd>{selected.wechat.release?.version ? `v${selected.wechat.release.version}` : "未发布"}</dd></div>
                  <div><dt>公开试玩</dt><dd>{selected.local.githubPagesUrl ? <a href={selected.local.githubPagesUrl} target="_blank" rel="noreferrer">GitHub Pages <ExternalLink size={12} aria-hidden="true" /></a> : "未发布"}</dd></div>
                  <div><dt>定时同步</dt><dd>{selected.wechat.syncEnabled ? `每 ${selected.wechat.syncIntervalMinutes} 分钟` : "已关闭"}</dd></div>
                </dl>

                {selected.qrCodePreview && (
                  <div className="gc-qr-box">
                    <img src={selected.qrCodePreview} alt="微信体验版二维码" />
                    <div>
                      <strong>微信体验版二维码</strong>
                      <p className="studio-muted">微信扫码即可在 iOS / Android 真机验证冷启动、重开与胶囊留白。</p>
                    </div>
                  </div>
                )}

                {selected.wechat.analytics && (
                  <div className="gc-analytics">
                    <strong>微信运营与留存概况（{selected.wechat.analytics.refDate ?? "最近"}）</strong>
                    <div className="gc-analytics-row">
                      <span>累计访问 {selected.wechat.analytics.visitTotal ?? 0}</span>
                      {selected.wechat.analytics.sessionCnt !== undefined && <span>打开次数 {selected.wechat.analytics.sessionCnt}</span>}
                      <span>访问人数 {selected.wechat.analytics.visitUv ?? 0}</span>
                      <span>新增用户 {selected.wechat.analytics.visitUvNew ?? 0}</span>
                      {selected.wechat.analytics.retainD1 !== undefined && <span>次日留存 {selected.wechat.analytics.retainD1}%</span>}
                      {selected.wechat.analytics.retainD7 !== undefined && <span>7日留存 {selected.wechat.analytics.retainD7}%</span>}
                      <span>人均停留 {selected.wechat.analytics.stayTimeUv ?? 0}s</span>
                      <span>分享人数 {selected.wechat.analytics.shareUv ?? 0}</span>
                    </div>
                  </div>
                )}

                {selected.wechat.lastSyncError && (
                  <p className="studio-muted" role="status">
                    <AlertCircle size={13} aria-hidden="true" /> {selected.wechat.lastSyncError}
                  </p>
                )}
              </section>

              <section className="studio-card">
                <header className="studio-section-head">
                  <div>
                    <h3><Sparkles size={16} aria-hidden="true" />设计定位与生命周期记录</h3>
                    <p>记录玩法目标、版本迭代备注与关键里程碑</p>
                  </div>
                  <button className="icon" aria-label="移除游戏记录" title="从游戏中心移除记录" onClick={() => setRemoveTarget(selected)}>
                    <Trash2 size={15} aria-hidden="true" />
                  </button>
                </header>

                <div className="gc-brief-box">
                  <label>
                    <span>设计简述 / 核心玩法</span>
                    <textarea
                      rows={2}
                      value={briefDraft}
                      onChange={e => setBriefDraft(e.target.value)}
                      placeholder="例如：单手竖屏收集躲避，30 秒一局，支持复活与皮肤解锁"
                    />
                  </label>
                  <div className="studio-buttons">
                    <button
                      disabled={!!busy || briefDraft.trim() === (selected.designBrief ?? "")}
                      onClick={() => void runAction("save-brief", async () => {
                        const res = await api<GamesResponse>("game-center/update", {
                          gameId: selected.id, designBrief: briefDraft.trim(),
                        });
                        if (alive.current) { setData(res); setStatus("已保存设计简述。"); }
                      })}
                    >
                      保存设计简述
                    </button>
                  </div>
                </div>

                <div className="studio-build-bar">
                  <input
                    aria-label="新增生命周期备注"
                    value={noteDraft}
                    onChange={e => setNoteDraft(e.target.value)}
                    placeholder="记录里程碑（如：完成首轮真机触控测试）"
                  />
                  <button
                    disabled={!!busy || !noteDraft.trim()}
                    onClick={() => void runAction("add-note", async () => {
                      const res = await api<GamesResponse>("game-center/update", {
                        gameId: selected.id, note: noteDraft.trim(),
                      });
                      if (alive.current) { setData(res); setNoteDraft(""); setStatus("已记录生命周期节点。"); }
                    })}
                  >
                    记录节点
                  </button>
                </div>

                <ul className="gc-timeline" aria-label="生命周期时间线">
                  {selected.timeline.slice(0, 12).map(ev => (
                    <li key={ev.id}>
                      <span className="gc-tl-badge">{STAGE_LABEL[ev.stage]}</span>
                      <div>
                        <b>{ev.title}</b>
                        {ev.detail && <p>{ev.detail}</p>}
                      </div>
                      <small>{SOURCE_LABEL[ev.source] ?? ev.source} · {formatTime(ev.at)}</small>
                    </li>
                  ))}
                </ul>
              </section>
            </div>
          </section>
        )}
      </div>
    )}

    {createOpen && (
      <Modal title="新建游戏" onClose={() => setCreateOpen(false)}>
        <form className="modal-body gc-modal-form" onSubmit={e => {
          e.preventDefault();
          void runAction("create-game", async () => {
            const res = await api<GamesResponse & { game?: GameCenterViewEntry }>("game-center/create", {
              mode: createMode,
              ...(createProjectId ? { projectId: createProjectId } : {}),
              ...(createPath.trim() ? { gamePath: createPath.trim() } : {}),
              title: createTitle.trim(),
              template: createMode === "studio" ? (createTemplate === "voxel" ? "voxel" : "collector") : "native",
              orientation: createOrientation,
              compliance: { monetization: createMonetization },
              ...(createBrief.trim() ? { designBrief: createBrief.trim() } : {}),
              ...(createAppId.trim() ? { appid: createAppId.trim() } : {}),
            });
            if (alive.current) {
              setData(res);
              if (res.game?.id) setSelectedId(res.game.id);
              setCreateOpen(false);
              setStatus(`已添加游戏《${createTitle.trim()}》到游戏中心。`);
            }
          });
        }}>
          <div className="studio-pills" role="group" aria-label="创建方式">
            <button type="button" className={createMode === "studio" ? "active" : ""} onClick={() => setCreateMode("studio")}>
              新建双端工程
            </button>
            <button type="button" className={createMode === "register" ? "active" : ""} onClick={() => setCreateMode("register")}>
              登记立项 / 原生小游戏
            </button>
          </div>

          <label>
            <span>游戏名称</span>
            <input required value={createTitle} onChange={e => setCreateTitle(e.target.value)} placeholder="例如：星灯奇旅" />
          </label>

          {projects.length > 0 ? (
            <label>
              <span>所属本地项目</span>
              <select value={createProjectId} onChange={e => setCreateProjectId(e.target.value)}>
                {createMode === "register" && <option value="">暂不绑定目录（仅立项调研）</option>}
                {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
          ) : createMode === "studio" ? (
            <p className="studio-note" role="status">
              尚未绑定本地项目，请先绑定本地项目或切换为「登记立项 / 原生小游戏」。
            </p>
          ) : null}

          {(createMode === "studio" || createProjectId) && (
            <label>
              <span>项目内子目录</span>
              <input
                required={createMode === "studio"}
                value={createPath}
                onChange={e => setCreatePath(e.target.value)}
                placeholder="例如：my-game 或 ."
              />
            </label>
          )}

          <div className="gc-form-row">
            {createMode === "studio" && (
              <label>
                <span>工程模板</span>
                <select value={createTemplate} onChange={e => setCreateTemplate(e.target.value as "collector" | "voxel")}>
                  <option value="collector">2D 收集躲避</option>
                  <option value="voxel">3D 体素</option>
                </select>
              </label>
            )}
            <label>
              <span>屏幕方向</span>
              <select value={createOrientation} onChange={e => setCreateOrientation(e.target.value as "portrait" | "landscape")}>
                <option value="portrait">竖屏</option>
                <option value="landscape">横屏</option>
              </select>
            </label>
            <label>
              <span>变现模式</span>
              <select value={createMonetization} onChange={e => setCreateMonetization(e.target.value as "free" | "ads" | "iap")}>
                <option value="free">纯免费 / 无内购</option>
                <option value="ads">激励视频广告</option>
                <option value="iap">内购（需版号）</option>
              </select>
            </label>
          </div>

          <label>
            <span>微信 AppID（可选）</span>
            <input value={createAppId} onChange={e => setCreateAppId(e.target.value)} placeholder="wx0123456789abcdef" />
          </label>

          <label>
            <span>设计简述（可选）</span>
            <textarea rows={2} value={createBrief} onChange={e => setCreateBrief(e.target.value)} placeholder="核心玩法、目标关卡与变现/分享设计" />
          </label>

          <div className="modal-actions">
            <button type="button" onClick={() => setCreateOpen(false)}>取消</button>
            <button type="submit" className="primary" disabled={!!busy || !createTitle.trim() || (createMode === "studio" && !createProjectId)}>
              {busy === "create-game" ? "创建中…" : "确认添加"}
            </button>
          </div>
        </form>
      </Modal>
    )}

    {wechatModalOpen && selected && (
      <Modal title={`微信小游戏接入 · ${selected.title}`} onClose={() => setWechatModalOpen(false)}>
        <form className="modal-body gc-modal-form" onSubmit={e => {
          e.preventDefault();
          void runAction("save-wechat", async () => {
            await api("game-center/wechat-config", {
              gameId: selected.id,
              appid: wxAppId.trim(),
              ...(wxSecret.trim() ? { appSecret: wxSecret.trim() } : {}),
              ...(wxAuthToken.trim() ? { authorizerToken: wxAuthToken.trim() } : {}),
              customStatusUrl: wxCustomUrl.trim(),
              ...(wxCustomToken.trim() ? { customToken: wxCustomToken.trim() } : {}),
              syncEnabled: wxSyncEnabled,
              syncIntervalMinutes: wxInterval,
              ...(wxClearSecret ? { clearSecret: true } : {}),
            });
            await api("game-center/sync", { gameId: selected.id });
            await loadGames(true);
            if (alive.current) {
              setWechatModalOpen(false);
              setStatus(`已保存《${selected.title}》微信配置并完成同步。`);
            }
          });
        }}>
          <label>
            <span>微信小游戏 AppID</span>
            <input value={wxAppId} onChange={e => setWxAppId(e.target.value)} placeholder="wx0123456789abcdef" />
          </label>
          <label>
            <span>AppSecret（保存在 DSH 原生凭据库）</span>
            <input
              type="password"
              autoComplete="off"
              value={wxSecret}
              onChange={e => setWxSecret(e.target.value)}
              placeholder={selected.hasSecret ? "已保存密钥（留空保持不变）" : "输入微信公众平台 AppSecret"}
            />
          </label>
          {selected.hasSecret && (
            <label className="gc-checkbox">
              <input type="checkbox" checked={wxClearSecret} onChange={e => setWxClearSecret(e.target.checked)} />
              <span>清除已保存的 AppSecret</span>
            </label>
          )}
          <label>
            <span>第三方授权令牌（可选，用于版本、审核与体验版二维码）</span>
            <input
              type="password"
              autoComplete="off"
              value={wxAuthToken}
              onChange={e => setWxAuthToken(e.target.value)}
              placeholder={selected.hasAuthorizerToken ? "已保存授权令牌（留空保持不变）" : "authorizer_access_token（可选）"}
            />
          </label>
          <label>
            <span>自定义状态网关 URL（可选，HTTPS 或本机 localhost）</span>
            <input value={wxCustomUrl} onChange={e => setWxCustomUrl(e.target.value)} placeholder="https://example.com/wechat-status" />
          </label>
          <label>
            <span>网关访问令牌（可选）</span>
            <input
              type="password"
              autoComplete="off"
              value={wxCustomToken}
              onChange={e => setWxCustomToken(e.target.value)}
              placeholder={selected.hasCustomToken ? "已保存网关令牌（留空保持不变）" : "Bearer Token（可选）"}
            />
          </label>
          <div className="gc-form-row">
            <label className="gc-checkbox">
              <input type="checkbox" checked={wxSyncEnabled} onChange={e => setWxSyncEnabled(e.target.checked)} />
              <span>启用定时同步</span>
            </label>
            <label>
              <span>同步周期（分钟）</span>
              <select value={wxInterval} onChange={e => setWxInterval(Number(e.target.value))}>
                {[1, 5, 15, 30, 60].map(m => <option key={m} value={m}>{m} 分钟</option>)}
              </select>
            </label>
          </div>
          <div className="modal-actions">
            <button type="button" onClick={() => setWechatModalOpen(false)}>取消</button>
            <button type="submit" className="primary" disabled={!!busy}>
              {busy === "save-wechat" ? "同步中…" : "保存并立即同步"}
            </button>
          </div>
        </form>
      </Modal>
    )}

    {syncModalOpen && (
      <Modal title="微信小游戏定时同步设置" onClose={() => setSyncModalOpen(false)}>
        <form className="modal-body gc-modal-form" onSubmit={e => {
          e.preventDefault();
          void runAction("save-sync-settings", async () => {
            const res = await api<{ sync: GameCenterSyncConfig }>("game-center/sync-settings", {
              enabled: globalSyncEnabled,
              intervalMinutes: globalSyncInterval,
            });
            if (alive.current) {
              setData(prev => prev ? { ...prev, sync: res.sync } : prev);
              setSyncModalOpen(false);
              setStatus(res.sync.enabled ? `已开启定时同步（默认每 ${res.sync.intervalMinutes} 分钟）。` : "已暂停后台定时同步。");
            }
          });
        }}>
          <label className="gc-checkbox">
            <input type="checkbox" checked={globalSyncEnabled} onChange={e => setGlobalSyncEnabled(e.target.checked)} />
            <span>后台自动定时拉取微信小游戏最新状态</span>
          </label>
          <label>
            <span>默认同步周期</span>
            <select value={globalSyncInterval} onChange={e => setGlobalSyncInterval(Number(e.target.value))}>
              {[1, 5, 15, 30, 60].map(m => <option key={m} value={m}>每 {m} 分钟</option>)}
            </select>
          </label>
          <p className="studio-muted">
            工作台运行期间按周期检查已启用同步的游戏；也可随时点击「立即同步微信」实时获取最新数据。
          </p>
          <div className="modal-actions">
            <button type="button" onClick={() => setSyncModalOpen(false)}>取消</button>
            <button type="submit" className="primary" disabled={!!busy}>保存设置</button>
          </div>
        </form>
      </Modal>
    )}

    {manualStatusOpen && selected && (
      <Modal title={`真机验收与合规提审登记 · ${selected.title}`} onClose={() => setManualStatusOpen(false)}>
        <form className="modal-body gc-modal-form" onSubmit={e => {
          e.preventDefault();
          void runAction("save-manual-status", async () => {
            const res = await api<GamesResponse>("game-center/update", {
              gameId: selected.id,
              qa: {
                iosTested: qaIos,
                androidTested: qaAndroid,
                coldStartOk: qaColdStart,
                capsuleSafeOk: qaCapsule,
              },
              compliance: {
                icpNumber: compIcp.trim(),
                privacyChecked: compPrivacy,
                copyrightChecked: compCopyright,
                antiAddictionChecked: compAntiAddiction,
                ageRating: compAge,
                monetization: compMonetization,
              },
              audit: {
                status: manualAuditStatus,
                ...(manualAuditVersion.trim() ? { version: manualAuditVersion.trim() } : {}),
                ...(manualAuditId.trim() ? { auditId: manualAuditId.trim() } : {}),
                ...(manualAuditReason.trim() ? { reason: manualAuditReason.trim() } : {}),
              },
              release: {
                status: manualReleaseStatus,
                ...(manualReleaseVersion.trim() ? { version: manualReleaseVersion.trim() } : {}),
              },
              archived: manualReleaseStatus === "offline",
              stageMode: "auto",
            });
            if (alive.current) {
              setData(res);
              setManualStatusOpen(false);
              setStatus(`已更新《${selected.title}》真机验收、合规与提审发布状态。`);
            }
          });
        }}>
          <div className="gc-form-section">
            <strong>真机测试验收</strong>
            <div className="gc-form-row">
              <label className="gc-checkbox"><input type="checkbox" checked={qaIos} onChange={e => setQaIos(e.target.checked)} /><span>iOS 真机通过</span></label>
              <label className="gc-checkbox"><input type="checkbox" checked={qaAndroid} onChange={e => setQaAndroid(e.target.checked)} /><span>Android 真机通过</span></label>
              <label className="gc-checkbox"><input type="checkbox" checked={qaColdStart} onChange={e => setQaColdStart(e.target.checked)} /><span>冷启动与重开正常</span></label>
              <label className="gc-checkbox"><input type="checkbox" checked={qaCapsule} onChange={e => setQaCapsule(e.target.checked)} /><span>胶囊留白与触控正常</span></label>
            </div>
          </div>

          <div className="gc-form-section">
            <strong>合规与资质准备</strong>
            <div className="gc-form-row">
              <label>
                <span>小游戏 ICP 备案号</span>
                <input value={compIcp} onChange={e => setCompIcp(e.target.value)} placeholder="例如：浙ICP备..." />
              </label>
              <label>
                <span>适龄提示</span>
                <select value={compAge} onChange={e => setCompAge(e.target.value as "none" | "8+" | "12+" | "16+")}>
                  <option value="none">未设置</option>
                  <option value="8+">8+</option>
                  <option value="12+">12+</option>
                  <option value="16+">16+</option>
                </select>
              </label>
              <label>
                <span>变现模式</span>
                <select value={compMonetization} onChange={e => setCompMonetization(e.target.value as "free" | "ads" | "iap")}>
                  <option value="free">纯免费 / 无内购</option>
                  <option value="ads">激励视频广告</option>
                  <option value="iap">内购（需版号）</option>
                </select>
              </label>
            </div>
            <div className="gc-form-row">
              <label className="gc-checkbox"><input type="checkbox" checked={compPrivacy} onChange={e => setCompPrivacy(e.target.checked)} /><span>隐私保护指引已核对</span></label>
              <label className="gc-checkbox"><input type="checkbox" checked={compCopyright} onChange={e => setCompCopyright(e.target.checked)} /><span>软著 / 自审报告已备齐</span></label>
              <label className="gc-checkbox"><input type="checkbox" checked={compAntiAddiction} onChange={e => setCompAntiAddiction(e.target.checked)} /><span>防沉迷 / 实名已核对</span></label>
            </div>
          </div>

          <div className="gc-form-row">
            <label>
              <span>微信审核状态</span>
              <select value={manualAuditStatus} onChange={e => setManualAuditStatus(e.target.value as WechatAuditStatus)}>
                <option value="none">未提审</option>
                <option value="pending">审核中</option>
                <option value="approved">审核通过</option>
                <option value="rejected">审核被驳回</option>
                <option value="withdrawn">已撤回</option>
                <option value="delayed">审核延后</option>
              </select>
            </label>
            <label>
              <span>提审版本号</span>
              <input value={manualAuditVersion} onChange={e => setManualAuditVersion(e.target.value)} placeholder="1.0.0" />
            </label>
          </div>
          <label>
            <span>审核单号（可选）</span>
            <input value={manualAuditId} onChange={e => setManualAuditId(e.target.value)} placeholder="例如：492018374" />
          </label>
          <label>
            <span>审核备注 / 驳回原因（可选）</span>
            <input value={manualAuditReason} onChange={e => setManualAuditReason(e.target.value)} placeholder="例如：已补充隐私协议说明" />
          </label>
          <div className="gc-form-row">
            <label>
              <span>微信线上状态</span>
              <select value={manualReleaseStatus} onChange={e => setManualReleaseStatus(e.target.value as "unreleased" | "live" | "gray" | "offline")}>
                <option value="unreleased">未发布</option>
                <option value="live">已上线</option>
                <option value="gray">灰度中</option>
                <option value="offline">已下架归档</option>
              </select>
            </label>
            <label>
              <span>线上版本号</span>
              <input value={manualReleaseVersion} onChange={e => setManualReleaseVersion(e.target.value)} placeholder="1.0.0" />
            </label>
          </div>
          <div className="modal-actions">
            <button type="button" onClick={() => setManualStatusOpen(false)}>取消</button>
            <button type="submit" className="primary" disabled={!!busy}>保存状态</button>
          </div>
        </form>
      </Modal>
    )}

    {removeTarget && (
      <Modal title="移除游戏中心记录" onClose={() => setRemoveTarget(undefined)}>
        <div className="modal-body">
          <p>确认从游戏中心移除《{removeTarget.title}》？本地磁盘上的游戏源码与构建文件会保留，已保存的微信密钥凭据会一并清理。</p>
          <div className="modal-actions">
            <button onClick={() => setRemoveTarget(undefined)}>取消</button>
            <button className="primary" disabled={!!busy} onClick={() => {
              const target = removeTarget;
              setRemoveTarget(undefined);
              void runAction("remove-game", async () => {
                const res = await api<GamesResponse>("game-center/remove", { gameId: target.id });
                if (alive.current) {
                  setData(res);
                  setSelectedId(res.games[0]?.id ?? "");
                  setStatus(`已移除《${target.title}》记录。`);
                }
              });
            }}>确认移除</button>
          </div>
        </div>
      </Modal>
    )}

    {binding && <BindLocalProjectModal
      onClose={() => setBinding(false)}
      onComplete={async newId => {
        onSelectProject(newId);
        setBinding(false);
        await loadGames();
      }}
    />}
  </div>;
}
