import { useCallback, useEffect, useRef, useState } from "react";
import {
  Archive, Box, Download, FolderOpen, FolderPlus, Gamepad2,
  LayoutGrid, Lightbulb, Play, Plus, RefreshCw, Rocket,
} from "lucide-react";
import { useStudioRead, type StudioProjects } from "./game-studio-data.js";
import { Modal } from "./modal.js";
import { ProjectBinding } from "./projects.js";
import { api, loadSnapshot, type Catalog, type Snapshot } from "./ui.js";

export type StudioSection = "operations" | "project-settings" | "runs" | "game-center" | "studio" | "research" | "todos" | "publish" | "controller";
export type StudioTab = "design" | "craft" | "publish";
export type StudioNavigateOptions = { tab?: StudioTab; gamePath?: string };
export type PreflightStatus = "pass" | "warn" | "fail";
export type Preflight = {
  verdict: PreflightStatus;
  bytes: number;
  budget: number;
  root: string;
  checks: { label: string; status: PreflightStatus; detail: string }[];
};
export type StudioEnv = {
  gh: boolean;
  ghLogin: string | null;
  cloudflared: boolean;
  wechatCli: boolean;
  openai: boolean;
  gemini?: boolean;
  codex: boolean;
  isWorkbenchRepo?: boolean;
};

export type WechatPreviewState = {
  appid: string;
  qrFile: string;
  qrDataUrl?: string;
  createdAt: string;
  expiresAt: string;
  packageBytes: number;
};
export type ListedGame = {
  project: string;
  relativePath: string;
  title: string;
  template: string | null;
  dimension?: "2d" | "3d";
  orientation: "portrait" | "landscape";
  built: boolean;
  wxExported: boolean;
  versions: number;
  updatedAt: string;
  coverPreview?: string;
  published?: { url: string; siteUrl: string; repo: string; slug: string; publishedAt: string; status: string } | null;
};
export type GameSlotCandidate = {
  id: string;
  number: number;
  file: string;
  prompt: string;
  createdAt: string;
  model: string;
  provider: string;
  pass: boolean;
  problems: string[];
  preview?: string;
};
export type GameSlotInfo = {
  label: string;
  file: string;
  size: [number, number];
  transparent: boolean;
  record: { source: string; provider?: string; model?: string } | null;
  history: number;
  currentPreview?: string;
  candidates: GameSlotCandidate[];
};
export type DesignSpec = {
  schema?: number;
  confirmed: boolean;
  confirmedBy?: string;
  coreLoop: string;
  touchControls: string;
  artStyle: string;
  juiceAndAudio: string;
  sessionAndGoal: string;
  referenceNotes: string;
  updatedAt?: string;
};
export type QualityCheck = {
  id: string;
  label: string;
  status: "pass" | "warn" | "fail";
  detail: string;
};
export type GameQuality = {
  score: number;
  grade: "S" | "A" | "B" | "C";
  readyForShelf: boolean;
  checks: QualityCheck[];
  blockers: string[];
  suggestions: string[];
  evaluatedAt?: string;
};
export type GameState = {
  relativePath: string;
  project: string;
  title: string;
  template: string;
  orientation: string;
  build: { buildId: string; bytes: number; builtAt: string } | null;
  wxExported: boolean;
  wechatPreview?: WechatPreviewState | null;
  published: { url: string; siteUrl: string; repo: string; slug: string; publishedAt: string; buildId?: string; status: string } | null;
  design?: DesignSpec | null;
  quality?: GameQuality | null;
  slots: Record<string, GameSlotInfo>;
  spend: { openaiImages: number; openaiUsd: number; geminiImages?: number; geminiTokens?: number; codexImages: number; codexTokens: number };
  versions: Array<{ number: number; note: string; createdAt: string; buildId: string; bytes: number }>;
  share: { url: string; qrSvg: string; expiresAt: string; scope: "lan" | "public" } | null;
  updatedAt: string;
};

export const preflightStatusNames: Record<PreflightStatus, string> = { pass: "通过", warn: "需留意", fail: "未通过" };

