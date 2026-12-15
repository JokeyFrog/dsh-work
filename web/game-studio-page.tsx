import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle, ArrowRight, BookOpen, Check, CheckCircle2, ClipboardCheck,
  Copy, Download, ExternalLink, FileCheck2, Gamepad2, Globe, Hammer,
  ImagePlus, Lightbulb, Play, Plus, Rocket, RotateCcw, ShieldCheck,
  Sparkles, Square, Upload,
} from "lucide-react";
import { GameBriefModal, type GameBrief } from "./game-brief.js";
import { GameLibrary } from "./game-library.js";
import { useStudioRead, type GameProjectData, type StudioModel } from "./game-studio-data.js";
import {
  BindLocalProjectModal, downloadBlob, formatBytes, preflightStatusNames,
  StarterTemplatesSection, StudioHeader, useStudioProjects, useWorkspaceGames,
  type DesignSpec, type GameState, type Preflight, type StudioNavigateOptions,
  type StudioSection, type StudioTab, type WechatPreviewState,
} from "./studio-shared.js";
import type { GameCenterViewEntry } from "../src/game-center-types.js";
import { api } from "./ui.js";
import "./game-studio.css";

function ProjectLibrarySection({
  id, model, onTodos, onController, onReloadProjects,
}: {
  id: string;
  model: StudioModel;
  onTodos: () => void;
  onController: () => void;
  onReloadProjects: () => void;
}) {
  const route = "game-library/projects/" + encodeURIComponent(id);
  const detail = useStudioRead<GameProjectData>(route);
  return <>
    {detail.loading && <p role="status" className="studio-note">正在读取项目资料…</p>}
    {detail.error && <div className="studio-warning" role="alert">
      <strong>无法读取这个项目的资料</strong>
      <p>{detail.error}</p>
      <div className="studio-buttons">
        <button onClick={() => void detail.refresh()}>重试读取</button>
        <button onClick={onReloadProjects}>刷新项目列表</button>
      </div>
    </div>}
    {detail.value && detail.value.projectId === id && <GameLibrary
      data={detail.value}
      route={route}
      model={model}
      disabled={detail.loading || !!detail.error}
      onData={detail.replace}
      onRefresh={() => void detail.refresh()}
      onTodos={onTodos}
      onController={onController}
    />}
  </>;
}

const SHOT_LABELS: Record<string, string> = {
  title: "标题开场 · title",
  mid: "局中交互 · mid",
  end: "结算表现 · end",
};

function emptyDesignDraft(design?: DesignSpec | null) {
  return {
    coreLoop: design?.coreLoop ?? "",
    touchControls: design?.touchControls ?? "",
    artStyle: design?.artStyle ?? "",
    juiceAndAudio: design?.juiceAndAudio ?? "",
    sessionAndGoal: design?.sessionAndGoal ?? "",
    referenceNotes: design?.referenceNotes ?? "",
  };
}

