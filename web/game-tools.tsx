import { useCallback, useEffect, useRef, useState } from "react";
import {
  Archive, Box, Check, ChevronRight, Download, ExternalLink, FileCheck2,
  Gamepad2, Globe, Hammer, History, ImagePlus, Play, Plus, RefreshCw,
  Rocket, RotateCcw, Share2, Sparkles, Upload,
} from "lucide-react";
import { api } from "./ui.js";

type Status = "pass" | "warn" | "fail";
type Preflight = { verdict: Status; bytes: number; budget: number; root: string; checks: { label: string; status: Status; detail: string }[] };
type StudioEnv = { gh: boolean; ghLogin: string | null; cloudflared: boolean; wechatCli: boolean; openai: boolean; codex: boolean };
type ListedGame = {
  project: string; relativePath: string; title: string; template: string | null;
  dimension?: "2d" | "3d"; orientation: "portrait" | "landscape"; built: boolean;
  wxExported: boolean; versions: number; updatedAt: string; coverPreview?: string;
  published?: { url: string; siteUrl: string; repo: string; slug: string; publishedAt: string; status: string } | null;
};
type GameSlotCandidate = { id: string; number: number; file: string; prompt: string; createdAt: string; model: string; provider: string; pass: boolean; problems: string[]; preview?: string };
type GameSlotInfo = {
  label: string; file: string; size: [number, number]; transparent: boolean;
  record: { source: string; provider?: string; model?: string } | null;
  history: number; currentPreview?: string; candidates: GameSlotCandidate[];
};
type GameState = {
  relativePath: string; project: string; title: string; template: string; orientation: string;
  build: { buildId: string; bytes: number; builtAt: string } | null;
  wxExported: boolean;
  published: { url: string; siteUrl: string; repo: string; slug: string; publishedAt: string; buildId?: string; status: string } | null;
  slots: Record<string, GameSlotInfo>;
  spend: { openaiImages: number; openaiUsd: number; codexImages: number; codexTokens: number };
  versions: Array<{ number: number; note: string; createdAt: string; buildId: string; bytes: number }>;
  share: { url: string; qrSvg: string; expiresAt: string; scope: "lan" | "public" } | null;
  updatedAt: string;
};