export function formatBytes(n: number) {
  return n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KiB` : `${(n / 1024 / 1024).toFixed(2)} MiB`;
}

export function downloadBlob(blob: Blob, name: string) {
  const href = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = href;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 60_000);
}

export function BindLocalProjectModal({ onClose, onComplete }: { onClose: () => void; onComplete: (id: string) => Promise<void> }) {
  const [form, setForm] = useState<{ snapshot: Snapshot; catalog: Catalog }>();
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let current = true;
    setError("");
    void Promise.all([loadSnapshot("studio"), api<Catalog>("catalog")])
      .then(([s, catalog]) => { if (current) setForm({ snapshot: s.value, catalog }); })
      .catch(e => { if (current) setError(e.message); });
    return () => { current = false; };
  }, [attempt]);
  return <Modal title="绑定本地项目" onClose={onClose}>
    {form ? <>
      {!form.catalog.projects.length && <p role="status" className="studio-note">请先在 DSH 打开本地项目目录，再重新打开绑定窗口。</p>}
      {!form.catalog.models.length && <p role="status" className="studio-note">请先在 DSH 配置项目执行模型，再重新打开绑定窗口。</p>}
      <ProjectBinding localOnly s={form.snapshot} catalog={form.catalog} onClose={onClose} onComplete={onComplete} />
    </> : <div className="modal-body">
      {error ? <><p role="alert">{error}</p><button onClick={() => retry(n => n + 1)}>重试读取项目</button></> : <p role="status">正在读取 DSH 项目与模型…</p>}
    </div>}
  </Modal>;
}

export function useStudioProjects(selectedProjectId: string | undefined, onSelectProject: (id: string | undefined) => void) {
  const query = useStudioRead<StudioProjects>("game-library/projects");
  const rows = query.value?.projects ?? [];
  const effectiveId = selectedProjectId ?? (rows.length === 1 ? rows[0].id : "");
  const project = rows.find(p => p.id === effectiveId);
  const select = useCallback((id: string) => {
    onSelectProject(id || undefined);
  }, [onSelectProject]);
  return { query, rows, project, effectiveId, select };
}

export function useWorkspaceGames(projectId: string | undefined, preferredGamePath?: string) {
  const [games, setGames] = useState<ListedGame[]>([]);
  const [env, setEnv] = useState<StudioEnv>();
  const [selectedPath, setSelectedPath] = useState("");
  const [gameState, setGameState] = useState<GameState>();
  const [loadingList, setLoadingList] = useState(false);
  const [loadingState, setLoadingState] = useState(false);
  const [error, setError] = useState("");
  const listRequest = useRef(0);
  const stateRequest = useRef(0);

  const refreshList = useCallback(async (keepPath?: string) => {
    if (!projectId) return;
    const id = ++listRequest.current;
    setLoadingList(true);
    setError("");
    try {
      const res = await api<{ games: ListedGame[]; env?: StudioEnv }>("game-studio/list", { projectId });
      if (id !== listRequest.current) return;
      if (!Array.isArray(res?.games)) throw Error("未能读取游戏工程列表。");
      setGames(res.games);
      setEnv(res.env);
      const target = keepPath || preferredGamePath || res.games[0]?.relativePath;
      const found = res.games.find(g => g.relativePath === target);
      setSelectedPath(found?.relativePath ?? "");
      if (target && !found) setError("未找到工坊工程 " + target + "。原生工程可在游戏中心查看。");
    } catch (e) {
      if (id !== listRequest.current) return;
      setGames([]); setEnv(undefined); setSelectedPath(""); setGameState(undefined);
      setError(e instanceof Error ? e.message : "读取工程列表失败。");
    } finally {
      if (id === listRequest.current) setLoadingList(false);
    }
  }, [projectId, preferredGamePath]);

  const refreshState = useCallback(async (gamePath: string) => {
    if (!projectId || !gamePath) return;
    const id = ++stateRequest.current;
    setLoadingState(true);
    setError("");
    try {
      const result = await api<GameState>("game-studio/state", { projectId, gamePath });
      if (id !== stateRequest.current) return;
      if (typeof result?.title !== "string" || result.relativePath !== gamePath) throw Error("游戏工程已变更，请刷新。");
      setGameState(result);
    } catch (e) {
      if (id !== stateRequest.current) return;
      setGameState(undefined);
      setError(e instanceof Error ? e.message : "读取工程状态失败。");
    } finally {
      if (id === stateRequest.current) setLoadingState(false);
    }
  }, [projectId]);

  useEffect(() => {
    setGames([]); setSelectedPath(""); setGameState(undefined); setEnv(undefined); setError("");
    setLoadingList(false);
    void refreshList();
    return () => { listRequest.current++; stateRequest.current++; };
  }, [refreshList]);

  useEffect(() => {
    setGameState(undefined); setLoadingState(false);
    if (selectedPath) void refreshState(selectedPath);
    return () => { stateRequest.current++; };
  }, [selectedPath, refreshState]);

  return {
    games, env, selectedPath, setSelectedPath, gameState: gameState?.relativePath === selectedPath ? gameState : undefined,
    setGameState: (state: GameState) => { stateRequest.current++; setLoadingState(false); setGameState({...state, relativePath: selectedPath}); },
    error, loadingList, loadingState, refreshList, refreshState,
  };
}

export function StudioHeader({
  section,
  title,
  subtitle,
  rows,
  project,
  loading,
  games,
  selectedGamePath,
  onSelectGamePath,
  onSelectProject,
  onRefreshProjects,
  onBindProject,
  onCreateGame,
  creatingGame,
  busy,
}: {
  section: "game-center" | "studio" | "research" | "publish";
  title: string;
  subtitle: string;
  rows: Array<{ id: string; name: string }>;
  project?: { id: string; name: string };
  loading: boolean;
  games?: ListedGame[];
  selectedGamePath?: string;
  onSelectGamePath?: (path: string) => void;
  onSelectProject: (id: string) => void;
  onRefreshProjects: () => void;
  onBindProject: () => void;
  onCreateGame?: () => void;
  creatingGame?: boolean;
  busy?: boolean;
  onNavigate?: (view: StudioSection, projectId?: string, opts?: StudioNavigateOptions) => void;
  onOpenController?: () => void;
}) {
  const Icon = section === "game-center" ? LayoutGrid : section === "research" ? Lightbulb : section === "publish" ? Rocket : Gamepad2;
  return <header className="studio-top">
    <div className="studio-identity">
      <span className="studio-mark"><Icon size={24} strokeWidth={1.6} aria-hidden="true" /></span>
      <div>
        <h2>{title}</h2>
        <p>{subtitle}</p>
      </div>
    </div>
    <div className="studio-project-tools">
      <label className="studio-project">
        <FolderOpen size={16} aria-hidden="true" />
        <span className="studio-sr">工作项目</span>
        <select aria-label="工作项目" value={project?.id ?? ""} onChange={e => onSelectProject(e.target.value)} disabled={busy || loading || !rows.length}>
          <option value="">{loading ? "正在读取项目…" : rows.length ? "选择本地项目" : "暂无本地项目"}</option>
          {rows.map(p => <option value={p.id} key={p.id}>{p.name}</option>)}
        </select>
      </label>
      {games && games.length > 0 && onSelectGamePath && (
        <label className="studio-project">
          <Gamepad2 size={16} aria-hidden="true" />
          <span className="studio-sr">游戏工程</span>
          <select disabled={busy} aria-label="游戏工程" value={selectedGamePath ?? ""} onChange={e => onSelectGamePath(e.target.value)}>
            {!selectedGamePath && <option value="">选择游戏工程</option>}
            {games.map(g => <option key={g.relativePath} value={g.relativePath}>{g.title}（{g.relativePath}）</option>)}
          </select>
        </label>
      )}
      {project && onCreateGame && (
        <button disabled={busy} onClick={onCreateGame}>
          <Plus size={15} aria-hidden="true" />{creatingGame ? "收起新建" : "新建工程"}
        </button>
      )}
      <button disabled={loading || busy} className="icon" onClick={onRefreshProjects} aria-label="刷新项目列表" title="刷新项目列表">
        <RefreshCw size={16} aria-hidden="true" />
      </button>
      <button onClick={onBindProject}><FolderPlus size={15} aria-hidden="true" />绑定本地项目</button>
    </div>
  </header>;
}

export function KitDownload({ file, label, primary = false }: { file: "starter.zip" | "engine.zip" | "collector.zip" | "voxel.zip"; label: string; primary?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  return <div className="studio-download">
    <button className={primary ? "primary" : undefined} disabled={busy} onClick={async () => {
      if (busy) return;
      setBusy(true); setStatus(""); setError("");
      try {
        const response = await fetch("./api/game-studio/" + file, { headers: { "X-Hikwork-Client": "1" }, signal: AbortSignal.timeout(60000) });
        if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || `下载失败（${response.status}）。`);
        downloadBlob(await response.blob(), "game-studio-" + file);
        setStatus("已请求浏览器保存 ZIP。");
      } catch (e) {
        setError(e instanceof Error && !(e instanceof TypeError || e instanceof DOMException) ? e.message : "下载未完成，请检查连接后重试。");
      } finally { setBusy(false); }
    }}><Download size={15} aria-hidden="true" />{busy ? "正在下载…" : label}</button>
    {status && <small role="status">{status}</small>}
    {error && <p role="alert" className="inline-error">{error}</p>}
  </div>;
}

const examples = { collector: "星屑收集 · 2D", voxel: "方块旅途 · 3D" } as const;

export function StarterTemplatesSection({ defaultOpen = true }: { defaultOpen?: boolean }) {
  const [choice, setChoice] = useState<keyof typeof examples>("collector");
  const [playing, setPlaying] = useState(false);
  const [ready, setReady] = useState(false);
  const content = <div className="studio-tools">
    <section className="studio-sheet studio-demo">
      <header className="studio-section-head">
        <div>
          <h2><Gamepad2 size={18} aria-hidden="true" />试玩模板</h2>
          <p>先玩一局内置样例，再取用源码、离线网页版与微信工程。</p>
        </div>
      </header>
      <div className="studio-demo-controls">
        <label>选择样例
          <select value={choice} onChange={e => { setChoice(e.target.value as keyof typeof examples); setReady(false); }}>
            {Object.entries(examples).map(([v, name]) => <option key={v} value={v}>{name}</option>)}
          </select>
        </label>
        <button className="primary" onClick={() => { setReady(false); setPlaying(!playing); }}>
          <Play size={15} aria-hidden="true" />{playing ? "关闭试玩" : "开始试玩"}
        </button>
        <KitDownload key={choice} file={choice === "collector" ? "collector.zip" : "voxel.zip"} label="下载样例工程" />
      </div>
      {playing && <div className="studio-player">
        {!ready && <p role="status">正在载入样例…</p>}
        <iframe key={choice} sandbox="allow-scripts" src={"./examples/" + choice + ".html"} title={"试玩：" + examples[choice]} onLoad={() => setReady(true)} />
      </div>}
    </section>
    <div className="studio-kits">
      <article className="studio-sheet studio-kit">
        <header><Archive size={20} strokeWidth={1.6} aria-hidden="true" /><span className="badge">入门 · 原生</span></header>
        <h2>微信原生模板</h2>
        <p>无需安装游戏引擎。解压模板，用微信开发者工具导入项目目录即可开始修改原型。</p>
        <KitDownload file="starter.zip" label="下载原生模板" primary />
      </article>
      <article className="studio-sheet studio-kit">
        <header><Box size={20} strokeWidth={1.6} aria-hidden="true" /><span className="badge">进阶 · 双端</span></header>
        <h2>双端制作工具</h2>
        <p>从同一份 2D / 3D 工程生成网页版与微信小游戏，离线 CLI 随包附带。</p>
        <KitDownload file="engine.zip" label="下载双端制作工具" />
      </article>
    </div>
  </div>;

  if (defaultOpen) return content;
  return <details className="studio-starters-drawer">
    <summary>内置试玩样例与离线工具包（2D/3D 样例 · 微信原生模板 · 双端引擎 ZIP）</summary>
    {content}
  </details>;
}