export function GameStudioPage({
  projectId,
  initialTab,
  initialGamePath,
  onSelectProject,
  onNavigate,
  onOpenController,
}: {
  projectId?: string;
  initialTab?: StudioTab;
  initialGamePath?: string;
  onSelectProject: (id: string | undefined) => void;
  onNavigate: (view: StudioSection, projectId?: string, opts?: StudioNavigateOptions) => void;
  onOpenController?: () => void;
}) {
  const { query, rows, project, select } = useStudioProjects(projectId, onSelectProject);
  const ws = useWorkspaceGames(project?.id, initialGamePath);

  const [activeTab, setActiveTab] = useState<StudioTab>(initialTab ?? "craft");
  useEffect(() => {
    if (initialTab) setActiveTab(initialTab);
  }, [initialTab]);
  const [brief, setBrief] = useState<GameBrief>();
  const [binding, setBinding] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");

  // Create game drawer
  const [showCreate, setShowCreate] = useState(false);
  const [newPath, setNewPath] = useState("my-game");
  const [newTitle, setNewTitle] = useState("提灯草甸");
  const [newTemplate, setNewTemplate] = useState<"collector" | "voxel">("collector");
  const [newOrientation, setNewOrientation] = useState<"portrait" | "landscape">("portrait");

  // Step 1: Design spec form
  const [designDraft, setDesignDraft] = useState(() => emptyDesignDraft(undefined));

  // Step 2: Craft, live preview, playtest, assets
  const [buildNote, setBuildNote] = useState("");
  const [restoreVersion, setRestoreVersion] = useState<number>(1);
  const [liveUrl, setLiveUrl] = useState("");
  const [liveKey, setLiveKey] = useState(0);
  const [liveError, setLiveError] = useState("");
  const [playingLive, setPlayingLive] = useState(false);
  const liveFrameRef = useRef<HTMLIFrameElement>(null);
  const [activeSlot, setActiveSlot] = useState("");
  const [assetPrompt, setAssetPrompt] = useState("");
  const [playtestShots, setPlaytestShots] = useState<Record<string, string>>();
  const [playtestSummary, setPlaytestSummary] = useState("");

  // Step 3: Publish & WeChat delivery
  const [report, setReport] = useState<Preflight>();
  const [ghRepo, setGhRepo] = useState("dsh-games");
  const [wxAppId, setWxAppId] = useState("");
  const [wxVersion, setWxVersion] = useState("1.0.0");
  const [wxDesc, setWxDesc] = useState("");
  const [wxConfirmToken, setWxConfirmToken] = useState("");
  const [wxExpired, setWxExpired] = useState(false);
  const [wxPreview, setWxPreview] = useState<WechatPreviewState | null>(null);
  const [discoveredGames, setDiscoveredGames] = useState<GameCenterViewEntry[]>([]);
  const [pendingAdoptPath, setPendingAdoptPath] = useState("");

  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  useEffect(() => {
    if (pendingAdoptPath && ws.games.some(g => g.relativePath === pendingAdoptPath)) {
      ws.setSelectedPath(pendingAdoptPath);
      setPendingAdoptPath("");
    }
  }, [pendingAdoptPath, ws.games, ws.setSelectedPath]);

  useEffect(() => {
    setPlayingLive(false);
    setLiveUrl("");
    setLiveError("");
    setPlaytestShots(undefined);
    setPlaytestSummary("");
    setReport(undefined);
    setBrief(undefined);
    setWxAppId(""); setWxVersion("1.0.0"); setWxDesc("");
    setBuildNote(""); setAssetPrompt(""); setGhRepo("dsh-games");
    setWxConfirmToken("");
    setWxPreview(null);
    setError("");
    setStatus("");
  }, [project?.id, ws.selectedPath]);

  useEffect(() => {
    const keys = ws.gameState ? Object.keys(ws.gameState.slots) : [];
    setActiveSlot(prev => (prev && keys.includes(prev)) ? prev : (keys[0] ?? ""));
    const firstVer = ws.gameState?.versions[0]?.number ?? 1;
    setRestoreVersion(firstVer);
    setDesignDraft(emptyDesignDraft(ws.gameState?.design));
    setWxPreview(ws.gameState?.wechatPreview ?? null);
    if (ws.gameState?.wechatPreview?.appid) {
      setWxAppId(cur => cur || ws.gameState!.wechatPreview!.appid);
    }
  }, [ws.gameState]);

  useEffect(() => {
    if (ws.loadingList || ws.games.length > 0) {
      setDiscoveredGames([]);
      return;
    }
    let active = true;
    void api<{ games: GameCenterViewEntry[] }>("game-center/games")
      .then(res => {
        if (!active || !alive.current) return;
        const candidates = (res.games ?? []).filter(g => g.local.exists && g.projectId !== project?.id);
        setDiscoveredGames(candidates);
      })
      .catch(() => undefined);
    return () => { active = false; };
  }, [ws.loadingList, ws.games.length, project?.id]);

  useEffect(() => { setWxConfirmToken(""); }, [wxVersion, wxDesc, wxAppId, ws.gameState?.build?.buildId]);

  useEffect(() => {
    const ms = wxPreview ? Date.parse(wxPreview.expiresAt) - Date.now() : 0;
    setWxExpired(!(ms > 0));
    if (ms > 0) {
      const timeout = window.setTimeout(()=>setWxExpired(true), ms);
      return () => window.clearTimeout(timeout);
    }
  }, [wxPreview]);
  const runAction = async (tag: string, fn: () => Promise<void>) => {
    if (!project || busy) return;
    const scope = ws.gameState?.title || ws.selectedPath;
    const confirmations: Record<string, string> = {
      "upload-wx": wxConfirmToken ? "" : `确认上传《${scope}》开发版 v${wxVersion} 到微信？目标为 ${wxAppId || "微信包内的 AppID"}。`,
      "gen-asset": `为《${scope}》的「${activeSlot}」生成候选图？将使用已配置的图像服务，可能产生费用。`,
      restore: `将《${scope}》恢复到版本 ${restoreVersion}？当前工程文件将被替换。`,
      "share-pub": `开启《${scope}》的公网试玩链接？获得链接的人均可访问游戏。`,
      "publish-game": `将《${scope}》发布到 GitHub Pages 公开网站 ${ghRepo}？`,
      "unpublish-game": `从 GitHub Pages 移除《${scope}》？`,
      "publish-wall": `将本项目所有已构建游戏公开发布到 GitHub Pages 合集 ${ghRepo}？`,
    };
    if (confirmations[tag] && !window.confirm(confirmations[tag])) return;
    setBusy(tag); setError(""); setStatus("");
    try { await fn(); }
    catch (e) { if (alive.current) setError(e instanceof Error ? e.message : "操作失败，请重试。"); }
    finally { if (alive.current) setBusy(""); }
  };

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

  const loadLivePreview = async (gamePath: string) => {
    const res = await api<{ url: string; bytes: number }>("game-studio/playable", {
      projectId: project!.id,
      gamePath,
      metaOnly: true,
    });
    if (alive.current) {
      setLiveUrl(res.url);
      setLiveError("");
      setLiveKey(k => k + 1);
      setPlayingLive(true);
    }
  };

  const copyPrompt = async (text: string, notice: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setStatus(notice);
    } catch {
      setError("浏览器未授予剪贴板权限，请手动选择复制。");
    }
  };

  const game = ws.gameState;
  const env = ws.env;
  const quality = game?.quality;
  const designConfirmed = Boolean(game?.design?.confirmed);

  const designBadge = game
    ? (designConfirmed ? "已确认" : game.design?.coreLoop ? "草案待确认" : "待立项")
    : "需求与案例";
  const craftBadge = quality
    ? `品质 ${quality.grade} · ${quality.score}分`
    : game?.build
      ? `v${game.versions[0]?.number ?? 1}`
      : "构建与体检";
  const publishBadge = game?.published
    ? "网页已发布"
    : game?.wxExported
      ? "已导微信包"
      : "扫码与交付";

  const adoptDiscoveredGame = async (target: GameCenterViewEntry) => {
    if (busy) return;
    setBusy("adopt-" + target.id);
    setError("");
    setStatus("");
    try {
      const res = await api<{ projectId: string; gamePath: string; bound: boolean }>("game-center/ensure-project", {
        gameId: target.id,
      });
      if (!alive.current) return;
      await query.refresh();
      setPendingAdoptPath(res.gamePath);
      select(res.projectId);
      setStatus(`已接入《${target.title}》所在工作区并切换至工坊。`);
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : "接入工作区失败");
    } finally {
      if (alive.current) setBusy("");
    }
  };

  const buildPolishDirective = () => [
    `复核《${game?.title ?? project?.name}》的手感和性能，先查看项目约定及可用的游戏工坊技能。`,
    designConfirmed ? "对照已确认的设计，选择一个可复现的问题，定位原因后小步修改。" : "先与我核对玩法、操控、视觉、反馈和单局目标，等待立项确认后再改代码。",
    quality ? `最近一次品质检查 ${quality.grade} · ${quality.score} 分。` : "暂无品质检查，请先构建并记录基线。",
    ...(quality?.blockers ?? []).map(b => "阻塞项 " + b),
    ...(quality?.suggestions ?? []).map(b => "建议 " + b),
    "用微信视口复测并保留关键帧，分别说明自动化结果和仍需真机验证的项目。",
  ].join("\n");

  const buildIdeationDirective = () => [
    `为《${game?.title ?? newTitle}》设计首个可玩版本。只分析已选定的参考资料。`,
    ...[designDraft.coreLoop, designDraft.touchControls, designDraft.artStyle, designDraft.juiceAndAudio, designDraft.sessionAndGoal].filter(Boolean),
    "整理核心循环、触控、视觉、操作反馈和单局目标。提供 2 至 4 条可试玩的实现路线，列出取舍与待确认问题，先等我确认。",
  ].join("\n");

  const draftTask = () => {
    if (!game || !project) return;
    const design = activeTab === "design";
    const publish = activeTab === "publish";
    setBrief({
      projectId: project.id, gamePath: ws.selectedPath,
      action: !design && !publish && designConfirmed ? "change" : "investigate",
      title: `《${game.title}》${design ? "立项与玩法验证" : publish ? "微信开发版交付核对" : "手感与品质打磨"}`,
      detail: design ? buildIdeationDirective() : publish
        ? [`核对构建 ${game.build?.buildId ?? "尚未生成"} 和微信包，排查真机预览风险。`,
           ...(report?.checks ?? []).filter(c => c.status !== "pass").map(c => c.label + " " + c.detail),
           "只进行本地核查，列出待人工操作。"].join("\n") : buildPolishDirective(),
      acceptance: design ? ["列出核心循环与关键交互", "给出首个可玩版本范围与验收方式"] :
        publish ? ["列出预检结果与包体占用", "给出双端真机验收步骤和未验证项"] :
        ["给出复现步骤、修改范围与前后表现", "记录构建、微信视口试玩和帧率结果，标明未测项"],
    });
  };

  return <div className="game-studio">
    <StudioHeader
      section="studio"
      title="游戏工坊"
      subtitle="确认玩法、构建试玩，准备微信开发版"
      rows={rows}
      project={project}
      loading={query.loading} busy={!!busy || ws.loadingList}
      games={ws.games}
      selectedGamePath={ws.selectedPath}
      onSelectGamePath={ws.setSelectedPath}
      onSelectProject={select}
      onRefreshProjects={() => void query.refresh()}
      onBindProject={() => setBinding(true)}
      onCreateGame={() => setShowCreate(v => !v)}
      creatingGame={showCreate}
      onNavigate={onNavigate}
      onOpenController={onOpenController}
    />

    <nav className="studio-step-bar" aria-label="游戏工坊流程">
      <button
        type="button"
        className={"studio-step-tab" + (activeTab === "design" ? " active" : "")}
        aria-current={activeTab === "design" ? "step" : undefined}
        onClick={() => setActiveTab("design")}
      >
        <span className="studio-step-num">1</span>
        <Lightbulb size={15} aria-hidden="true" />
        <strong>立项与灵感</strong>
        <span className={"studio-step-pill" + (designConfirmed ? " pass" : "")}>{designBadge}</span>
      </button>
      <button
        type="button"
        className={"studio-step-tab" + (activeTab === "craft" ? " active" : "")}
        aria-current={activeTab === "craft" ? "step" : undefined}
        onClick={() => setActiveTab("craft")}
      >
        <span className="studio-step-num">2</span>
        <Hammer size={15} aria-hidden="true" />
        <strong>制作与打磨</strong>
        <span className={"studio-step-pill" + (quality?.readyForShelf ? " pass" : quality ? " warn" : "")}>{craftBadge}</span>
      </button>
      <button
        type="button"
        className={"studio-step-tab" + (activeTab === "publish" ? " active" : "")}
        aria-current={activeTab === "publish" ? "step" : undefined}
        onClick={() => setActiveTab("publish")}
      >
        <span className="studio-step-num">3</span>
        <Rocket size={15} aria-hidden="true" />
        <strong>预览与发布</strong>
        <span className={"studio-step-pill" + (game?.published || game?.wxExported ? " pass" : "")}>{publishBadge}</span>
      </button>
    </nav>

    {query.loading && <p role="status" className="studio-note">正在读取本地项目…</p>}
    {brief && <GameBriefModal brief={brief} onClose={()=>setBrief(undefined)} onTodos={()=>onNavigate("todos", brief.projectId, {gamePath:brief.gamePath})} />}
    {ws.error && <div className="studio-warning" role="alert"><p>{ws.error}</p>
      <button onClick={()=>void (ws.selectedPath ? ws.refreshState(ws.selectedPath) : ws.refreshList())}>重新读取工程</button></div>}
    {game && project && <aside className="workflow-context" aria-label="当前工程">
      <div><strong>{game.title}</strong><small>{ws.selectedPath} · {game.build ? "构建 " + game.build.buildId : "尚未构建"}</small></div>
      <div className="studio-buttons">
        <button disabled={!!busy} onClick={()=>onNavigate("todos",project.id,{gamePath:ws.selectedPath})}><ClipboardCheck size={15}/>工程待办</button>
        <button disabled={!!busy} onClick={draftTask}><Sparkles size={15}/>拟定开发任务</button>
        <button disabled={!!busy} onClick={()=>onNavigate("operations",project.id,{gamePath:ws.selectedPath})}>发行与运营<ArrowRight size={15}/></button>
      </div>
    </aside>}
    {query.error && <div className="studio-warning" role="alert">
      <strong>无法读取本地项目列表</strong>
      <p>{query.error}</p>
      <button onClick={() => void query.refresh()}>重试读取</button>
    </div>}
    {error && <div className="studio-warning" role="alert"><strong>操作未完成</strong><p>{error}</p></div>}
    {status && <p className="studio-feedback" role="status">{status}</p>}

    {project && showCreate && (
      <section className="studio-sheet studio-create-sheet" aria-label="新建双端游戏工程">
        <header className="studio-section-head">
          <div>
            <h2><Plus size={18} aria-hidden="true" />新建双端游戏工程</h2>
            <p>创建后请先在「① 立项与灵感」确认核心循环、触控手势与美术质感，再交给 AI 编码打磨。</p>
          </div>
        </header>
        <form className="studio-create-form" onSubmit={e => {
          e.preventDefault();
          void runAction("create", async () => {
            const created = await api<{ relativePath: string }>("game-studio/create", {
              projectId: project.id, gamePath: newPath.trim(), title: newTitle.trim(),
              template: newTemplate, orientation: newOrientation,
            });
            await ws.refreshList(created.relativePath);
            if (alive.current) {
              setShowCreate(false);
              setActiveTab("design");
              setStatus(`已创建《${newTitle.trim()}》（${created.relativePath}），请先确认立项规格再开始编码。`);
            }
          });
        }}>
          <label>项目内子目录<input value={newPath} onChange={e => setNewPath(e.target.value)} placeholder="如 lantern-meadow" required /></label>
          <label>游戏标题<input value={newTitle} onChange={e => setNewTitle(e.target.value)} placeholder="中文游戏名" required /></label>
          <label>基底模板
            <select value={newTemplate} onChange={e => setNewTemplate(e.target.value as "collector" | "voxel")}>
              <option value="collector">2D 收集（Canvas）</option>
              <option value="voxel">3D 体素（Three.js）</option>
            </select>
          </label>
          <label>屏幕方向
            <select value={newOrientation} onChange={e => setNewOrientation(e.target.value as "portrait" | "landscape")}>
              <option value="portrait">竖屏（推荐小游戏）</option>
              <option value="landscape">横屏</option>
            </select>
          </label>
          <div className="studio-buttons">
            <button className="primary" type="submit" disabled={!!busy}>{busy === "create" ? "创建中…" : "创建并进入立项"}</button>
            <button type="button" onClick={() => setShowCreate(false)}>取消</button>
          </div>
        </form>
      </section>
    )}

    {!query.loading && !query.error && !project && (
      <section className="studio-welcome">
        {activeTab === "design" ? <BookOpen size={28} aria-hidden="true" /> : activeTab === "publish" ? <Rocket size={28} aria-hidden="true" /> : <Gamepad2 size={28} aria-hidden="true" />}
        <h2>{projectId && !project ? "原项目已不可用" : rows.length ? "先选择一个本地项目" : "从绑定本地项目开始"}</h2>
        <p>{projectId && !project
          ? "项目可能已移除，或不是可用的本地业务项目。请从上方重新选择项目，或绑定本地项目。"
          : rows.length
            ? "从右上方选择项目，即可立项确认需求、采集参考案例、实时试玩体检并导出微信小游戏包。"
            : "先绑定一个本地游戏目录，即可开始立项共创、品质打磨与微信扫码发布；也可直接在下方试玩内置样例。"}</p>
        <div className="studio-buttons">
          <button className="primary" onClick={() => setBinding(true)}>绑定本地项目</button>
          {activeTab !== "craft" && <button onClick={() => setActiveTab("craft")}>试玩内置样例与下载模板</button>}
        </div>
      </section>
    )}

    {/* ==================== STEP 1: 立项与灵感 ==================== */}
    {!query.error && project && activeTab === "design" && (
      <div className="studio-step-pane">
        {game ? (
          <section className="studio-sheet" aria-label="游戏立项与需求确认单">
            <header className="studio-section-head">
              <div>
                <h2>
                  <ClipboardCheck size={19} aria-hidden="true" />
                  游戏立项与需求确认单 · 《{game.title}》
                  <span className={"studio-status " + (designConfirmed ? "pass" : "warn")}>
                    {designConfirmed ? "已明确确认" : "待确认需求"}
                  </span>
                </h2>
                <p>开写核心代码前先明确 5 大设计支柱，杜绝盲写导致的死板按钮墙、塑料暗沉材质与玩法跑偏。</p>
              </div>
              <div className="studio-buttons">
                <button type="button" onClick={() => void copyPrompt(buildIdeationDirective(), "已复制 AI 立项共创指令，可粘贴到工作对话让 Agent 与你确认需求。")}>
                  <Copy size={14} aria-hidden="true" />复制 AI 立项指令
                </button>
                <button type="button" disabled={!!busy} onClick={() => void runAction("save-draft", async () => {
                  const r = await api<{ state: GameState }>("game-studio/save-design", {
                    projectId: project.id, gamePath: ws.selectedPath, ...designDraft, confirmed: false,
                  });
                  if (alive.current) { ws.setGameState(r.state); setStatus("已保存立项设计草案。"); }
                })}>{busy === "save-draft" ? "保存中…" : "保存草案"}</button>
                <button type="button" className="primary" disabled={!!busy} onClick={() => void runAction("confirm-design", async () => {
                  const r = await api<{ state: GameState }>("game-studio/save-design", {
                    projectId: project.id, gamePath: ws.selectedPath, ...designDraft, confirmed: true, confirmedBy: "user",
                  });
                  if (alive.current) {
                    ws.setGameState(r.state);
                    setStatus("已确认《游戏立项与需求确认单》并同步至游戏中心！");
                  }
                })}>
                  <CheckCircle2 size={15} aria-hidden="true" />
                  {busy === "confirm-design" ? "确认中…" : designConfirmed ? "更新已确认规格" : "确认立项规格"}
                </button>
              </div>
            </header>

            <div className="studio-design-grid">
              <label>
                <span>1. 核心乐趣与 30 秒循环（必填）</span>
                <textarea
                  rows={2}
                  aria-label="核心乐趣与30秒循环"
                  value={designDraft.coreLoop}
                  onChange={e => setDesignDraft(d => ({ ...d, coreLoop: e.target.value }))}
                  placeholder="例：单指滑动搓洗满身泥巴的小猪，泡沫越搓越绵密，冲洗干净瞬间触发闪亮变身与欢呼"
                />
              </label>
              <label>
                <span>2. 操控手感与触控响应（必填 · 精简 HUD）</span>
                <textarea
                  rows={2}
                  aria-label="单指直觉触控手势"
                  value={designDraft.touchControls}
                  onChange={e => setDesignDraft(d => ({ ...d, touchControls: e.target.value }))}
                  placeholder="例：手指直接在小猪身体表面拖拽涂抹搓洗，拖到边缘顺滑转身，清泥达标自动进入花洒冲洗"
                />
              </label>
              <label>
                <span>3. 色彩调性与柔润材质（必填）</span>
                <textarea
                  rows={2}
                  aria-label="色彩调性与柔润材质"
                  value={designDraft.artStyle}
                  onChange={e => setDesignDraft(d => ({ ...d, artStyle: e.target.value }))}
                  placeholder="例：明快暖阳木桶浴场，角色采用粉润柔光卡通材质，深褐哑光泥块与洁净粉肤形成强视觉反差"
                />
              </label>
              <label>
                <span>4. 打击反馈、高光展示与声效层次</span>
                <textarea
                  rows={2}
                  aria-label="三段式爽感反馈与声效"
                  value={designDraft.juiceAndAudio}
                  onChange={e => setDesignDraft(d => ({ ...d, juiceAndAudio: e.target.value }))}
                  placeholder="例：触碰瞬间 Q 弹缩放回弹 + 绵密泡泡/水珠粒子 + 阶段表情变化 + WebAudio 气泡刷洗与通关和弦"
                />
              </label>
              <label>
                <span>5. 单局节奏、秒重开与微信胶囊避让</span>
                <textarea
                  rows={2}
                  aria-label="单局节奏与上架规格"
                  value={designDraft.sessionAndGoal}
                  onChange={e => setDesignDraft(d => ({ ...d, sessionAndGoal: e.target.value }))}
                  placeholder="例：45秒单局解压体验，结算旋转展示 1 秒后弹出清爽卡片支持一键重开，右上角严格留出微信胶囊安全区"
                />
              </label>
              <label>
                <span>6. 参考案例与竞品拆解笔记（可选）</span>
                <textarea
                  rows={2}
                  aria-label="参考案例拆解笔记"
                  value={designDraft.referenceNotes}
                  onChange={e => setDesignDraft(d => ({ ...d, referenceNotes: e.target.value }))}
                  placeholder="记录对标小游戏链接、截图要点、镜头距离或留存钩子…"
                />
              </label>
            </div>
          </section>
        ) : (
          <section className="studio-callout">
            <div>
              <strong>当前项目尚未创建双端 Studio 游戏工程</strong>
              <p>你可以先在下方采集参考案例并交由主控拆解待办，或直接新建工程填写《游戏立项与需求确认单》。</p>
            </div>
            <div className="studio-buttons">
              <button className="primary" onClick={() => setShowCreate(true)}><Plus size={15} aria-hidden="true" />新建工程</button>
              <button onClick={() => void copyPrompt(buildIdeationDirective(), "已复制 AI 立项共创指令。")}>
                <Copy size={14} aria-hidden="true" />复制 AI 立项指令
              </button>
            </div>
          </section>
        )}

        {query.value && (
          <ProjectLibrarySection
            key={project.id}
            id={project.id}
            model={query.value.model}
            onTodos={() => onNavigate("todos", project.id)}
            onController={() => onNavigate("controller")}
            onReloadProjects={() => void query.refresh()}
          />
        )}
      </div>
    )}

    {/* ==================== STEP 2: 制作与打磨 ==================== */}
    {!query.error && activeTab === "craft" && (
      <div className="studio-step-pane">
        {project && !game && !showCreate && (
          <section className="studio-callout">
            <div>
              <strong>
                {env?.isWorkbenchRepo
                  ? "当前选中的是 dsh-work 工作台插件仓库（请勿在此目录直接创建小游戏）"
                  : `工作区工程 · ${project.name}`}
              </strong>
              <p>
                {env?.isWorkbenchRepo
                  ? "小游戏应放在独立的游戏工作区目录（如 weixin-game）。你可以一键接入下方已发现的小游戏，或绑定新的游戏目录。"
                  : "当前项目尚未发现双端 Studio 工程，可一键新建 2D/3D 工程，或直接接入其他已打开工作区中的小游戏。"}
              </p>
              {discoveredGames.length > 0 && (
                <div className="studio-discovered-list" role="list" aria-label="已发现的工作区小游戏">
                  {discoveredGames.map(dg => (
                    <div key={dg.id} className="studio-discovered-item" role="listitem">
                      <div>
                        <b>《{dg.title}》</b>
                        <span>{dg.projectName ? `${dg.projectName} · ` : ""}{dg.gamePath} · {dg.local.versionsCount} 版</span>
                      </div>
                      <button
                        type="button"
                        className="primary"
                        disabled={!!busy}
                        onClick={() => void adoptDiscoveredGame(dg)}
                      >
                        {busy === "adopt-" + dg.id ? "接入中…" : "一键接入并打磨"}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className="studio-buttons">
              {env?.isWorkbenchRepo ? (
                <button className="primary" onClick={() => setBinding(true)}>
                  <Plus size={15} aria-hidden="true" />绑定独立游戏工作区
                </button>
              ) : (
                <button className="primary" onClick={() => setShowCreate(true)}>
                  <Plus size={15} aria-hidden="true" />新建工程
                </button>
              )}
            </div>
          </section>
        )}

        {project && game && (
          <>
            {!designConfirmed && (
              <div className="studio-gate-banner" role="status">
                <div>
                  <AlertTriangle size={16} aria-hidden="true" />
                  <span><strong>立项需求尚未确认：</strong>建议先与用户明确核心循环、操控手感与材质光影，再大规模改写代码。</span>
                </div>
                <button type="button" onClick={() => setActiveTab("design")}>前往确认立项</button>
              </div>
            )}

            <div className="studio-craft-grid">
              <section className="studio-sheet" aria-label="构建、试玩与实机体检">
                <header className="studio-section-head">
                  <div>
                    <h2><Gamepad2 size={19} aria-hidden="true" />《{game.title}》</h2>
                    <p>
                      {game.relativePath} · {game.template === "voxel" ? "3D 体素" : "2D 收集"} · {game.orientation === "landscape" ? "横屏" : "竖屏"}
                      {game.build ? ` · 构建 ${game.build.buildId} (${formatBytes(game.build.bytes)})` : " · 待构建"}
                    </p>
                  </div>
                  <div className="studio-buttons">
                    <button
                      className="primary"
                      disabled={!!busy}
                      onClick={() => void runAction("build-and-check", async () => {
                        await api("game-studio/build", {
                          projectId: project.id, gamePath: ws.selectedPath, note: buildNote.trim() || "工作台打磨体检",
                        });
                        const r = await api<{
                          passed: boolean;
                          errors: unknown[];
                          phases: unknown[];
                          fps?: { avg?: number; min?: number };
                          quality?: GameState["quality"];
                          shotPreviews?: Record<string, string>;
                          state?: GameState;
                        }>("game-studio/playtest", {
                          projectId: project.id, gamePath: ws.selectedPath, platform: "wechat", seconds: 8,
                        });
                        if (alive.current) {
                          if (r.state) ws.setGameState(r.state);
                          else await ws.refreshState(ws.selectedPath);
                          setBuildNote("");
                          setPlaytestShots(r.shotPreviews);
                          const fpsInfo = r.fps?.avg ? ` · 平均 ${r.fps.avg} FPS` : "";
                          const qInfo = r.quality ? ` · 品质 ${r.quality.grade} (${r.quality.score}分)` : "";
                          setPlaytestSummary(`微信视口体检${r.passed ? "通过" : "发现异常"}（报错 ${r.errors.length} 条${fpsInfo}${qInfo}）`);
                          if (playingLive) await loadLivePreview(ws.selectedPath);
                        }
                      })}
                    >
                      <Sparkles size={15} aria-hidden="true" />
                      {busy === "build-and-check" ? "构建并体检中…" : "一键构建并体检"}
                    </button>
                    <button disabled={!!busy || !game.build} onClick={() => {
                      if (playingLive) { setPlayingLive(false); return; }
                      void runAction("live", () => loadLivePreview(ws.selectedPath));
                    }}>
                      {playingLive ? <><Square size={14} aria-hidden="true" />关闭试玩</> : <><Play size={14} aria-hidden="true" />{busy === "live" ? "载入中…" : "在线试玩"}</>}
                    </button>
                  </div>
                </header>

                <div className="studio-compact-toolbar">
                  <input
                    value={buildNote}
                    onChange={e => setBuildNote(e.target.value)}
                    placeholder="版本打磨备注（如：改为单指直觉搓洗、提亮暖光材质、避让胶囊）"
                    aria-label="版本备注"
                  />
                  <button disabled={!!busy} onClick={() => void runAction("build", async () => {
                    const r = await api<{ build: { buildId: string }; state: GameState }>("game-studio/build", {
                      projectId: project.id, gamePath: ws.selectedPath, note: buildNote.trim() || undefined,
                    });
                    if (alive.current) {
                      ws.setGameState(r.state);
                      setBuildNote("");
                      setStatus(`构建完成（${r.build.buildId}），已保存版本快照。`);
                      if (playingLive) await loadLivePreview(ws.selectedPath);
                    }
                  })}><Hammer size={14} aria-hidden="true" />{busy === "build" ? "构建中…" : "仅构建"}</button>
                  {game.versions.length > 1 && <>
                    <select aria-label="历史版本" value={restoreVersion} onChange={e => setRestoreVersion(Number(e.target.value))}>
                      {game.versions.map(v => <option key={v.number} value={v.number}>v{v.number} · {v.note || v.buildId}</option>)}
                    </select>
                    <button disabled={!!busy} onClick={() => void runAction("restore", async () => {
                      const r = await api<{ restored: number; state: GameState }>("game-studio/restore", {
                        projectId: project.id, gamePath: ws.selectedPath, version: restoreVersion,
                      });
                      if (alive.current) {
                        ws.setGameState(r.state);
                        setStatus(`已回退到版本 v${r.restored}。`);
                        if (playingLive) await loadLivePreview(ws.selectedPath);
                      }
                    })}><RotateCcw size={14} aria-hidden="true" />回退</button>
                  </>}
                </div>

                {playingLive && liveUrl && (
                  <div className="studio-live-stage">
                    <div className="studio-live-bar">
                      <span>实时沙箱试玩（禁止外部联网 · 模拟触控交互）</span>
                      <div className="studio-buttons">
                        <button type="button" onClick={() => { setLiveError(""); setLiveKey(k => k + 1); }}>
                          <RotateCcw size={13} aria-hidden="true" />重开一局
                        </button>
                        <button type="button" disabled={!!busy} onClick={() => void runAction("export-html", async () => {
                          const r = await api<{ html: string }>("game-studio/export", { projectId: project.id, gamePath: ws.selectedPath });
                          downloadBlob(new Blob([r.html], { type: "text/html;charset=utf-8" }), `${game.title}.html`);
                        })}><Download size={13} aria-hidden="true" />下载 HTML</button>
                      </div>
                    </div>
                    {liveError && (
                      <div className="studio-banner error" role="alert">
                        <AlertTriangle size={15} aria-hidden="true" />
                        <span>试玩运行异常：{liveError}</span>
                      </div>
                    )}
                    <div className={"studio-live-frame " + (game.orientation === "landscape" ? "landscape" : "portrait")}>
                      <iframe
                        ref={liveFrameRef}
                        key={liveKey}
                        title={`实时试玩：${game.title}`}
                        sandbox="allow-scripts"
                        src={`${liveUrl}&v=${liveKey}`}
                      />
                    </div>
                  </div>
                )}

                {playtestSummary && (
                  <div className="studio-report" role="status">
                    <p><strong>{playtestSummary}</strong></p>
                    {playtestShots && Object.keys(playtestShots).length > 0 && (
                      <div className="studio-shots">
                        {Object.entries(playtestShots).map(([k, src]) => (
                          <figure key={k}>
                            <img src={src} alt={SHOT_LABELS[k] ?? k} />
                            <figcaption>{SHOT_LABELS[k] ?? k}</figcaption>
                          </figure>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </section>

              <section className="studio-sheet studio-quality-card" aria-label="上架品质把控">
                <header className="studio-quality-head">
                  <div>
                    <h2><ShieldCheck size={19} aria-hidden="true" />上架品质 6 维把控</h2>
                    <p>围绕需求确认、胶囊避让、直觉触控、60FPS 流畅度与多轮打磨自动评分。</p>
                  </div>
                  {quality && (
                    <div className={"studio-grade-badge grade-" + quality.grade.toLowerCase()}>
                      <b>{quality.grade}</b>
                      <span>{quality.score} 分</span>
                    </div>
                  )}
                </header>

                {quality ? (
                  <>
                    <div className={"studio-shelf-verdict " + (quality.readyForShelf ? "ready" : "pending")}>
                      {quality.readyForShelf
                        ? <><CheckCircle2 size={16} aria-hidden="true" /><span>已达可上架标准（无阻塞项，已完成多轮验证）</span></>
                        : <><AlertTriangle size={16} aria-hidden="true" /><span>尚未达到上架标准，请结合下方诊断继续打磨</span></>}
                    </div>

                    <ul className="studio-quality-checks">
                      {quality.checks.map(chk => (
                        <li key={chk.id} className={"status-" + chk.status}>
                          <span className={"studio-status " + chk.status}>
                            {chk.status === "pass" ? "达标" : chk.status === "warn" ? "待优" : "阻塞"}
                          </span>
                          <div>
                            <strong>{chk.label}</strong>
                            <p>{chk.detail}</p>
                          </div>
                        </li>
                      ))}
                    </ul>

                    {quality.blockers.length > 0 && (
                      <div className="studio-quality-notes blockers">
                        <strong>需优先解决的阻塞项</strong>
                        <ul>{quality.blockers.map((b, i) => <li key={i}>{b}</li>)}</ul>
                      </div>
                    )}

                    {quality.suggestions.length > 0 && (
                      <div className="studio-quality-notes">
                        <strong>主动打磨建议</strong>
                        <ul>{quality.suggestions.map((s, i) => <li key={i}>{s}</li>)}</ul>
                      </div>
                    )}
                  </>
                ) : (
                  <p className="studio-note">点击左侧「一键构建并体检」，即可在微信小游戏视口下自动实测帧率、胶囊安全区与 UI 重叠情况。</p>
                )}

                <div className="studio-actionbar">
                  <button
                    type="button"
                    className={!quality?.readyForShelf ? "primary" : undefined}
                    onClick={() => void copyPrompt("游戏工程 " + ws.selectedPath + "\n" + buildPolishDirective(), "已复制 AI 打磨指令。")}
                  >
                    <Copy size={14} aria-hidden="true" />复制 AI 打磨指令
                  </button>
                  <button
                    type="button"
                    disabled={!!busy}
                    onClick={draftTask}>
                    <ClipboardCheck size={14} aria-hidden="true" />转入开发待办
                  </button>
                  <button type="button" onClick={() => setActiveTab("publish")}>
                    前往预览与发布<ArrowRight size={14} aria-hidden="true" />
                  </button>
                </div>
              </section>
            </div>

            <section className="studio-sheet" aria-label="素材槽位与 AI 生图">
              <header className="studio-section-head">
                <div>
                  <h2><ImagePlus size={18} aria-hidden="true" />素材槽位与 AI 生图</h2>
                  <p>选择槽位生成候选图（Gemini / OpenAI / Codex），选中即应用并保留上一版回退。</p>
                </div>
                <div className="studio-buttons">
                  <select aria-label="素材槽位" value={activeSlot} onChange={e => setActiveSlot(e.target.value)}>
                    {Object.entries(game.slots).map(([k, s]) => <option key={k} value={k}>{s.label} ({k} · {s.size[0]}×{s.size[1]})</option>)}
                  </select>
                  <input
                    value={assetPrompt}
                    onChange={e => setAssetPrompt(e.target.value)}
                    placeholder="描述画面，如：暖光圆润粉嫩小猪角色精灵，干净透明背景"
                    aria-label="生图描述"
                    style={{ width: 260 }}
                  />
                  <button
                    className="primary"
                    disabled={!!busy || !activeSlot || !assetPrompt.trim() || (!ws.env?.openai && !ws.env?.gemini && !ws.env?.codex)}
                    onClick={() => void runAction("gen-asset", async () => {
                      const r = await api<{ state: GameState; candidates: unknown[] }>("game-studio/generate-asset", {
                        projectId: project.id, gamePath: ws.selectedPath, slot: activeSlot, prompt: assetPrompt.trim(), count: 2,
                      });
                      if (alive.current) { ws.setGameState(r.state); setStatus(`已为「${activeSlot}」生成 ${r.candidates.length} 张候选图。`); }
                    })}
                  >
                    <Sparkles size={15} aria-hidden="true" />{busy === "gen-asset" ? "生图中…" : "生成候选"}
                  </button>
                </div>
              </header>

              <div className="studio-slots-grid">
                {Object.entries(game.slots).map(([slotKey, slot]) => <article
                  key={slotKey}
                  className={"studio-slot-card" + (activeSlot === slotKey ? " selected" : "")}
                  onClick={() => setActiveSlot(slotKey)}
                >
                  <header>
                    <strong>{slot.label}</strong>
                    <span className="badge">{slot.record?.source ?? "template"}</span>
                    {slot.history > 0 && <button type="button" disabled={!!busy} onClick={e => {
                      e.stopPropagation();
                      void runAction("revert-" + slotKey, async () => {
                        const r = await api<{ state: GameState }>("game-studio/revert-asset", {
                          projectId: project.id, gamePath: ws.selectedPath, slot: slotKey,
                        });
                        if (alive.current) { ws.setGameState(r.state); setStatus(`已退回「${slotKey}」上一版素材。`); }
                      });
                    }}>退回</button>}
                  </header>
                  {slot.currentPreview && <img className="studio-slot-thumb" src={slot.currentPreview} alt={slot.label} />}
                  {slot.candidates.length > 0 && <div className="studio-candidates">
                    {slot.candidates.slice(-4).map(c => <div key={c.id} className="studio-candidate">
                      {c.preview && <img src={c.preview} alt={`候选 #${c.number}`} />}
                      <button type="button" disabled={!!busy} onClick={e => {
                        e.stopPropagation();
                        void runAction("apply-" + c.id, async () => {
                          const r = await api<{ state: GameState }>("game-studio/apply-asset", {
                            projectId: project.id, gamePath: ws.selectedPath, slot: slotKey, candidate: c.id,
                          });
                          if (alive.current) { ws.setGameState(r.state); setStatus(`已将候选 #${c.number} 应用到「${slotKey}」。`); }
                        });
                      }}>应用 #{c.number}</button>
                    </div>)}
                  </div>}
                </article>)}
              </div>
            </section>
          </>
        )}

        <StarterTemplatesSection defaultOpen={!game} />
      </div>
    )}

    {/* ==================== STEP 3: 预览与发布 ==================== */}
    {!query.error && project && activeTab === "publish" && (
      <div className="studio-tools">
        <section className="studio-sheet studio-check" aria-label="微信小游戏交付与预检">
          <header className="studio-section-head">
            <div>
              <h2><FileCheck2 size={19} aria-hidden="true" />微信包导出与开发版上传</h2>
              <p>
                项目：{project.name}{ws.selectedPath ? `（${ws.selectedPath}）` : ""}
                {env ? ` · 微信开发者工具 CLI：${env.wechatCli ? "就绪" : "未检测到"}` : ""}
              </p>
            </div>
          </header>

          <div className="studio-tool-row">
            <div>
              <h3>{game ? "导出 wx-minigame/ 并自动预检" : "微信工程本地预检"}</h3>
              <p>
                {game
                  ? "一步生成微信小游戏包并核验 4 MiB 首包预算与基础配置；不代替真机验收。"
                  : "读取本地工程的文件结构与包体预算；不上传文件，也不代替真机验收。"}
              </p>
            </div>
            <div className="studio-buttons">
              {game && (
                <>
                  <input value={wxAppId} onChange={e => setWxAppId(e.target.value)} placeholder="AppID（wx...，可选）" aria-label="微信 AppID" style={{ width: 165 }} />
                  <button className="primary" disabled={!!busy} onClick={() => void runAction("export-wx", async () => {
                    const r = await api<{ packageBytes: number; preflight?: Preflight; state: GameState }>("game-studio/export-wechat", {
                      projectId: project.id, gamePath: ws.selectedPath, appid: wxAppId.trim() || undefined,
                    });
                    if (alive.current) {
                      ws.setGameState(r.state);
                      if (r.preflight) setReport(r.preflight);
                      setStatus(`已导出 wx-minigame/（${formatBytes(r.packageBytes)}）并完成包体预检。`);
                    }
                  })}>{busy === "export-wx" ? "导出预检中…" : "一键导出并预检微信包"}</button>
                </>
              )}
              <button className={!game ? "primary" : undefined} disabled={!!busy} onClick={() => void runAction("check", async () => {
                setReport(undefined);
                const r = await api<Preflight>("game-studio/preflight", {
                  projectId: project.id, ...(ws.selectedPath ? { gamePath: ws.selectedPath } : {}),
                });
                if (alive.current) setReport(r);
              })}>{busy === "check" ? "正在检查…" : "检查本地工程"}</button>
            </div>
          </div>

          {report && <div className="studio-report" role="status">
            <header><span className={"studio-status " + report.verdict}>{preflightStatusNames[report.verdict]}</span><b>{formatBytes(report.bytes)} / {formatBytes(report.budget)}</b></header>
            <p>{report.root}</p>
            <ul>{report.checks.map((c, i) => <li key={i}><span className={"studio-status " + c.status}>{c.status === "pass" && <Check size={12} aria-hidden="true" />}{preflightStatusNames[c.status]}</span><div><b>{c.label}</b><p>{c.detail}</p></div></li>)}</ul>
          </div>}

          {game && <div className="studio-tool-row">
            <div>
              <h3>微信真机扫码预览（自己秒测 · 免登后台）</h3>
              <p>自动构建最新代码并调用本机微信开发者工具生成预览二维码，手机微信直接扫码即玩（有效期约 25 分钟；需开发者工具已登录并开启服务端口）。</p>
            </div>
            <div className="studio-buttons">
              <input value={wxAppId} onChange={e => setWxAppId(e.target.value)} placeholder="正式 AppID（wx...）" aria-label="真机预览 AppID" style={{ width: 175 }} />
              <button className="primary" disabled={!!busy || !env?.wechatCli} onClick={() => void runAction("preview-wx", async () => {
                const r = await api<{
                  qrDataUrl: string;
                  appid: string;
                  createdAt: string;
                  expiresAt: string;
                  packageBytes: number;
                  preflight?: Preflight;
                  state: GameState;
                }>("game-studio/preview-wechat", {
                  projectId: project.id,
                  gamePath: ws.selectedPath,
                  appid: wxAppId.trim() || undefined,
                });
                if (alive.current) {
                  ws.setGameState(r.state);
                  if (r.preflight) setReport(r.preflight);
                  setWxAppId(r.appid);
                  setWxPreview({
                    appid: r.appid,
                    qrFile: ".studio/preview-qr.png",
                    qrDataUrl: r.qrDataUrl,
                    createdAt: r.createdAt,
                    expiresAt: r.expiresAt,
                    packageBytes: r.packageBytes,
                  });
                  setStatus(`已生成《${game.title}》微信真机预览二维码（包体 ${formatBytes(r.packageBytes)}），请直接用手机微信扫码试玩。`);
                }
              })}>
                {busy === "preview-wx" ? "生成预览码中…" : (wxPreview?.qrDataUrl ? "刷新真机预览码" : "生成真机预览码")}
              </button>
            </div>
          </div>}

          {game && wxPreview?.qrDataUrl && (
            <div className="studio-qr-preview" role="region" aria-label="微信真机预览二维码">
              {!wxExpired && wxPreview.appid === wxAppId && <img src={wxPreview.qrDataUrl} alt={`《${game.title}》微信真机预览二维码`} />}
              <div>
                <strong>{wxExpired || wxPreview.appid !== wxAppId ? "预览码已过期或 AppID 已变更，请刷新。" : `微信扫码试玩《${game.title}》`}</strong>
                <p>AppID：<code>{wxPreview.appid}</code> · 包体：{formatBytes(wxPreview.packageBytes)}</p>
                <p className="studio-muted">
                  有效至 {new Date(wxPreview.expiresAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}（过期点击上方「刷新真机预览码」即可重新生成；若需发给多位好友长期试玩，请使用下方「上传微信体验版」并在公众平台添加体验成员）。
                </p>
              </div>
            </div>
          )}

          {game && <div className="studio-tool-row">
            <div>
              <h3>上传微信开发版</h3>
              <p>{game.wxExported ? "填写正式 AppID 和版本号。上传后需在微信公众平台另行设置体验版。" : "请先点击上方「一键导出并预检微信包」生成 wx-minigame/。"}</p>
            </div>
            <div className="studio-buttons">
              <input value={wxVersion} onChange={e => setWxVersion(e.target.value)} placeholder="1.0.0" aria-label="开发版版本号" style={{ width: 88 }} />
              <input value={wxDesc} onChange={e => setWxDesc(e.target.value)} placeholder="更新说明（可选）" aria-label="开发版说明" style={{ width: 170 }} />
              <button className="primary" disabled={!!busy || !game.wxExported || !env?.wechatCli} onClick={() => void runAction("upload-wx", async () => {
                const r = await api<{ status: string; confirmationToken?: string; next: string }>("game-studio/upload-wechat", {
                  projectId: project.id, gamePath: ws.selectedPath, version: wxVersion.trim(),
                  desc: wxDesc.trim() || undefined, appid: wxAppId.trim() || undefined,
                  confirmToken: wxConfirmToken.trim() || undefined,
                });
                if (alive.current) {
                  if (r.status === "confirmation_required" && r.confirmationToken) {
                    setWxConfirmToken(r.confirmationToken);
                    setStatus("请在微信开发者工具窗口确认，再点「继续核验上传」。");
                  } else {
                    setWxConfirmToken("");
                    setStatus(`微信开发版 v${wxVersion} 已上传。${r.next}`);
                  }
                }
              })}><Upload size={14} aria-hidden="true" />{busy === "upload-wx" ? "上传中…" : wxConfirmToken ? "继续核验上传" : "上传开发版"}</button>
            </div>
          </div>}
        </section>

        <section className="studio-sheet" aria-label="手机扫码试玩与公开网页发布">
          <header className="studio-section-head">
            <div>
              <h2><Rocket size={19} aria-hidden="true" />手机扫码试玩与公开网页发布</h2>
              <p>
                {game ? `当前工程：《${game.title}》（${game.relativePath}）` : `当前项目：${project.name}`}
                {env ? ` · gh ${env.ghLogin ? `@${env.ghLogin}` : env.gh ? "未登录" : "未安装"} · 隧道 ${env.cloudflared ? "就绪" : "未安装"}` : ""}
              </p>
            </div>
          </header>

          <div className="studio-tool-row">
            <div>
              <h3>临时手机扫码预览</h3>
              <p>启动只读预览服务（默认 30 分钟自动关闭），支持同局域网或 cloudflared 临时公网扫码试玩。</p>
            </div>
            <div className="studio-buttons">
              <button disabled={!!busy || !game?.build} onClick={() => void runAction("share-lan", async () => {
                const r = await api<{ state: GameState }>("game-studio/share", {
                  projectId: project.id, gamePath: ws.selectedPath, action: "start", scope: "lan", minutes: 30,
                });
                if (alive.current) { ws.setGameState(r.state); setStatus("已开启局域网扫码预览。"); }
              })}>开启局域网扫码</button>
              <button disabled={!!busy || !game?.build || !env?.cloudflared} onClick={() => void runAction("share-pub", async () => {
                const r = await api<{ state: GameState }>("game-studio/share", {
                  projectId: project.id, gamePath: ws.selectedPath, action: "start", scope: "public", minutes: 30,
                });
                if (alive.current) { ws.setGameState(r.state); setStatus("已开启公网临时扫码预览。"); }
              })}><Globe size={14} aria-hidden="true" />开启公网扫码</button>
              {game?.share && <button disabled={!!busy} onClick={() => void runAction("share-stop", async () => {
                const r = await api<{ state: GameState }>("game-studio/share", {
                  projectId: project.id, gamePath: ws.selectedPath, action: "stop",
                });
                if (alive.current) { ws.setGameState(r.state); setStatus("已关闭临时预览服务。"); }
              })}>停止分享</button>}
            </div>
          </div>

          {game?.share && <div className="studio-share-box">
            <img alt="预览二维码" src={"data:image/svg+xml;charset=utf-8," + encodeURIComponent(game.share.qrSvg)} />
            <div>
              <p><a href={game.share.url} target="_blank" rel="noopener noreferrer">{game.share.url}</a></p>
              <small>有效期至 {new Date(game.share.expiresAt).toLocaleString("zh-CN")}</small>
            </div>
          </div>}

          <div className="studio-tool-row">
            <div>
              <h3>一键发布到 GitHub Pages</h3>
              <p>
                {game?.published ? <>
                  已上线：<a href={game.published.url} target="_blank" rel="noopener noreferrer">{game.published.url} <ExternalLink size={12} aria-hidden="true" /></a>（{game.published.repo} · {game.published.status}）
                </> : "通过本机已登录的 gh 发布到公开 GitHub Pages 仓库（默认 dsh-games）。"}
              </p>
            </div>
            <div className="studio-buttons">
              <input value={ghRepo} onChange={e => setGhRepo(e.target.value)} placeholder="仓库名 dsh-games" aria-label="GitHub 仓库名" style={{ width: 150 }} />
              <button className="primary" disabled={!!busy || !game?.build || !env?.ghLogin} onClick={() => void runAction("publish-game", async () => {
                const r = await api<{ url: string; status: string; state?: GameState }>("game-studio/publish", {
                  projectId: project.id, gamePath: ws.selectedPath, githubRepo: ghRepo.trim() || "dsh-games",
                });
                if (alive.current) { if (r.state) ws.setGameState(r.state); setStatus(`发布成功（${r.status}）：${r.url}`); }
              })}><Rocket size={15} aria-hidden="true" />{busy === "publish-game" ? "发布中…" : game?.published ? "更新线上版本" : "一键发布游戏"}</button>
              {game?.published && <button disabled={!!busy || !env?.ghLogin} onClick={() => void runAction("unpublish-game", async () => {
                const r = await api<{ url: string; state?: GameState }>("game-studio/publish", {
                  projectId: project.id, gamePath: ws.selectedPath, remove: true, githubRepo: ghRepo.trim() || "dsh-games",
                });
                if (alive.current) { if (r.state) ws.setGameState(r.state); setStatus(`已从线上移除：${r.url}`); }
              })}>下架</button>}
              <button disabled={!!busy || !ws.games.some(g => g.built) || !env?.ghLogin} onClick={() => void runAction("publish-wall", async () => {
                const r = await api<{ url: string }>("game-studio/publish", {
                  projectId: project.id, wall: true, githubRepo: ghRepo.trim() || "dsh-games",
                });
                if (alive.current) setStatus(`在线游戏墙已发布：${r.url}`);
              })}>发布游戏墙</button>
            </div>
          </div>

          <div className="studio-tool-row">
            <div>
              <h3>离线网页版归档</h3>
              <p>取回当前项目已构建的单文件 HTML，或将多款已构建游戏合并为离线游戏墙。</p>
            </div>
            <div className="studio-buttons">
              <button disabled={!!busy} onClick={() => void runAction("html", async () => {
                const r = await api<{ html: string; bytes: number }>("game-studio/playable", {
                  projectId: project.id, ...(ws.selectedPath ? { gamePath: ws.selectedPath } : {}),
                });
                downloadBlob(new Blob([r.html], { type: "text/html;charset=utf-8" }), "game-preview.html");
                if (alive.current) setStatus(`已下载网页版（${formatBytes(r.bytes)}）。`);
              })}><Download size={15} aria-hidden="true" />{busy === "html" ? "正在打包…" : "取回已构建的网页版"}</button>
              {ws.games.some(g => g.built) && <button disabled={!!busy} onClick={() => void runAction("wall", async () => {
                const r = await api<{ html: string; count: number; bytes: number }>("game-studio/export-wall", { projectId: project.id });
                downloadBlob(new Blob([r.html], { type: "text/html;charset=utf-8" }), "game-wall.html");
                if (alive.current) setStatus(`已导出游戏墙（收录 ${r.count} 款游戏，${formatBytes(r.bytes)}）。`);
              })}><Download size={14} aria-hidden="true" />导出离线游戏墙</button>}
            </div>
          </div>
        </section>
      </div>
    )}

    {binding && <BindLocalProjectModal
      onClose={() => setBinding(false)}
      onComplete={async newId => {
        onSelectProject(newId);
        setBinding(false);
        await query.refresh();
      }}
    />}
  </div>;
}