const statusNames = { pass: "通过", warn: "需留意", fail: "未通过" };
const bytes = (n: number) => n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KiB` : `${(n / 1024 / 1024).toFixed(2)} MiB`;

function download(blob: Blob, name: string) {
  const href = URL.createObjectURL(blob), a = document.createElement("a");
  a.href = href; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 60_000);
}

function KitDownload({ file, label, primary = false }: { file: "starter.zip" | "engine.zip" | "collector.zip" | "voxel.zip"; label: string; primary?: boolean }) {
  const [busy, setBusy] = useState(false), [status, setStatus] = useState(""), [error, setError] = useState("");
  return <div className="studio-download">
    <button className={primary ? "primary" : undefined} disabled={busy} onClick={async () => {
      if (busy) return; setBusy(true); setStatus(""); setError("");
      try {
        const response = await fetch("./api/game-studio/" + file, { headers: { "X-Hikwork-Client": "1" }, signal: AbortSignal.timeout(60000) });
        if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || `下载失败（${response.status}）。`);
        download(await response.blob(), "game-studio-" + file);
        setStatus("已请求浏览器保存 ZIP。");
      } catch (e) {
        setError(e instanceof Error && !(e instanceof TypeError || e instanceof DOMException) ? e.message : "下载未完成，请检查连接后重试。");
      } finally { setBusy(false); }
    }}><Download size={16} aria-hidden="true" />{busy ? "正在下载…" : label}</button>
    {status && <small role="status">{status}</small>}
    {error && <p role="alert" className="inline-error">{error}</p>}
  </div>;
}

function DownloadKit({ engine = false }: { engine?: boolean }) {
  const Glyph = engine ? Box : Archive;
  return <article className="studio-sheet studio-kit">
    <header><Glyph size={22} strokeWidth={1.6} aria-hidden="true" /><span className="badge">{engine ? "进阶 · 双端" : "入门 · 原生"}</span></header>
    <h2>{engine ? "双端制作工具" : "微信原生模板"}</h2>
    <p>{engine ? "从同一份 2D / 3D 工程制作网页版与微信小游戏，并在本工作台直接构建、生图、分享与一键发布。" : "无需安装游戏引擎。解压模板，用微信开发者工具导入项目目录，开始修改原型。"}</p>
    <KitDownload file={engine ? "engine.zip" : "starter.zip"} label={engine ? "下载双端制作工具" : "下载原生模板"} primary={!engine} />
  </article>;
}

const examples = { collector: "星屑收集 · 2D", voxel: "方块旅途 · 3D" } as const;
function Examples() {
  const [choice, setChoice] = useState<keyof typeof examples>("collector"), [playing, setPlaying] = useState(false), [ready, setReady] = useState(false);
  return <section className="studio-sheet studio-demo">
    <header className="studio-section-head"><div><h2><Gamepad2 size={19} aria-hidden="true" />试玩模板</h2><p>先玩一局，再取用源码、离线网页版与微信工程。</p></div></header>
    <div className="studio-demo-controls">
      <label>选择样例<select value={choice} onChange={e => { setChoice(e.target.value as keyof typeof examples); setReady(false); }}>{Object.entries(examples).map(([v, name]) => <option key={v} value={v}>{name}</option>)}</select></label>
      <button className="primary" onClick={() => { setReady(false); setPlaying(!playing); }}><Play size={15} aria-hidden="true" />{playing ? "关闭试玩" : "开始试玩"}</button>
      <KitDownload key={choice} file={choice === "collector" ? "collector.zip" : "voxel.zip"} label="下载样例工程" />
    </div>
    {playing && <div className="studio-player">{!ready && <p role="status">正在载入样例…</p>}<iframe key={choice} sandbox="allow-scripts" src={"./examples/" + choice + ".html"} title={"试玩：" + examples[choice]} onLoad={() => setReady(true)} /></div>}
  </section>;
}

export function GameTools({ project }: { project?: { id: string; name: string } }) {
  const [report, setReport] = useState<Preflight>();
  const [busy, setBusy] = useState<string>("");
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");

  const [games, setGames] = useState<ListedGame[]>([]);
  const [env, setEnv] = useState<StudioEnv>();
  const [selectedPath, setSelectedPath] = useState<string>("");
  const [gameState, setGameState] = useState<GameState>();
  const [showCreate, setShowCreate] = useState(false);

  // Create form
  const [newPath, setNewPath] = useState("my-game");
  const [newTitle, setNewTitle] = useState("提灯草甸");
  const [newTemplate, setNewTemplate] = useState<"collector" | "voxel">("collector");
  const [newOrientation, setNewOrientation] = useState<"portrait" | "landscape">("portrait");

  // Build & WeChat & Publish & Asset forms
  const [buildNote, setBuildNote] = useState("");
  const [wxAppId, setWxAppId] = useState("");
  const [wxVersion, setWxVersion] = useState("1.0.0");
  const [wxDesc, setWxDesc] = useState("");
  const [wxConfirmToken, setWxConfirmToken] = useState("");
  const [ghRepo, setGhRepo] = useState("dsh-games");
  const [assetSlot, setAssetSlot] = useState("");
  const [assetPrompt, setAssetPrompt] = useState("");
  const [assetProvider, setAssetProvider] = useState<"auto" | "openai" | "codex">("auto");
  const [playtestShots, setPlaytestShots] = useState<Record<string, string>>();
  const [playtestSummary, setPlaytestSummary] = useState<string>("");

  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const loadList = useCallback(async (keepPath?: string) => {
    if (!project) return;
    try {
      const res = await api<{ games: ListedGame[]; env: StudioEnv }>("game-studio/list", { projectId: project.id });
      if (!alive.current) return;
      const list = Array.isArray(res?.games) ? res.games : [];
      setGames(list);
      setEnv(res?.env);
      const next = keepPath && list.some(g => g.relativePath === keepPath)
        ? keepPath
        : list[0]?.relativePath ?? "";
      setSelectedPath(next);
    } catch { /* ignore when project has no studio directory yet */ }
  }, [project]);

  const loadState = useCallback(async (gamePath: string) => {
    if (!project || !gamePath) { setGameState(undefined); return; }
    try {
      const s = await api<GameState>("game-studio/state", { projectId: project.id, gamePath });
      if (!alive.current) return;
      setGameState(s);
      const firstSlot = Object.keys(s.slots)[0] ?? "";
      setAssetSlot(prev => (prev && s.slots[prev]) ? prev : firstSlot);
    } catch {
      if (alive.current) setGameState(undefined);
    }
  }, [project]);

  useEffect(() => {
    setGames([]); setSelectedPath(""); setGameState(undefined); setReport(undefined); setPlaytestShots(undefined);
    if (project) void loadList();
  }, [project, loadList]);

  useEffect(() => {
    if (project && selectedPath) void loadState(selectedPath);
    else setGameState(undefined);
  }, [project, selectedPath, loadState]);

  const runAction = async (tag: string, fn: () => Promise<void>) => {
    if (!project || busy) return;
    setBusy(tag); setError(""); setStatus("");
    try { await fn(); }
    catch (e) { if (alive.current) setError(e instanceof Error ? e.message : "操作失败，请重试。"); }
    finally { if (alive.current) setBusy(""); }
  };

  const requestPreflight = () => runAction("check", async () => {
    setReport(undefined);
    const result = await api<Preflight>("game-studio/preflight", { projectId: project!.id, ...(selectedPath ? { gamePath: selectedPath } : {}) });
    if (alive.current) setReport(result);
  });

  const requestPlayable = () => runAction("html", async () => {
    const result = await api<{ html: string; bytes: number }>("game-studio/playable", { projectId: project!.id, ...(selectedPath ? { gamePath: selectedPath } : {}) });
    if (alive.current) {
      download(new Blob([result.html], { type: "text/html;charset=utf-8" }), "game-preview.html");
      setStatus(`已请求保存网页版（${bytes(result.bytes)}）。`);
    }
  });

  return <section className="studio-tools" aria-label="制作工具">
    <Examples />
    <div className="studio-kits"><DownloadKit /><DownloadKit engine /></div>

    {project && <section className="studio-sheet studio-workspace">
      <header className="studio-section-head">
        <div>
          <h2><Rocket size={19} aria-hidden="true" />工作区游戏工程与发布</h2>
          <p>项目：{project.name}{env ? ` · gh:${env.ghLogin ? `@${env.ghLogin}` : env.gh ? "未登录" : "未装"} · tunnel:${env.cloudflared ? "就绪" : "未装"} · 微信CLI:${env.wechatCli ? "就绪" : "未装"}` : ""}</p>
        </div>
        <div className="studio-buttons">
          <button disabled={!!busy} onClick={() => void runAction("refresh", () => loadList(selectedPath))}><RefreshCw size={15} aria-hidden="true" />扫描工程</button>
          <button disabled={!!busy} onClick={() => setShowCreate(v => !v)}><Plus size={15} aria-hidden="true" />{showCreate ? "收起新建" : "新建双端工程"}</button>
          {games.some(g => g.built) && <>
            <button disabled={!!busy} onClick={() => void runAction("export-wall", async () => {
              const wall = await api<{ bytes: number; games: number; html: string }>("game-studio/export-wall", { projectId: project.id });
              download(new Blob([wall.html], { type: "text/html;charset=utf-8" }), "game-wall.html");
              if (alive.current) setStatus(`已导出游戏墙（含 ${wall.games} 款游戏，${bytes(wall.bytes)}）。`);
            })}><Download size={15} aria-hidden="true" />导出游戏墙</button>
            <button className="primary" disabled={!!busy || !env?.ghLogin} onClick={() => void runAction("publish-wall", async () => {
              const res = await api<{ url: string; status: string }>("game-studio/publish", { projectId: project.id, wall: true, githubRepo: ghRepo.trim() || "dsh-games" });
              if (alive.current) setStatus(`游戏墙已发布到 GitHub Pages（${res.status}）：${res.url}`);
            })}><Rocket size={15} aria-hidden="true" />{busy === "publish-wall" ? "正在发布游戏墙…" : "发布游戏墙"}</button>
          </>}
        </div>
      </header>

      {showCreate && <form className="studio-inline-form" onSubmit={e => {
        e.preventDefault();
        void runAction("create", async () => {
          const res = await api<{ relativePath: string; title: string }>("game-studio/create", {
            projectId: project.id, gamePath: newPath.trim(), title: newTitle.trim(), template: newTemplate, orientation: newOrientation,
          });
          setShowCreate(false);
          await loadList(res.relativePath);
          if (alive.current) setStatus(`已创建并构建工程《${res.title}》（${res.relativePath}）。`);
        });
      }}>
        <label>子目录<input required value={newPath} onChange={e => setNewPath(e.target.value)} placeholder="my-game" /></label>
        <label>游戏标题<input required value={newTitle} onChange={e => setNewTitle(e.target.value)} placeholder="提灯草甸" /></label>
        <label>模板<select value={newTemplate} onChange={e => setNewTemplate(e.target.value as "collector" | "voxel")}><option value="collector">2D · 星屑收集</option><option value="voxel">3D · 方块旅途</option></select></label>
        <label>方向<select value={newOrientation} onChange={e => setNewOrientation(e.target.value as "portrait" | "landscape")}><option value="portrait">竖屏</option><option value="landscape">横屏</option></select></label>
        <button className="primary" type="submit" disabled={!!busy}>{busy === "create" ? "创建中…" : "创建并首次构建"}</button>
      </form>}

      {games.length > 0 && <div className="studio-game-picker">
        <label>当前操作工程<select value={selectedPath} onChange={e => setSelectedPath(e.target.value)}>
          {games.map(g => <option key={g.relativePath} value={g.relativePath}>{g.title}（{g.relativePath} · {(g.dimension ?? "2d").toUpperCase()}{g.published ? " · 已发布" : ""}）</option>)}
        </select></label>
      </div>}

      {gameState && <div className="studio-game-panel">
        <div className="studio-tool-row">
          <div>
            <h3><Hammer size={16} aria-hidden="true" /> 构建、导出与版本快照</h3>
            <p>{gameState.build ? `最新构建：${gameState.build.buildId}（${bytes(gameState.build.bytes)}）` : "尚未构建 dist/index.html"} · 共 {gameState.versions.length} 个快照</p>
          </div>
          <div className="studio-buttons">
            <input value={buildNote} onChange={e => setBuildNote(e.target.value)} placeholder="版本说明（可选）" aria-label="版本说明" />
            <button className="primary" disabled={!!busy} onClick={() => void runAction("build", async () => {
              const r = await api<{ build: { buildId: string }; state: GameState }>("game-studio/build", { projectId: project.id, gamePath: selectedPath, note: buildNote.trim() || undefined });
              if (alive.current) { setGameState(r.state); setBuildNote(""); setStatus(`构建完成：${r.build.buildId}`); }
            })}>{busy === "build" ? "构建中…" : "构建 HTML"}</button>
            <button disabled={!!busy} onClick={() => void runAction("export-html", async () => {
              const r = await api<{ bytes: number; html: string }>("game-studio/export", { projectId: project.id, gamePath: selectedPath });
              download(new Blob([r.html], { type: "text/html;charset=utf-8" }), `${gameState.title}.html`);
              if (alive.current) setStatus(`已导出独立 HTML（${bytes(r.bytes)}）。`);
            })}><Download size={15} aria-hidden="true" />导出单页</button>
          </div>
        </div>

        {gameState.versions.length > 0 && <details className="studio-versions">
          <summary><History size={14} aria-hidden="true" /> 查看最近版本并一键回退（{gameState.versions.length}）</summary>
          <ul>{gameState.versions.slice(0, 8).map(v => <li key={v.number}>
            <span>v{v.number} · {v.note || "无说明"} · {v.buildId} ({bytes(v.bytes)})</span>
            <button disabled={!!busy} onClick={() => void runAction("restore-" + v.number, async () => {
              const r = await api<{ restored: number; state: GameState }>("game-studio/restore", { projectId: project.id, gamePath: selectedPath, version: v.number });
              if (alive.current) { setGameState(r.state); setStatus(`已还原到 v${r.restored} 并重新构建。`); }
            })}><RotateCcw size={13} aria-hidden="true" />还原</button>
          </li>)}</ul>
        </details>}

        <div className="studio-tool-row">
          <div>
            <h3><Rocket size={16} aria-hidden="true" /> 一键发布游戏到 GitHub Pages</h3>
            <p>{gameState.published ? <>已发布于 <a href={gameState.published.url} target="_blank" rel="noopener noreferrer">{gameState.published.url} <ExternalLink size={12} aria-hidden="true" /></a>（{gameState.published.repo} · {gameState.published.status}）</> : (env?.ghLogin ? `将使用当前登录账号 @${env.ghLogin} 发布到公开 GitHub Pages 仓库。` : "需要本机安装 GitHub CLI（gh）并完成 `gh auth login`。")}</p>
          </div>
          <div className="studio-buttons">
            <input value={ghRepo} onChange={e => setGhRepo(e.target.value)} placeholder="仓库名（默认 dsh-games）" aria-label="GitHub 仓库名" />
            <button className="primary" disabled={!!busy || !gameState.build || !env?.ghLogin} onClick={() => void runAction("publish-game", async () => {
              const r = await api<{ url: string; status: string; state?: GameState }>("game-studio/publish", { projectId: project.id, gamePath: selectedPath, githubRepo: ghRepo.trim() || "dsh-games" });
              if (alive.current) { if (r.state) setGameState(r.state); setStatus(`发布成功（${r.status}）：${r.url}`); }
            })}><Rocket size={15} aria-hidden="true" />{busy === "publish-game" ? "发布中…" : gameState.published ? "更新线上版本" : "一键发布游戏"}</button>
            {gameState.published && <button disabled={!!busy} onClick={() => void runAction("unpublish-game", async () => {
              const r = await api<{ state?: GameState }>("game-studio/publish", { projectId: project.id, gamePath: selectedPath, githubRepo: ghRepo.trim() || "dsh-games", remove: true });
              if (alive.current) { if (r.state) setGameState(r.state); setStatus("已从 GitHub Pages 下架。"); }
            })}>下架</button>}
          </div>
        </div>

        <div className="studio-tool-row">
          <div>
            <h3><Share2 size={16} aria-hidden="true" /> 临时预览分享与自动试玩</h3>
            <p>{gameState.share ? `${gameState.share.scope === "public" ? "公网隧道" : "局域网"}预览中：${gameState.share.url}` : "开启只读临时链接扫码手机试玩，或启动 Playwright 无头试玩检查。"}</p>
          </div>
          <div className="studio-buttons">
            <button disabled={!!busy || !gameState.build} onClick={() => void runAction("share-lan", async () => {
              const r = await api<{ state: GameState }>("game-studio/share", { projectId: project.id, gamePath: selectedPath, action: "start", scope: "lan", minutes: 30 });
              if (alive.current) { setGameState(r.state); setStatus("已开启 30 分钟局域网预览。"); }
            })}>局域网扫码</button>
            <button disabled={!!busy || !gameState.build || !env?.cloudflared} onClick={() => void runAction("share-pub", async () => {
              const r = await api<{ state: GameState }>("game-studio/share", { projectId: project.id, gamePath: selectedPath, action: "start", scope: "public", minutes: 30 });
              if (alive.current) { setGameState(r.state); setStatus("已开启 30 分钟公网隧道预览。"); }
            })}>公网临时链接</button>
            {gameState.share && <button disabled={!!busy} onClick={() => void runAction("share-stop", async () => {
              const r = await api<{ state: GameState }>("game-studio/share", { projectId: project.id, gamePath: selectedPath, action: "stop" });
              if (alive.current) { setGameState(r.state); setStatus("已停止临时预览服务。"); }
            })}>停止分享</button>}
            <button disabled={!!busy || !gameState.build} onClick={() => void runAction("playtest", async () => {
              const r = await api<{ passed: boolean; errors: unknown[]; phases: unknown[]; shotPreviews?: Record<string, string> }>("game-studio/playtest", { projectId: project.id, gamePath: selectedPath, platform: "wechat", seconds: 8 });
              if (alive.current) {
                setPlaytestShots(r.shotPreviews);
                setPlaytestSummary(`自动试玩${r.passed ? "通过" : "未通过"}（页面错误 ${r.errors.length}，阶段记录 ${r.phases.length}）`);
              }
            })}><Play size={15} aria-hidden="true" />{busy === "playtest" ? "试玩中…" : "自动试玩"}</button>
          </div>
        </div>

        {gameState.share && <div className="studio-share-box">
          <img alt="预览二维码" src={"data:image/svg+xml;charset=utf-8," + encodeURIComponent(gameState.share.qrSvg)} />
          <div>
            <p><a href={gameState.share.url} target="_blank" rel="noopener noreferrer">{gameState.share.url}</a></p>
            <small>有效期至 {new Date(gameState.share.expiresAt).toLocaleString("zh-CN")}</small>
          </div>
        </div>}

        {playtestSummary && <div className="studio-report" role="status">
          <p>{playtestSummary}</p>
          {playtestShots && <div className="studio-shots">{Object.entries(playtestShots).map(([k, src]) => <figure key={k}><img src={src} alt={k} /><figcaption>{k}</figcaption></figure>)}</div>}
        </div>}

        <div className="studio-tool-row">
          <div>
            <h3><ImagePlus size={16} aria-hidden="true" /> 素材槽与 AI 生图</h3>
            <p>支持查看槽位、调用 OpenAI / Codex 生成候选图、应用或退回上一版。</p>
          </div>
          <div className="studio-buttons">
            <select aria-label="素材槽位" value={assetSlot} onChange={e => setAssetSlot(e.target.value)}>
              {Object.entries(gameState.slots).map(([k, s]) => <option key={k} value={k}>{s.label} ({k} · {s.size[0]}×{s.size[1]})</option>)}
            </select>
            <select aria-label="生图服务" value={assetProvider} onChange={e => setAssetProvider(e.target.value as "auto" | "openai" | "codex")}>
              <option value="auto">自动选择</option>
              <option value="openai">OpenAI</option>
              <option value="codex">Codex CLI</option>
            </select>
            <input value={assetPrompt} onChange={e => setAssetPrompt(e.target.value)} placeholder="描述素材画面，如：手绘Q版小灯笼精灵" aria-label="生图描述" />
            <button disabled={!!busy || !assetSlot || !assetPrompt.trim() || (!env?.openai && !env?.codex)} onClick={() => void runAction("gen-asset", async () => {
              const r = await api<{ state: GameState; candidates: unknown[] }>("game-studio/generate-asset", { projectId: project.id, gamePath: selectedPath, slot: assetSlot, prompt: assetPrompt.trim(), count: 2, provider: assetProvider });
              if (alive.current) { setGameState(r.state); setStatus(`已为 ${assetSlot} 生成 ${r.candidates.length} 张候选图。`); }
            })}><Sparkles size={15} aria-hidden="true" />{busy === "gen-asset" ? "生图中…" : "生成候选"}</button>
          </div>
        </div>

        <div className="studio-slots-grid">
          {Object.entries(gameState.slots).map(([slotKey, slot]) => <article key={slotKey} className="studio-slot-card">
            <header>
              <strong>{slot.label}</strong>
              <span className="badge">{slot.record?.source ?? "template"}</span>
              {slot.history > 0 && <button disabled={!!busy} onClick={() => void runAction("revert-" + slotKey, async () => {
                const r = await api<{ state: GameState }>("game-studio/revert-asset", { projectId: project.id, gamePath: selectedPath, slot: slotKey });
                if (alive.current) { setGameState(r.state); setStatus(`已退回 ${slotKey} 的上一版素材。`); }
              })}>退回</button>}
            </header>
            {slot.currentPreview && <img className="studio-slot-thumb" src={slot.currentPreview} alt={slot.label} />}
            {slot.candidates.length > 0 && <div className="studio-candidates">
              {slot.candidates.slice(-4).map(c => <div key={c.id} className="studio-candidate">
                {c.preview && <img src={c.preview} alt={`候选 #${c.number}`} />}
                <button disabled={!!busy} onClick={() => void runAction("apply-" + c.id, async () => {
                  const r = await api<{ state: GameState }>("game-studio/apply-asset", { projectId: project.id, gamePath: selectedPath, slot: slotKey, candidate: c.id });
                  if (alive.current) { setGameState(r.state); setStatus(`已将候选 #${c.number} 应用到 ${slotKey}。`); }
                })}>应用 #{c.number}</button>
              </div>)}
            </div>}
          </article>)}
        </div>

        <div className="studio-tool-row">
          <div>
            <h3><Upload size={16} aria-hidden="true" /> 导出微信包与上传体验版</h3>
            <p>{gameState.wxExported ? "已生成 wx-minigame/ 目录，可使用正式 AppID 上传体验版。" : "尚未导出 wx-minigame/。游客 AppID 仅供本地预览，上传体验版须填正式 AppID。"}</p>
          </div>
          <div className="studio-buttons">
            <input value={wxAppId} onChange={e => setWxAppId(e.target.value)} placeholder="AppID（可选 wx...）" aria-label="微信 AppID" />
            <button disabled={!!busy} onClick={() => void runAction("export-wx", async () => {
              const r = await api<{ packageBytes: number; state: GameState }>("game-studio/export-wechat", { projectId: project.id, gamePath: selectedPath, appid: wxAppId.trim() || undefined });
              if (alive.current) { setGameState(r.state); setStatus(`已导出 wx-minigame/（${bytes(r.packageBytes)}）。`); }
            })}>导出微信包</button>
            <input value={wxVersion} onChange={e => setWxVersion(e.target.value)} placeholder="1.0.0" aria-label="体验版版本号" style={{ width: 88 }} />
            <input value={wxDesc} onChange={e => setWxDesc(e.target.value)} placeholder="版本更新说明（中文）" aria-label="体验版说明" />
            <button className="primary" disabled={!!busy || !gameState.wxExported || !env?.wechatCli} onClick={() => void runAction("upload-wx", async () => {
              const r = await api<{ status: string; confirmationToken?: string; next: string }>("game-studio/upload-wechat", {
                projectId: project.id, gamePath: selectedPath, version: wxVersion.trim(),
                desc: wxDesc.trim() || undefined, appid: wxAppId.trim() || undefined,
                confirmToken: wxConfirmToken.trim() || undefined,
              });
              if (alive.current) {
                if (r.status === "confirmation_required" && r.confirmationToken) {
                  setWxConfirmToken(r.confirmationToken);
                  setStatus(`请在微信开发者工具确认上传，再点击一次「上传体验版」（确认码：${r.confirmationToken}）。`);
                } else {
                  setWxConfirmToken("");
                  setStatus(`微信体验版上传成功：${r.next}`);
                }
              }
            })}>{busy === "upload-wx" ? "上传中…" : wxConfirmToken ? "继续核验上传" : "上传微信体验版"}</button>
          </div>
        </div>
      </div>}
    </section>}

    <section className="studio-sheet studio-check">
      <header className="studio-section-head"><div><h2><FileCheck2 size={19} aria-hidden="true" />项目交付检查</h2><p>{project ? `项目：${project.name}${selectedPath ? ` (${selectedPath})` : ""}` : "先绑定并选择本地项目，即可检查工程或取回网页版。"}</p></div></header>
      <div className="studio-tool-row"><div><h3>微信工程预检</h3><p>读取本地工程的文件和包体大小；不上传文件，也不代替真机验收。</p></div><button disabled={!project || !!busy} onClick={() => void requestPreflight()}>{busy === "check" ? "正在检查…" : "检查本地工程"}<ChevronRight size={15} aria-hidden="true" /></button></div>
      {report && <div className="studio-report" role="status"><header><span className={"studio-status " + report.verdict}>{statusNames[report.verdict]}</span><b>{bytes(report.bytes)} / {bytes(report.budget)}</b></header><p>{report.root}</p>
        <ul>{report.checks.map((c, i) => <li key={i}><span className={"studio-status " + c.status}>{c.status === "pass" && <Check size={12} aria-hidden="true" />}{statusNames[c.status]}</span><div><b>{c.label}</b><p>{c.detail}</p></div></li>)}</ul></div>}
      <div className="studio-tool-row"><div><h3>离线网页版</h3><p>取回当前项目已构建的 HTML；此操作不会运行构建。</p></div><button disabled={!project || !!busy} onClick={() => void requestPlayable()}><Globe size={16} aria-hidden="true" />{busy === "html" ? "正在读取…" : "取回已构建的网页版"}</button></div>
      {error && <p className="inline-error" role="alert">{error}</p>}{status && <p role="status">{status}</p>}
    </section>
  </section>;
}
