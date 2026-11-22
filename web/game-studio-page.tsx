import { useEffect, useRef, useState } from "react";
import {
  ArrowRight, Download, Gamepad2, Hammer, ImagePlus,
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
}: {
  projectId?: string;
  onSelectProject: (id: string | undefined) => void;
  onNavigate: (view: StudioSection, projectId?: string) => void;
  onOpenController?: () => void;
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
  const [restoreVersion, setRestoreVersion] = useState<number>(1);
  const [liveHtml, setLiveHtml] = useState("");
  const [liveKey, setLiveKey] = useState(0);
  const [playingLive, setPlayingLive] = useState(false);

  const [activeSlot, setActiveSlot] = useState("");
  const [assetPrompt, setAssetPrompt] = useState("");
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
    const firstVer = ws.gameState?.versions[0]?.number ?? 1;
    setRestoreVersion(firstVer);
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
      subtitle="人机协同创作：在对话中让 AI 改代码，在工坊实时试玩、生图与管理版本"
      rows={rows}
      project={project}
      loading={query.loading}
      games={ws.games}
      selectedGamePath={ws.selectedPath}
      onSelectGamePath={ws.setSelectedPath}
      onSelectProject={select}
      onRefreshProjects={() => void query.refresh()}
      onBindProject={() => setBinding(true)}
    />

    {error && <div className="studio-warning" role="alert"><strong>操作未完成</strong><p>{error}</p></div>}
    {status && <p className="studio-feedback" role="status">{status}</p>}

    {project && (
      <section className="studio-sheet">
        <header className="studio-section-head">
          <div>
            <h2><Gamepad2 size={19} aria-hidden="true" />{game ? `《${game.title}》` : `工作区工程 · ${project.name}`}</h2>
            <p>
              {game
                ? `${game.relativePath} · ${game.template === "voxel" ? "3D 体素" : "2D 收集"} · ${game.orientation === "landscape" ? "横屏" : "竖屏"}${game.build ? ` · 最新构建 ${game.build.buildId} (${formatBytes(game.build.bytes)})` : " · 待构建"}`
                : "当前项目尚未发现双端 Studio 工程，可一键新建，或直接使用下方原生模板。"}
            </p>
          </div>
          <div className="studio-buttons">
            {game && (
              <button className="primary" disabled={!!busy || !game.build} onClick={() => {
                if (playingLive) { setPlayingLive(false); return; }
                void runAction("live", () => loadLivePreview(ws.selectedPath));
              }}>
                {playingLive ? <><Square size={14} aria-hidden="true" />关闭试玩</> : <><Play size={14} aria-hidden="true" />{busy === "live" ? "载入中…" : "试玩当前版本"}</>}
              </button>
            )}
            <button className={!game ? "primary" : undefined} disabled={!!busy} onClick={() => setShowCreate(v => !v)}>
              <Plus size={15} aria-hidden="true" />{showCreate ? "收起新建" : "新建双端工程"}
            </button>
            <button disabled={!!busy || ws.loadingList} onClick={() => void runAction("scan", () => ws.refreshList(ws.selectedPath))}>
              <RefreshCw size={15} aria-hidden="true" />刷新
            </button>
            {game && (
              <button onClick={() => onNavigate("publish", project.id)}>
                预览与发布<ArrowRight size={15} aria-hidden="true" />
              </button>
            )}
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
          <label>模板
            <select value={newTemplate} onChange={e => setNewTemplate(e.target.value as "collector" | "voxel")}>
              <option value="collector">2D · 俯视收集</option>
              <option value="voxel">3D · 体素关卡</option>
            </select>
          </label>
          <label>方向
            <select value={newOrientation} onChange={e => setNewOrientation(e.target.value as "portrait" | "landscape")}>
              <option value="portrait">竖屏</option>
              <option value="landscape">横屏</option>
            </select>
          </label>
          <button className="primary" type="submit" disabled={!!busy}>{busy === "create" ? "创建中…" : "创建并构建"}</button>
        </form>}

        {playingLive && liveHtml && <div className="studio-player">
          <iframe key={liveKey} sandbox="allow-scripts" srcDoc={liveHtml} title={`实时试玩：${game?.title ?? ""}`} />
        </div>}

        {game && <>
          <div className="studio-tool-row">
            <div>
              <h3>构建与导出</h3>
              <p>重新打包 <code>dist/index.html</code> 并自动保存版本快照。</p>
            </div>
            <div className="studio-buttons">
              <input value={buildNote} onChange={e => setBuildNote(e.target.value)} placeholder="版本说明（可选）" aria-label="版本说明" style={{ width: 180 }} />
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
              <button disabled={!!busy || !game.build} onClick={() => void runAction("export-html", async () => {
                const r = await api<{ bytes: number; html: string }>("game-studio/export", { projectId: project.id, gamePath: ws.selectedPath });
                downloadBlob(new Blob([r.html], { type: "text/html;charset=utf-8" }), `${game.title}.html`);
                if (alive.current) setStatus(`已导出独立离线 HTML（${formatBytes(r.bytes)}）。`);
              })}><Download size={14} aria-hidden="true" />导出单页</button>
            </div>
          </div>

          <div className="studio-tool-row">
            <div>
              <h3>版本快照与自动体检</h3>
              <p>已记录 {game.versions.length} 个快照版本；可运行无头浏览器验证开局、脚本错误与外联。</p>
            </div>
            <div className="studio-buttons">
              {game.versions.length > 0 && <>
                <select aria-label="历史版本" value={restoreVersion} onChange={e => setRestoreVersion(Number(e.target.value))}>
                  {game.versions.slice(0, 12).map(v => <option key={v.number} value={v.number}>v{v.number} · {v.note || "构建"} ({v.buildId})</option>)}
                </select>
                <button disabled={!!busy} onClick={() => void runAction("restore", async () => {
                  const r = await api<{ restored: number; state: GameState }>("game-studio/restore", {
                    projectId: project.id, gamePath: ws.selectedPath, version: restoreVersion,
                  });
                  if (alive.current) {
                    ws.setGameState(r.state);
                    setStatus(`已还原到 v${r.restored}。`);
                    if (playingLive) await loadLivePreview(ws.selectedPath);
                  }
                })}><RotateCcw size={14} aria-hidden="true" />还原</button>
              </>}
              <button disabled={!!busy || !game.build} onClick={() => void runAction("playtest", async () => {
                const r = await api<{ passed: boolean; errors: unknown[]; phases: unknown[]; shotPreviews?: Record<string, string> }>("game-studio/playtest", {
                  projectId: project.id, gamePath: ws.selectedPath, platform: "wechat", seconds: 8,
                });
                if (alive.current) {
                  setPlaytestShots(r.shotPreviews);
                  setPlaytestSummary(`自动试玩${r.passed ? "通过" : "未通过"}（页面错误 ${r.errors.length}，阶段记录 ${r.phases.length}）`);
                }
              })}><Play size={14} aria-hidden="true" />{busy === "playtest" ? "试玩中…" : "Playwright 体检"}</button>
            </div>
          </div>

          {playtestSummary && <div className="studio-report" role="status">
            <p>{playtestSummary}</p>
            {playtestShots && <div className="studio-shots">
              {Object.entries(playtestShots).map(([k, src]) => <figure key={k}><img src={src} alt={k} /><figcaption>{k}</figcaption></figure>)}
            </div>}
          </div>}
        </>}
      </section>
    )}

    {project && game && (
      <section className="studio-sheet">
        <header className="studio-section-head">
          <div>
            <h2><ImagePlus size={18} aria-hidden="true" />素材槽位与 AI 生图</h2>
            <p>选择槽位生成候选图（OpenAI / Codex），选中即应用并保留上一版回退。</p>
          </div>
          <div className="studio-buttons">
            <select aria-label="素材槽位" value={activeSlot} onChange={e => setActiveSlot(e.target.value)}>
              {Object.entries(game.slots).map(([k, s]) => <option key={k} value={k}>{s.label} ({k} · {s.size[0]}×{s.size[1]})</option>)}
            </select>
            <input
              value={assetPrompt}
              onChange={e => setAssetPrompt(e.target.value)}
              placeholder="描述画面，如：手绘Q版发光小灯笼精灵"
              aria-label="生图描述"
              style={{ width: 240 }}
            />
            <button
              className="primary"
              disabled={!!busy || !activeSlot || !assetPrompt.trim() || (!ws.env?.openai && !ws.env?.codex)}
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
