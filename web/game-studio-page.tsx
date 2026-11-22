import { useEffect, useRef, useState } from "react";
import {
  ArrowRight, Download, Gamepad2, Hammer, History, ImagePlus,
  Play, Plus, RefreshCw, RotateCcw, Sparkles, Square,
} from "lucide-react";
import {
  BindLocalProjectModal, downloadBlob, formatBytes, StarterTemplatesSection,
  StudioHeader, useStudioProjects, useWorkspaceGames,
  type GameState, type StudioSection,
} from "./studio-shared.js";
import { api } from "./ui.js";
import "./game-studio.css";

export function GameStudioPage({
  projectId,
  onSelectProject,
  onNavigate,
  onOpenController,
}: {
  projectId?: string;
  onSelectProject: (id: string | undefined) => void;
  onNavigate: (view: StudioSection, projectId?: string) => void;
  onOpenController: () => void;
}) {
  const { query, rows, project, select } = useStudioProjects(projectId, onSelectProject);
  const ws = useWorkspaceGames(project?.id);

  const [binding, setBinding] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");

  const [showCreate, setShowCreate] = useState(false);
  const [newPath, setNewPath] = useState("my-game");
  const [newTitle, setNewTitle] = useState("提灯草甸");
  const [newTemplate, setNewTemplate] = useState<"collector" | "voxel">("collector");
  const [newOrientation, setNewOrientation] = useState<"portrait" | "landscape">("portrait");

  const [buildNote, setBuildNote] = useState("");
  const [liveHtml, setLiveHtml] = useState("");
  const [liveKey, setLiveKey] = useState(0);
  const [playingLive, setPlayingLive] = useState(false);

  const [activeSlot, setActiveSlot] = useState("");
  const [assetPrompt, setAssetPrompt] = useState("");
  const [assetProvider, setAssetProvider] = useState<"auto" | "openai" | "codex">("auto");
  const [playtestShots, setPlaytestShots] = useState<Record<string, string>>();
  const [playtestSummary, setPlaytestSummary] = useState("");

  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  useEffect(() => {
    setPlayingLive(false);
    setLiveHtml("");
    setPlaytestShots(undefined);
    setPlaytestSummary("");
    setError("");
    setStatus("");
  }, [project?.id, ws.selectedPath]);

  useEffect(() => {
    const keys = ws.gameState ? Object.keys(ws.gameState.slots) : [];
    setActiveSlot(prev => (prev && keys.includes(prev)) ? prev : (keys[0] ?? ""));
  }, [ws.gameState]);

  const runAction = async (tag: string, fn: () => Promise<void>) => {
    if (!project || busy) return;
    setBusy(tag); setError(""); setStatus("");
    try { await fn(); }
    catch (e) { if (alive.current) setError(e instanceof Error ? e.message : "操作失败，请重试。"); }
    finally { if (alive.current) setBusy(""); }
  };

  const loadLivePreview = async (gamePath: string) => {
    const res = await api<{ html: string; bytes: number }>("game-studio/playable", { projectId: project!.id, gamePath });
    if (alive.current) {
      setLiveHtml(res.html);
      setLiveKey(k => k + 1);
      setPlayingLive(true);
    }
  };

  const game = ws.gameState;

  return <div className="game-studio">
    <StudioHeader
      section="studio"
      title="游戏工坊"
      subtitle="人机协同创作：AI 改代码调参数，人在工坊实时试玩、生图与管理版本"
      rows={rows}
      project={project}
      loading={query.loading}
      onSelectProject={select}
      onRefreshProjects={() => void query.refresh()}
      onBindProject={() => setBinding(true)}
      onNavigate={onNavigate}
      onOpenController={onOpenController}
    />

    {error && <div className="studio-warning" role="alert"><strong>操作未完成</strong><p>{error}</p></div>}
    {status && <p className="studio-feedback" role="status">{status}</p>}

    {project ? (
      <section className="studio-sheet studio-workspace">
        <header className="studio-section-head">
          <div>
            <h2><Gamepad2 size={19} aria-hidden="true" />工作区游戏工程</h2>
            <p>
              当前项目：{project.name}
              {ws.games.length ? ` · 发现 ${ws.games.length} 个双端游戏工程` : " · 尚未发现双端工程，可一键新建或在原生对话中让 AI 生成"}
            </p>
          </div>
          <div className="studio-buttons">
            <button disabled={!!busy || ws.loadingList} onClick={() => void runAction("scan", () => ws.refreshList(ws.selectedPath))}>
              <RefreshCw size={15} aria-hidden="true" />扫描工程
            </button>
            <button className={ws.games.length ? undefined : "primary"} disabled={!!busy} onClick={() => setShowCreate(v => !v)}>
              <Plus size={15} aria-hidden="true" />{showCreate ? "收起新建" : "新建双端工程"}
            </button>
            {game && <button className="primary" onClick={() => onNavigate("publish", project.id)}>
              预览与发布<ArrowRight size={15} aria-hidden="true" />
            </button>}
          </div>
        </header>

        {showCreate && <form className="studio-inline-form" onSubmit={e => {
          e.preventDefault();
          void runAction("create", async () => {
            const res = await api<{ relativePath: string; title: string }>("game-studio/create", {
              projectId: project.id,
              gamePath: newPath.trim(),
              title: newTitle.trim(),
              template: newTemplate,
              orientation: newOrientation,
            });
            setShowCreate(false);
            await ws.refreshList(res.relativePath);
            if (alive.current) setStatus(`已创建并完成首次构建：《${res.title}》（${res.relativePath}）。`);
          });
        }}>
          <label>子目录<input required value={newPath} onChange={e => setNewPath(e.target.value)} placeholder="my-game" /></label>
          <label>游戏标题<input required value={newTitle} onChange={e => setNewTitle(e.target.value)} placeholder="提灯草甸" /></label>
          <label>玩法模板
            <select value={newTemplate} onChange={e => setNewTemplate(e.target.value as "collector" | "voxel")}>
              <option value="collector">2D · 俯视收集（collector）</option>
              <option value="voxel">3D · 体素关卡（voxel）</option>
            </select>
          </label>
          <label>屏幕方向
            <select value={newOrientation} onChange={e => setNewOrientation(e.target.value as "portrait" | "landscape")}>
              <option value="portrait">竖屏</option>
              <option value="landscape">横屏</option>
            </select>
          </label>
          <button className="primary" type="submit" disabled={!!busy}>{busy === "create" ? "创建中…" : "创建并构建"}</button>
        </form>}

        {ws.games.length > 0 && <div className="studio-game-strip">
          <label>选择游戏工程
            <select aria-label="选择游戏工程" value={ws.selectedPath} onChange={e => ws.setSelectedPath(e.target.value)}>
              {ws.games.map(g => <option key={g.relativePath} value={g.relativePath}>
                {g.title}（{g.relativePath} · {(g.dimension ?? "2d").toUpperCase()} · {g.orientation === "landscape" ? "横屏" : "竖屏"}{g.published ? " · 已上线" : ""}）
              </option>)}
            </select>
          </label>
          {game && <div className="studio-status-pills">
            <span className={"badge " + (game.build ? "ok" : "")}>{game.build ? `构建 ${game.build.buildId} · ${formatBytes(game.build.bytes)}` : "待构建"}</span>
            <span className="badge">{game.versions.length} 个快照</span>
            {game.wxExported && <span className="badge ok">微信包就绪</span>}
            {game.published && <span className="badge ok">已发布线上</span>}
          </div>}
        </div>}

        {game && <div className="studio-workbench-grid">
          <div className="studio-workbench-main">
            <section className="studio-card">
              <header className="studio-section-head">
                <div>
                  <h3><Play size={16} aria-hidden="true" /> 即时沙箱试玩与构建</h3>
                  <p>AI 修改 <code>game.js</code> / <code>game.json</code> 后，点击重新构建即可直接在隔离沙箱试玩验证。</p>
                </div>
                <div className="studio-buttons">
                  <button className="primary" disabled={!!busy || !game.build} onClick={() => {
                    if (playingLive) { setPlayingLive(false); return; }
                    void runAction("live", () => loadLivePreview(ws.selectedPath));
                  }}>
                    {playingLive ? <><Square size={14} aria-hidden="true" />关闭试玩</> : <><Play size={14} aria-hidden="true" />{busy === "live" ? "载入中…" : "试玩当前版本"}</>}
                  </button>
                  <button disabled={!!busy || !game.build} onClick={() => void runAction("export-html", async () => {
                    const r = await api<{ bytes: number; html: string }>("game-studio/export", { projectId: project.id, gamePath: ws.selectedPath });
                    downloadBlob(new Blob([r.html], { type: "text/html;charset=utf-8" }), `${game.title}.html`);
                    if (alive.current) setStatus(`已导出独立离线 HTML（${formatBytes(r.bytes)}）。`);
                  })}><Download size={14} aria-hidden="true" />导出单页</button>
                </div>
              </header>

              <div className="studio-build-bar">
                <input value={buildNote} onChange={e => setBuildNote(e.target.value)} placeholder="本次迭代说明（记录进版本快照，可选）" aria-label="版本说明" />
                <button disabled={!!busy} onClick={() => void runAction("build", async () => {
                  const r = await api<{ build: { buildId: string }; state: GameState }>("game-studio/build", {
                    projectId: project.id, gamePath: ws.selectedPath, note: buildNote.trim() || undefined,
                  });
                  if (alive.current) {
                    ws.setGameState(r.state);
                    setBuildNote("");
                    setStatus(`构建完成：${r.build.buildId}`);
                    if (playingLive) await loadLivePreview(ws.selectedPath);
                  }
                })}><Hammer size={14} aria-hidden="true" />{busy === "build" ? "构建中…" : "重新构建 HTML"}</button>
                <button disabled={!!busy || !game.build} onClick={() => void runAction("playtest", async () => {
                  const r = await api<{ passed: boolean; errors: unknown[]; phases: unknown[]; shotPreviews?: Record<string, string> }>("game-studio/playtest", {
                    projectId: project.id, gamePath: ws.selectedPath, platform: "wechat", seconds: 8,
                  });
                  if (alive.current) {
                    setPlaytestShots(r.shotPreviews);
                    setPlaytestSummary(`自动试玩${r.passed ? "通过" : "未通过"}（页面错误 ${r.errors.length}，采集阶段 ${r.phases.length}）`);
                  }
                })}><Play size={14} aria-hidden="true" />{busy === "playtest" ? "自动试玩中…" : "Playwright 体检"}</button>
              </div>

              {playingLive && liveHtml && <div className="studio-player">
                <iframe key={liveKey} sandbox="allow-scripts" srcDoc={liveHtml} title={`实时试玩：${game.title}`} />
              </div>}

              {playtestSummary && <div className="studio-report" role="status">
                <p>{playtestSummary}</p>
                {playtestShots && <div className="studio-shots">
                  {Object.entries(playtestShots).map(([k, src]) => <figure key={k}><img src={src} alt={k} /><figcaption>{k}</figcaption></figure>)}
                </div>}
              </div>}

              {game.versions.length > 0 && <details className="studio-versions">
                <summary><History size={14} aria-hidden="true" /> 版本快照时间线与一键回退（共 {game.versions.length} 版）</summary>
                <ul>{game.versions.slice(0, 10).map(v => <li key={v.number}>
                  <span><b>v{v.number}</b> · {v.note || "常规构建"} · <code>{v.buildId}</code> ({formatBytes(v.bytes)})</span>
                  <button disabled={!!busy} onClick={() => void runAction("restore-" + v.number, async () => {
                    const r = await api<{ restored: number; state: GameState }>("game-studio/restore", {
                      projectId: project.id, gamePath: ws.selectedPath, version: v.number,
                    });
                    if (alive.current) {
                      ws.setGameState(r.state);
                      setStatus(`已还原到 v${r.restored}（还原前改动已自动归档为新快照）。`);
                      if (playingLive) await loadLivePreview(ws.selectedPath);
                    }
                  })}><RotateCcw size={13} aria-hidden="true" />还原此版</button>
                </li>)}</ul>
              </details>}
            </section>
          </div>

          <aside className="studio-workbench-side">
            <section className="studio-card">
              <header className="studio-section-head">
                <div>
                  <h3><ImagePlus size={16} aria-hidden="true" /> AI 美术槽位工坊</h3>
                  <p>按槽位生成候选图，选中即应用并保留历史退回。</p>
                </div>
              </header>

              <div className="studio-asset-composer">
                <div className="studio-buttons">
                  <select aria-label="素材槽位" value={activeSlot} onChange={e => setActiveSlot(e.target.value)}>
                    {Object.entries(game.slots).map(([k, s]) => <option key={k} value={k}>{s.label} ({k} · {s.size[0]}×{s.size[1]})</option>)}
                  </select>
                  <select aria-label="生图服务" value={assetProvider} onChange={e => setAssetProvider(e.target.value as "auto" | "openai" | "codex")}>
                    <option value="auto">自动（OpenAI / Codex）</option>
                    <option value="openai">OpenAI</option>
                    <option value="codex">Codex CLI</option>
                  </select>
                </div>
                <textarea
                  rows={2}
                  value={assetPrompt}
                  onChange={e => setAssetPrompt(e.target.value)}
                  placeholder="描述希望生成的角色/道具/背景，如：发光小灯笼精灵，扁平手绘风"
                  aria-label="生图描述"
                />
                <button
                  className="primary"
                  disabled={!!busy || !activeSlot || !assetPrompt.trim() || (!ws.env?.openai && !ws.env?.codex)}
                  onClick={() => void runAction("gen-asset", async () => {
                    const r = await api<{ state: GameState; candidates: unknown[] }>("game-studio/generate-asset", {
                      projectId: project.id, gamePath: ws.selectedPath, slot: activeSlot,
                      prompt: assetPrompt.trim(), count: 2, provider: assetProvider,
                    });
                    if (alive.current) {
                      ws.setGameState(r.state);
                      setStatus(`已为「${activeSlot}」生成 ${r.candidates.length} 张候选图。`);
                    }
                  })}
                >
                  <Sparkles size={15} aria-hidden="true" />{busy === "gen-asset" ? "正在生成候选…" : "生成 2 张候选图"}
                </button>
                {ws.env && !ws.env.openai && !ws.env.codex && <small className="studio-muted">未检测到 OPENAI_API_KEY 或 Codex CLI，仍可手动替换 assets/ 目录图片。</small>}
              </div>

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
          </aside>
        </div>}
      </section>
    ) : !query.loading && (
      <section className="studio-welcome">
        <Gamepad2 size={28} aria-hidden="true" />
        <h2>{rows.length ? "选择一个本地项目进入游戏工坊" : "绑定本地项目，开始人机协同做游戏"}</h2>
        <p>{rows.length
          ? "从右上方选择已绑定的游戏目录，即可直接创建/构建工程、实时试玩并管理 AI 素材。"
          : "绑定一个本地项目目录即可使用完整双端工坊；也可以先在下方试玩内置 2D/3D 样例或下载原生模板。"}</p>
        <button className="primary" onClick={() => setBinding(true)}>绑定本地项目</button>
      </section>
    )}

    <StarterTemplatesSection defaultOpen={!game} />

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
