import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity, AlertCircle, CheckCircle2, Clock, ExternalLink,
  FolderPlus, Gamepad2, LayoutGrid, Play, Plus, RefreshCw, RotateCcw, Search,
  Settings2, ShieldCheck, Sparkles, Square, Trash2,
} from "lucide-react";
import type {
  GameCenterSyncConfig,
  GameCenterViewEntry,
  GameLifecycleStage,
  WechatAuditStatus,
} from "../src/game-center-types.js";
import { GameOperations } from "./game-operations.js";
import { auditLabels as AUDIT_LABEL, releaseLabels, uploadLabels } from "../src/game-release.js";
import { Modal } from "./modal.js";
import { BindLocalProjectModal, formatBytes, type StudioNavigateOptions, type StudioSection } from "./studio-shared.js";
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
  projectId, initialGamePath, operations,
  onSelectProject,
  onNavigate,
}: {
  projectId?: string;
  initialGamePath?: string;
  operations?: boolean;
  onSelectProject: (id: string | undefined) => void;
  onNavigate: (view: StudioSection, projectId?: string, opts?: StudioNavigateOptions) => void;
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
  const [selectedId, setSelectedId] = useState<string>();
  const [retested, setRetested] = useState(false);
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
  const [clearAuthorizerToken, setClearAuthorizerToken] = useState(false);
  const [clearCustomToken, setClearCustomToken] = useState(false);
  const closeWechatModal = () => {
    setWechatModalOpen(false); setWxSecret(""); setWxAuthToken(""); setWxCustomToken("");
  };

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

  // Inline edits & playable sandbox
  const [briefDraft, setBriefDraft] = useState("");
  const [noteDraft, setNoteDraft] = useState("");
  const [playingLive, setPlayingLive] = useState(false);
  const [liveUrl, setLiveUrl] = useState("");
  const [liveMeta, setLiveMeta] = useState<{ bytes?: number; buildId?: string; orientation?: "portrait" | "landscape" }>({});
  const [liveKey, setLiveKey] = useState(0);
  const [liveError, setLiveError] = useState("");
  const liveFrameRef = useRef<HTMLIFrameElement>(null);

  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  useEffect(() => {
    if (projectId) setProjectFilter(projectId);
  }, [projectId]);

  const readGeneration = useRef(0);
  const applyResponse = useCallback((res: Partial<GamesResponse> & Pick<GamesResponse, "games" | "sync">) => {
    setData(prev => ({
      games: res.games,
      sync: res.sync,
      projects: res.projects ?? prev?.projects ?? [],
      env: res.env ?? prev?.env ?? { wechatCli: false, gh: false, ghLogin: null },
    }));
    if (res.projects) {
      const options = res.projects;
      setCreateProjectId(cur => [cur,projectId].find(id=>options.some(p=>p.id===id)) ?? options[0]?.id ?? "");
    }
  }, [projectId]);

  const loadGames = useCallback(async (silent = false) => {
    const revision = ++readGeneration.current;
    if (!silent) setLoading(true);
    try {
      const res = await api<GamesResponse>("game-center/games");
      if (!alive.current || revision !== readGeneration.current) return;
      applyResponse(res);
      if (!silent) setError("");
    } catch (e) {
      if (alive.current && revision === readGeneration.current) setError(e instanceof Error ? e.message : "无法读取游戏中心数据");
    } finally {
      if (alive.current && revision === readGeneration.current) setLoading(false);
    }
  }, [applyResponse]);

  useEffect(() => { void loadGames(); return () => { readGeneration.current++; }; }, [loadGames]);
  useEffect(() => {
    if (busy || loading || syncModalOpen || wechatModalOpen || manualStatusOpen || createOpen || removeTarget) return;
    const timer = setInterval(() => {
      if (document.visibilityState !== "hidden" && !document.querySelector("dialog[open]")) void loadGames(true);
    }, 30_000);
    return () => clearInterval(timer);
  }, [loadGames, busy, loading, createOpen, syncModalOpen, wechatModalOpen, manualStatusOpen, removeTarget]);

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

  const requested = selectedId === undefined && initialGamePath;
  const selected = requested
    ? filteredGames.find(g => g.gamePath === requested && (!projectId || projectId === g.projectId))
    : filteredGames.find(g => g.id === selectedId) ?? filteredGames[0];
  useEffect(() => {
    if (selected && !requested && selected.id !== selectedId) setSelectedId(selected.id);
  }, [selected?.id, requested, selectedId]);
  const chooseGame = (id: string) => {
    setSelectedId(id); setStatus(""); setError("");
  };
  const openSchedule = () => {
    setGlobalSyncEnabled(data?.sync.enabled ?? true);
    setGlobalSyncInterval(data?.sync.intervalMinutes ?? 15);
    setSyncModalOpen(true);
  };

  useEffect(() => {
    setNoteDraft(""); setPlayingLive(false);
    setLiveUrl("");
    setLiveError("");
  }, [selected?.id]);

  useEffect(() => {
    if (!playingLive) return;
    const onMessage = (event: MessageEvent) => {
      if (event.source !== liveFrameRef.current?.contentWindow) return;
      if (event.data?.source === "dsh-game-studio" && event.data?.type === "error" && typeof event.data?.message === "string") {
        setLiveError(event.data.message);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [playingLive]);

  useEffect(() => {
    if (!selected) return;
    setBriefDraft(selected.designBrief ?? "");
    setFocusedStage(selected.stage);
  }, [selected?.id]);

  const runAction = async (tag: string, fn: () => Promise<void>) => {
    if (busy) return;
    readGeneration.current++; setLoading(false);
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

  const loadPlayable = async (gameId: string) => {
    const res = await api<{ url: string; bytes: number; buildId?: string; orientation?: "portrait" | "landscape" }>(
      "game-center/playable",
      { gameId },
    );
    if (!alive.current) return;
    setLiveUrl(res.url);
    setLiveMeta({ bytes: res.bytes, buildId: res.buildId, orientation: res.orientation });
    setLiveError("");
    setLiveKey(k => k + 1);
    setPlayingLive(true);
  };

  const openWechatModal = (game: GameCenterViewEntry) => {
    setWxAppId(game.wechat.appid ?? "");
    setWxSecret("");
    setWxAuthToken("");
    setWxCustomUrl(game.wechat.customStatusUrl ?? "");
    setWxCustomToken("");
    setWxSyncEnabled(game.wechat.syncEnabled);
    setWxInterval(game.wechat.syncIntervalMinutes || 15);
    setWxClearSecret(false); setClearAuthorizerToken(false); setClearCustomToken(false);
    setWechatModalOpen(true);
  };

  const openManualStatusModal = (game: GameCenterViewEntry) => {
    setRetested(false);
    const current = (game.qa?.testedAt ?? 0) >= (Date.parse(game.local.builtAt ?? "") || 0);
    setQaIos(current && Boolean(game.qa?.iosTested));
    setQaAndroid(current && Boolean(game.qa?.androidTested));
    setQaColdStart(current && Boolean(game.qa?.coldStartOk));
    setQaCapsule(current && Boolean(game.qa?.capsuleSafeOk));
    setCompIcp(game.compliance?.icpNumber ?? "");
    setCompPrivacy(Boolean(game.compliance?.privacyChecked));
    setCompCopyright(Boolean(game.compliance?.copyrightChecked));
    setCompAntiAddiction(Boolean(game.compliance?.antiAddictionChecked));
    setCompAge(game.compliance?.ageRating ?? "none");
    setCompMonetization(game.compliance?.monetization ?? "free");
    setManualAuditStatus(game.wechat.audit?.status ?? "none");
    setManualAuditVersion(game.wechat.audit?.version ?? "");
    setManualAuditId(game.wechat.audit?.auditId ?? "");
    setManualAuditReason(game.wechat.audit?.reason ?? "");
    setManualReleaseStatus(game.wechat.release?.status ?? "unreleased");
    setManualReleaseVersion(game.wechat.release?.version ?? "");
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

  const canEnterStudio = (game: GameCenterViewEntry) =>
    Boolean(game.projectId || game.local.exists || game.workspacePath || game.absolutePath);

  const openGameInStudio = (game: GameCenterViewEntry, tab: "design" | "craft" | "publish") => {
    if (game.projectId) {
      onNavigate("studio", game.projectId, { tab, gamePath: game.gamePath });
      return;
    }
    void runAction("ensure-" + game.id, async () => {
      const res = await api<GamesResponse & { projectId: string; gamePath: string }>("game-center/ensure-project", {
        gameId: game.id,
      });
      if (!alive.current) return;
      applyResponse(res);
      onNavigate("studio", res.projectId, { tab, gamePath: res.gamePath });
    });
  };

  const syncResult = (res: GamesResponse, game: GameCenterViewEntry) => {
    const latest = res?.games?.find(g => g.id === game.id);
    return `《${game.title}》${latest ? syncStatusText(latest) : "未取得最新状态"}。`;
  };
  const syncGame = (game: GameCenterViewEntry) => void runAction("sync-one", async () => {
    const res = await api<GamesResponse>("game-center/sync", {gameId: game.id});
    if (!alive.current) return;
    if (res?.games) applyResponse(res);
    else await loadGames(true);
    setStatus(syncResult(res,game));
  });
  const renderQuickStageAction = (stage: GameLifecycleStage, game: GameCenterViewEntry) => {
    if (stage === "testing") {
      return <>
        {game.local.built && (
          <button onClick={() => {
            if (playingLive) { setPlayingLive(false); return; }
            void runAction("playable", () => loadPlayable(game.id));
          }}>
            {playingLive ? "收起试玩" : "试玩验证"}
          </button>
        )}
        {canEnterStudio(game) && (
          <button disabled={!!busy} onClick={() => openGameInStudio(game, "publish")}>微信扫码预览</button>
        )}
        <button onClick={() => openManualStatusModal(game)}>录入真机验收</button>
      </>;
    }
    if (stage === "review") {
      return <>
        <button onClick={() => openManualStatusModal(game)}>填写备案与审核</button>
        <button onClick={() => openWechatModal(game)}>配置微信接入</button>
      </>;
    }
    if ((stage === "ideation" || stage === "design") && canEnterStudio(game)) {
      return <button disabled={!!busy} onClick={() => openGameInStudio(game, "design")}>前往立项确认</button>;
    }
    if (stage === "developing" && canEnterStudio(game)) {
      return <button disabled={!!busy} onClick={() => openGameInStudio(game, "craft")}>进入工坊打磨</button>;
    }
    if (stage === "released" && canEnterStudio(game)) {
      return <button disabled={!!busy} onClick={() => openGameInStudio(game, "publish")}>前往预览发布</button>;
    }
    if (stage === "iterating") {
      return <button disabled={!!busy} onClick={() => syncGame(game)}>刷新运营数据</button>;
    }
    return null;
  };

  return <div className="game-studio gc-page">
    {error && <div className="studio-warning" role="alert"><strong>操作未完成</strong><p>{error}</p>
      <button disabled={!!busy} onClick={()=>void loadGames()}>重新读取</button></div>}
    {status && <p className="studio-feedback" role="status">{status}</p>}
    {operations ? <GameOperations key={selected?.id} games={filteredGames} game={selected} busy={!!busy} loading={loading}
      select={chooseGame} navigate={onNavigate} configure={openWechatModal} sync={syncGame}
      record={openManualStatusModal} schedule={openSchedule} refresh={()=>void loadGames()} edit={openGameInStudio} /> : <>
    <header className="studio-top gc-top">
      <div className="studio-identity">
        <span className="studio-mark"><LayoutGrid size={22} strokeWidth={1.6} aria-hidden="true" /></span>
        <div>
          <h2>游戏中心</h2>
          <p>查看工程进度、阶段清单和版本动态</p>
        </div>
      </div>
      <div className="studio-buttons gc-top-actions">
        <button className="primary" disabled={!!busy} onClick={() => setCreateOpen(true)}>
          <Plus size={15} aria-hidden="true" />新建游戏
        </button>
        <button disabled={!!busy} onClick={() => void runAction("scan", async () => {
          const res = await api<GamesResponse>("game-center/scan", {});
          if (alive.current) {
            applyResponse(res);
            setStatus(`已扫描工作区，当前共收录 ${res.games.length} 款游戏。`);
          }
        })}>
          <RefreshCw size={14} className={busy === "scan" ? "gc-spin" : undefined} aria-hidden="true" />
          {busy === "scan" ? "扫描中…" : "扫描工作区"}
        </button>
        <button disabled={!!busy || !games.length} onClick={() => void runAction("sync-all", async () => {
          const res = await api<GamesResponse & { synced: number; errors: number }>("game-center/sync", {});
          if (alive.current) {
            applyResponse(res);
            const results = res.games.filter(g => !g.archived);
            setStatus(`已检查 ${res.synced} 款 · 已同步 ${results.filter(g=>g.wechat.lastSyncStatus==="ok").length} · 部分同步 ${results.filter(g=>g.wechat.lastSyncStatus==="partial").length} · 异常 ${res.errors}。`);
          }
        })}>
          <Activity size={14} className={busy === "sync-all" ? "gc-spin" : undefined} aria-hidden="true" />
          {busy === "sync-all" ? "同步中…" : "立即同步微信"}
        </button>
        <button className="icon" title={data?.sync.enabled ? `定时同步设置（每 ${data.sync.intervalMinutes} 分钟）` : "定时同步已暂停（点击设置）"} aria-label="定时同步设置" disabled={!!busy} onClick={openSchedule}>
          <Clock size={15} aria-hidden="true" />
        </button>
        {!projects.length && (
          <button onClick={() => setBinding(true)}>
            <FolderPlus size={14} aria-hidden="true" />绑定本地项目
          </button>
        )}
      </div>
    </header>

    {!loading && requested && !selected && <div className="studio-warning" role="status">
      <p>未找到对应的游戏，请重新选择或扫描工作区。</p><button onClick={()=>chooseGame("")}>查看可选游戏</button>
    </div>}

    <section className="gc-kpis" aria-label="游戏中心概览">
      <article className="gc-kpi">
        <span>全部游戏</span>
        <b>{games.length}<small>款</small></b>
        <small className="studio-muted">活跃 {games.length - stageCounts.archived} · 归档 {stageCounts.archived}</small>
      </article>
      <article className="gc-kpi">
        <span>立项与研发</span>
        <b>{stageCounts.ideation + stageCounts.design + stageCounts.developing + stageCounts.testing}<small>款</small></b>
        <small className="studio-muted">调研 {stageCounts.ideation} · 原型 {stageCounts.design} · 开发 {stageCounts.developing} · 验收 {stageCounts.testing}</small>
      </article>
      <article className="gc-kpi">
        <span>提审与上线</span>
        <b>{stageCounts.review + stageCounts.released + stageCounts.iterating}<small>款</small></b>
        <small className="studio-muted">提审 {stageCounts.review} · 上线 {stageCounts.released} · 迭代 {stageCounts.iterating}</small>
      </article>
      <article className="gc-kpi">
        <span>已配置微信接入</span>
        <b>{wechatConnectedCount}<small>/ {games.length} 款</small></b>
        <small className="studio-muted">最近同步 {formatTime(data?.sync.lastRunAt)}</small>
      </article>
    </section>

    {(games.length > 1 || stageFilter !== "all" || projectFilter !== "all" || query.trim() !== "") && (
      <section className="gc-toolbar" aria-label="筛选与搜索">
        <div className="gc-toolbar-filters">
          <select aria-label="按阶段筛选" value={stageFilter} disabled={!!busy} onChange={e => { setStageFilter(e.target.value as "all" | GameLifecycleStage); chooseGame(""); }}>
            <option value="all">全部阶段 ({games.length})</option>
            {STAGES.map(st => (
              <option key={st.id} value={st.id}>{st.label} ({stageCounts[st.id]})</option>
            ))}
          </select>
          {projects.length > 0 && (
            <select aria-label="按项目筛选" value={projectFilter} disabled={!!busy} onChange={e => { setProjectFilter(e.target.value); chooseGame(""); }}>
              <option value="all">全部项目</option>
              {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          )}
        </div>
        <div className="gc-toolbar-right">
          <label className="studio-search">
            <Search size={15} aria-hidden="true" />
            <input
              aria-label="搜索游戏"
              value={query}
              disabled={!!busy} onChange={e => { setQuery(e.target.value); chooseGame(""); }}
              placeholder="搜索游戏名、AppID 或路径…"
            />
          </label>
        </div>
      </section>
    )}

    {loading && !data ? (
      <div className="gc-skeleton" role="status" aria-label="正在读取游戏中心…">
        <div className="gc-skeleton-card" />
        <div className="gc-skeleton-grid">
          <div className="gc-skeleton-box" />
          <div className="gc-skeleton-box" />
        </div>
      </div>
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
              if (alive.current) applyResponse(res);
            })}><RefreshCw size={14} aria-hidden="true" />扫描工作区</button>
          ) : (
            <button onClick={() => setBinding(true)}><FolderPlus size={14} aria-hidden="true" />绑定本地项目</button>
          )}
        </div>
      </section>
    ) : (
      <div className={"gc-layout" + (games.length <= 1 && filteredGames.length <= 1 ? " single" : "")}>
        {(games.length > 1 || !filteredGames.length) && (
          <section className="gc-list" aria-label="游戏列表">
            {!filteredGames.length ? (
              <div className="studio-blank">
                <h3>没有匹配的游戏</h3>
                <p>调整生命周期筛选或搜索关键词。</p>
                <button onClick={() => { setStageFilter("all"); setProjectFilter("all"); setQuery(""); chooseGame(""); }}>清除筛选</button>
              </div>
            ) : filteredGames.map(g => {
              const isSelected = selected?.id === g.id;
              const auditStatus = g.wechat.audit?.status ?? "none";
              const stageIdx = STAGES.findIndex(s => s.id === g.stage) + 1;
              return (
                <article key={g.id} className={"gc-card" + (isSelected ? " selected" : "")}>
                  <button
                    type="button"
                    className="gc-card-trigger"
                    aria-current={isSelected ? "true" : undefined}
                    disabled={!!busy} onClick={() => chooseGame(g.id)}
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
                      <div className="gc-card-metrics">
                        <span>第 {stageIdx}/8 阶段</span>
                        {g.local.designConfirmed && <span className="gc-fact-ok">立项已确认</span>}
                        {g.local.qualityGrade && <span>品质 {g.local.qualityGrade}{typeof g.local.qualityScore === "number" ? `(${g.local.qualityScore})` : ""}</span>}
                        <span>{g.local.built ? (g.local.buildId ?? "已构建") : "待构建"}</span>
                        {g.local.wxExported && <span>已导出微信包</span>}
                        {g.wechat.release?.version && <span>线上 v{g.wechat.release.version}</span>}
                      </div>
                    </div>
                  </button>
                </article>
              );
            })}
          </section>
        )}

        {selected && (
          <section className="gc-detail studio-sheet" aria-label={`游戏详情：${selected.title}`}>
            <header className="gc-detail-header">
              <div className="gc-detail-identity">
                <div className="gc-thumb gc-thumb-lg">
                  {selected.coverPreview
                    ? <img src={selected.coverPreview} alt="" />
                    : <span>{selected.template === "native" ? "原生" : selected.dimension.toUpperCase()}</span>}
                </div>
                <div>
                  <div className="gc-title-row">
                    <h2>《{selected.title}》</h2>
                    <span className={"gc-stage-pill stage-" + selected.stage + ((selected.wechat.audit?.status ?? "none") === "rejected" && selected.stage === "review" ? " blocked" : "")}>
                      {STAGE_LABEL[selected.stage]}
                    </span>
                    {selected.local.designConfirmed && (
                      <span className="gc-stage-pill stage-released">立项已确认</span>
                    )}
                    {selected.local.qualityGrade && (
                      <span className={"gc-stage-pill " + (selected.local.qualityReady ? "stage-released" : "stage-testing")}>
                        品质 {selected.local.qualityGrade}{typeof selected.local.qualityScore === "number" ? ` · ${selected.local.qualityScore}分` : ""}
                      </span>
                    )}
                  </div>
                  <p>
                    {selected.projectName ? `${selected.projectName} · ` : ""}{selected.gamePath}
                    {" · "}{selected.template === "voxel" ? "3D 体素" : selected.template === "collector" ? "2D 收集" : "原生小游戏"}
                    {" · "}{selected.orientation === "landscape" ? "横屏" : "竖屏"}
                    {selected.wechat.appid ? ` · ${selected.wechat.appid}` : ""}
                  </p>
                </div>
              </div>
              <div className="studio-buttons gc-detail-actions">
                {selected.local.built && (
                  <button
                    className={playingLive ? undefined : "primary"}
                    disabled={!!busy}
                    onClick={() => {
                      if (playingLive) { setPlayingLive(false); return; }
                      void runAction("playable", () => loadPlayable(selected.id));
                    }}
                  >
                    {playingLive
                      ? <><Square size={14} aria-hidden="true" />关闭试玩</>
                      : <><Play size={14} aria-hidden="true" />{busy === "playable" ? "载入中…" : "试玩当前版本"}</>}
                  </button>
                )}
                {canEnterStudio(selected) && (
                  <>
                    <button disabled={!!busy} onClick={() => openGameInStudio(
                      selected,
                      selected.local.designConfirmed === false ? "design" : "craft",
                    )}>
                      {busy === "ensure-" + selected.id ? "接入工坊中…" : "进入工坊打磨"}
                    </button>
                    <button disabled={!!busy} onClick={() => openGameInStudio(selected, "publish")}>预览发布</button>
                  </>
                )}
                <button disabled={!!busy} onClick={() => openManualStatusModal(selected)}>真机与合规登记</button>
                <button disabled={!!busy} onClick={() => onNavigate("operations", selected.projectId, {gamePath:selected.gamePath})}>发行与运营<ExternalLink size={14}/></button>
                <button disabled={!!busy} onClick={() => syncGame(selected)}>
                  <RefreshCw size={14} className={busy === "sync-one" ? "gc-spin" : undefined} aria-hidden="true" />
                  {busy === "sync-one" ? "同步中…" : "同步微信"}
                </button>
              </div>
            </header>

            {playingLive && liveUrl && (
              <section className="gc-player-section" aria-label={`试玩：${selected.title}`}>
                <div className="gc-player-bar">
                  <div>
                    <strong>在线试玩 · 《{selected.title}》</strong>
                    <span className="studio-muted">
                      {liveMeta.buildId ? `构建 ${liveMeta.buildId}` : "已构建"}
                      {liveMeta.bytes ? ` · ${formatBytes(liveMeta.bytes)}` : ""}
                      {" · "}独立沙箱运行（禁止外联）
                    </span>
                  </div>
                  <div className="studio-buttons">
                    <button onClick={() => { setLiveError(""); setLiveKey(k => k + 1); }}>
                      <RotateCcw size={13} aria-hidden="true" />重开一局
                    </button>
                    <button onClick={() => { setLiveError(""); setPlayingLive(false); }}>
                      <Square size={13} aria-hidden="true" />收起
                    </button>
                  </div>
                </div>
                {liveError && (
                  <div className="studio-banner error" role="alert">
                    <AlertCircle size={15} aria-hidden="true" />
                    <span>试玩运行异常：{liveError}</span>
                  </div>
                )}
                <div className={"gc-player-frame " + ((liveMeta.orientation ?? selected.orientation) === "landscape" ? "landscape" : "portrait")}>
                  <iframe ref={liveFrameRef} key={liveKey} sandbox="allow-scripts" src={`${liveUrl}?v=${liveKey}`} title={`试玩：${selected.title}`} />
                </div>
              </section>
            )}

            <div className="gc-stage-head">
              <div className="gc-stage-head-info">
                <strong>生命周期总览</strong>
                <span className="studio-muted">
                  当前：{STAGE_LABEL[selected.stage]}（{selected.stageMode === "auto" ? "自动判定" : "手动指定"}）· 点击卡片查看对应阶段核对清单
                </span>
              </div>
              <div className="studio-buttons">
                <select
                  aria-label="调整生命周期阶段"
                  disabled={!!busy}
                  value={selected.stage}
                  onChange={e => {
                    const nextStage = e.target.value as GameLifecycleStage;
                    const label = STAGE_LABEL[nextStage];
                    void runAction("stage-" + nextStage, async () => {
                      const res = await api<GamesResponse>("game-center/update", {
                        gameId: selected.id, stage: nextStage, stageMode: "manual",
                      });
                      if (alive.current) { applyResponse(res); setStatus(`已将《${selected.title}》阶段设为「${label}」。`); }
                    });
                  }}
                >
                  {STAGES.map(st => <option key={st.id} value={st.id}>{st.label}</option>)}
                </select>
                {selected.stageMode === "manual" && (
                  <button
                    disabled={!!busy}
                    onClick={() => void runAction("stage-auto", async () => {
                      const res = await api<GamesResponse>("game-center/update", {
                        gameId: selected.id, stageMode: "auto",
                      });
                      if (alive.current) { applyResponse(res); setStatus("已恢复按工程与微信状态自动推进阶段。"); }
                    })}
                  >
                    恢复自动推进
                  </button>
                )}
              </div>
            </div>

            <div className="gc-stage-matrix" role="group" aria-label="八阶段生命周期总览">
              {selected.stages.map((st, idx) => {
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
                      <span className="gc-matrix-title">
                        <span className="gc-step-num">{String(idx + 1).padStart(2, "0")}</span>
                        <strong>{st.label}</strong>
                      </span>
                      <span className={"gc-matrix-badge status-" + st.status}>
                        {st.status === "done"
                          ? <><CheckCircle2 size={12} aria-hidden="true" />{doneCount}/{st.checklist.length}</>
                          : st.status === "active"
                            ? <>当前 · {doneCount}/{st.checklist.length}</>
                            : <>{doneCount}/{st.checklist.length}</>}
                      </span>
                    </div>
                    <small>{st.summary}</small>
                  </button>
                );
              })}
            </div>

            {focusedSummary && (
              <section className="studio-card gc-focused-stage" aria-label={`阶段详情：${focusedSummary.label}`}>
                <header className="gc-card-head-row">
                  <div>
                    <h3>{focusedSummary.label} · 核对清单</h3>
                    <p className="studio-muted">{focusedSummary.summary}</p>
                  </div>
                  <div className="gc-focused-actions">
                    {renderQuickStageAction(focusedSummary.stage, selected)}
                    <span className={"studio-status " + (focusedSummary.status === "done" ? "pass" : focusedSummary.status === "blocked" ? "fail" : focusedSummary.status === "active" ? "warn" : "")}>
                      {focusedSummary.status === "done" ? "已完成" : focusedSummary.status === "active" ? "当前阶段" : focusedSummary.status === "blocked" ? "需处理" : "待进入"}
                    </span>
                  </div>
                </header>
                <ul className="gc-checklist">
                  {focusedSummary.checklist.map((item, idx) => (
                    <li key={idx} className={item.done ? "done" : undefined}>
                      {item.done
                        ? <CheckCircle2 size={15} className="gc-check-done" aria-hidden="true" />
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
                <header className="gc-card-head-row">
                  <div>
                    <h3><ShieldCheck size={16} aria-hidden="true" />微信小游戏实时状态</h3>
                    <p className="studio-muted">最近同步：{formatTime(selected.wechat.lastSyncAt)} · {syncStatusText(selected)}</p>
                  </div>
                  <button className="gc-compact-btn" onClick={() => openWechatModal(selected)}>
                    <Settings2 size={14} aria-hidden="true" />配置微信接入
                  </button>
                </header>

                <dl className="gc-facts">
                  <div>
                    <dt>AppID</dt>
                    <dd>
                      {selected.wechat.appid
                        ? <>{selected.wechat.appid}{selected.wechat.appid === "touristappid" ? <span className="gc-inline-tag">测试号</span> : null}</>
                        : <span className="studio-muted">未绑定</span>}
                    </dd>
                  </div>
                  <div>
                    <dt>密钥凭据</dt>
                    <dd>
                      {selected.hasSecret
                        ? <span className="gc-fact-ok">AppSecret 已保存</span>
                        : selected.hasAuthorizerToken
                          ? <span className="gc-fact-ok">授权令牌已保存</span>
                          : <span className="studio-muted">未配置密钥</span>}
                    </dd>
                  </div>
                  <div>
                    <dt>本地微信包</dt>
                    <dd>{selected.local.wxExported ? `${formatBytes(selected.local.wxPackageBytes ?? 0)} · ${selected.local.preflightSummary ?? "已导出"}` : "未导出"}</dd>
                  </div>
                  <div>
                    <dt>开发版</dt>
                    <dd>{selected.wechat.devUpload ? `v${selected.wechat.devUpload.version} · ${uploadLabels[selected.wechat.devUpload.status]}` : "暂无记录"}</dd>
                  </div>
                  <div>
                    <dt>体验版</dt>
                    <dd>{selected.wechat.experience?.version ? `v${selected.wechat.experience.version}` : "暂无记录"}</dd>
                  </div>
                  <div>
                    <dt>审核状态</dt>
                    <dd>{selected.wechat.audit ? AUDIT_LABEL[selected.wechat.audit.status] : "暂无记录"}{selected.wechat.audit?.version ? ` · v${selected.wechat.audit.version}` : ""}</dd>
                  </div>
                  <div>
                    <dt>线上版本</dt>
                    <dd>{selected.wechat.release ? [releaseLabels[selected.wechat.release.status],selected.wechat.release.version && "v" + selected.wechat.release.version].filter(Boolean).join(" · ") : "暂无记录"}</dd>
                  </div>
                  <div>
                    <dt>公开试玩</dt>
                    <dd>{selected.local.githubPagesUrl ? <a href={selected.local.githubPagesUrl} target="_blank" rel="noreferrer">GitHub Pages <ExternalLink size={12} aria-hidden="true" /></a> : "未发布"}</dd>
                  </div>
                  <div>
                    <dt>定时同步</dt>
                    <dd>{selected.wechat.syncEnabled ? `每 ${selected.wechat.syncIntervalMinutes} 分钟` : "已关闭"}</dd>
                  </div>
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
                      <span>累计访问 {selected.wechat.analytics.visitTotal ?? "—"}</span>
                      {selected.wechat.analytics.sessionCnt !== undefined && <span>打开次数 {selected.wechat.analytics.sessionCnt}</span>}
                      <span>访问人数 {selected.wechat.analytics.visitUv ?? "—"}</span>
                      <span>新增用户 {selected.wechat.analytics.visitUvNew ?? "—"}</span>
                      {selected.wechat.analytics.retainD1 !== undefined && <span>次日留存 {selected.wechat.analytics.retainD1}%</span>}
                      {selected.wechat.analytics.retainD7 !== undefined && <span>7日留存 {selected.wechat.analytics.retainD7}%</span>}
                      <span>人均停留 {selected.wechat.analytics.stayTimeUv === undefined ? "—" : selected.wechat.analytics.stayTimeUv + "s"}</span>
                      <span>分享人数 {selected.wechat.analytics.shareUv ?? "—"}</span>
                    </div>
                  </div>
                )}

                {selected.wechat.lastSyncError && (
                  <p className="studio-muted gc-sync-error" role="status">
                    <AlertCircle size={13} aria-hidden="true" /> {selected.wechat.lastSyncError}
                  </p>
                )}
              </section>

              <section className="studio-card">
                <header className="gc-card-head-row">
                  <div>
                    <h3><Sparkles size={16} aria-hidden="true" />设计定位与生命周期记录</h3>
                    <p className="studio-muted">记录玩法目标、版本迭代备注与关键里程碑</p>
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
                  <div className="gc-brief-actions">
                    <button
                      disabled={!!busy || briefDraft.trim() === (selected.designBrief ?? "")}
                      onClick={() => void runAction("save-brief", async () => {
                        const res = await api<GamesResponse>("game-center/update", {
                          gameId: selected.id, designBrief: briefDraft.trim(),
                        });
                        if (alive.current) { applyResponse(res); setStatus("已保存设计简述。"); }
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
                      if (alive.current) { applyResponse(res); setNoteDraft(""); setStatus("已记录生命周期节点。"); }
                    })}
                  >
                    记录节点
                  </button>
                </div>

                <ul className="gc-timeline" aria-label="生命周期时间线">
                  {selected.timeline.length ? selected.timeline.slice(0, 12).map(ev => (
                    <li key={ev.id}>
                      <span className="gc-tl-badge">{STAGE_LABEL[ev.stage]}</span>
                      <div>
                        <b>{ev.title}</b>
                        {ev.detail && <p>{ev.detail}</p>}
                      </div>
                      <small>{SOURCE_LABEL[ev.source] ?? ev.source} · {formatTime(ev.at)}</small>
                    </li>
                  )) : (
                    <li className="gc-timeline-empty">暂无生命周期动态，可上方记录里程碑或同步微信状态。</li>
                  )}
                </ul>
              </section>
            </div>
          </section>
        )}
      </div>
    )}

    </>}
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
              applyResponse(res);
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
      <Modal title={`微信小游戏接入 · ${selected.title}`} onClose={closeWechatModal}>
        <form className="modal-body gc-modal-form" onSubmit={e => {
          e.preventDefault();
          if (selected.wechat.appid && selected.wechat.appid !== wxAppId.trim() &&
              !window.confirm("更换 AppID 会重置这款游戏的微信版本、审核与运营快照。确认继续？")) return;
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
              ...(clearAuthorizerToken ? {clearAuthorizerToken} : {}),
              ...(clearCustomToken ? {clearCustomToken} : {}),
            });
            const synced = await api<GamesResponse>("game-center/sync", { gameId: selected.id });
            if (alive.current) {
              if (synced?.games) applyResponse(synced);
              else await loadGames(true);
            }
            if (alive.current) {
              closeWechatModal();
              setStatus("已保存微信配置。" + syncResult(synced, selected));
            }
          });
        }}>
          {error && <p role="alert" className="inline-error">{error}</p>}
          <label>
            <span>微信小游戏 AppID</span>
            <input value={wxAppId} onChange={e => setWxAppId(e.target.value)} placeholder="wx0123456789abcdef" />
          </label>
          <label>
            <span>AppSecret（保存在 DSH 原生凭据库）</span>
            <input
              type="password"
              autoComplete="off"
              disabled={wxClearSecret} value={wxSecret}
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
              disabled={clearAuthorizerToken} value={wxAuthToken}
              onChange={e => setWxAuthToken(e.target.value)}
              placeholder={selected.hasAuthorizerToken ? "已保存授权令牌（留空保持不变）" : "authorizer_access_token（可选）"}
            />
          </label>
          {selected.hasAuthorizerToken && <label className="gc-checkbox"><input type="checkbox" checked={clearAuthorizerToken} onChange={e=>setClearAuthorizerToken(e.target.checked)}/>清除已保存的第三方授权令牌</label>}
          <label>
            <span>自定义状态网关 URL（可选，HTTPS 或本机 localhost）</span>
            <input value={wxCustomUrl} onChange={e => setWxCustomUrl(e.target.value)} placeholder="https://example.com/wechat-status" />
          </label>
          <label>
            <span>网关访问令牌（可选）</span>
            <input
              type="password"
              autoComplete="off"
              disabled={clearCustomToken} value={wxCustomToken}
              onChange={e => setWxCustomToken(e.target.value)}
              placeholder={selected.hasCustomToken ? "已保存网关令牌（留空保持不变）" : "Bearer Token（可选）"}
            />
          </label>
          {selected.hasCustomToken && <label className="gc-checkbox"><input type="checkbox" checked={clearCustomToken} onChange={e=>setClearCustomToken(e.target.checked)}/>清除已保存的网关令牌</label>}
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
            <button type="button" onClick={closeWechatModal}>取消</button>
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
              setData(prev => {
                const next = prev ? { ...prev, sync: res.sync } : prev;
                return next;
              });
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
            const {qa, compliance, wechat:{audit,release}} = selected;
            const currentQa = (qa?.testedAt ?? 0) >= (Date.parse(selected.local.builtAt ?? "") || 0);
            const changedQa = retested || qaIos !== (currentQa && !!qa?.iosTested) || qaAndroid !== (currentQa && !!qa?.androidTested) ||
              qaColdStart !== (currentQa && !!qa?.coldStartOk) || qaCapsule !== (currentQa && !!qa?.capsuleSafeOk);
            const changedAudit = manualAuditStatus !== (audit?.status ?? "none") || manualAuditVersion.trim() !== (audit?.version ?? "") ||
              manualAuditId.trim() !== (audit?.auditId ?? "") || manualAuditReason.trim() !== (audit?.reason ?? "");
            const changedRelease = manualReleaseStatus !== (release?.status ?? "unreleased") || manualReleaseVersion.trim() !== (release?.version ?? "");
            const nextCompliance = {
              icpNumber: compIcp.trim(), privacyChecked: compPrivacy, copyrightChecked: compCopyright,
              antiAddictionChecked: compAntiAddiction, ageRating: compAge, monetization: compMonetization,
            };
            const changedCompliance = compIcp.trim() !== (compliance?.icpNumber ?? "") || compPrivacy !== !!compliance?.privacyChecked ||
              compCopyright !== !!compliance?.copyrightChecked || compAntiAddiction !== !!compliance?.antiAddictionChecked ||
              compAge !== (compliance?.ageRating ?? "none") || compMonetization !== (compliance?.monetization ?? "free");
            if (!changedQa && !changedCompliance && !changedAudit && !changedRelease) { setManualStatusOpen(false); return; }
            const res = await api<GamesResponse>("game-center/update", {
              gameId: selected.id,
              ...(changedQa && {qa: {iosTested: qaIos, androidTested: qaAndroid, coldStartOk: qaColdStart, capsuleSafeOk: qaCapsule}}),
              ...(changedCompliance && {compliance: nextCompliance}),
              ...(changedAudit && {audit: {
                status: manualAuditStatus,
                ...(manualAuditVersion.trim() ? { version: manualAuditVersion.trim() } : {}),
                ...(manualAuditId.trim() ? { auditId: manualAuditId.trim() } : {}),
                ...(manualAuditReason.trim() ? { reason: manualAuditReason.trim() } : {}),
              }}),
              ...(changedRelease && {release: {
                status: manualReleaseStatus,
                ...(manualReleaseVersion.trim() ? { version: manualReleaseVersion.trim() } : {}),
              }}),
            });
            if (alive.current) {
              applyResponse(res);
              setManualStatusOpen(false);
              setStatus(`已保存《${selected.title}》的本地登记。`);
            }
          });
        }}>
          <div className="gc-form-section">
            <strong>真机测试验收</strong>
            <p className="studio-muted">仅登记本地记录。修改审核或线上版本会标记为人工登记。</p>
            <label className="gc-checkbox"><input type="checkbox" checked={retested} onChange={e=>setRetested(e.target.checked)}/>已复测当前构建，更新验收时间</label>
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
                  applyResponse(res);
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
