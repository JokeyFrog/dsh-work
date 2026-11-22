import { useEffect, useRef, useState } from "react";
import {
  Check, ChevronRight, Download, ExternalLink, FileCheck2,
  Globe, RefreshCw, Rocket, Share2, Upload,
} from "lucide-react";
import {
  BindLocalProjectModal, downloadBlob, formatBytes, preflightStatusNames,
  StudioHeader, useStudioProjects, useWorkspaceGames,
  type GameState, type Preflight, type StudioSection,
} from "./studio-shared.js";
import { api } from "./ui.js";
import "./game-studio.css";

export function GamePublishPage({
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
  const [report, setReport] = useState<Preflight>();

  const [ghRepo, setGhRepo] = useState("dsh-games");
  const [wxAppId, setWxAppId] = useState("");
  const [wxVersion, setWxVersion] = useState("1.0.0");
  const [wxDesc, setWxDesc] = useState("");
  const [wxConfirmToken, setWxConfirmToken] = useState("");

  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  useEffect(() => {
    setReport(undefined);
    setError("");
    setStatus("");
    setWxConfirmToken("");
  }, [project?.id, ws.selectedPath]);

  const runAction = async (tag: string, fn: () => Promise<void>) => {
    if (!project || busy) return;
    setBusy(tag); setError(""); setStatus("");
    try { await fn(); }
    catch (e) { if (alive.current) setError(e instanceof Error ? e.message : "操作失败，请重试。"); }
    finally { if (alive.current) setBusy(""); }
  };

  const game = ws.gameState;
  const env = ws.env;

  return <div className="game-studio">
    <StudioHeader
      section="publish"
      title="预览发布"
      subtitle="从手机扫码试玩、微信小游戏预检上传，到一键公开发布 GitHub Pages 与游戏墙"
      rows={rows}
      project={project}
      loading={query.loading}
      onSelectProject={select}
      onRefreshProjects={() => void query.refresh()}
      onBindProject={() => setBinding(true)}
      onNavigate={onNavigate}
      onOpenController={onOpenController}
    />

    {error && <div className="studio-warning" role="alert"><strong>发布操作未完成</strong><p>{error}</p></div>}
    {status && <p className="studio-feedback" role="status">{status}</p>}

    {!project ? (
      <section className="studio-welcome">
        <Rocket size={28} aria-hidden="true" />
        <h2>{rows.length ? "先选择一个本地项目" : "绑定本地项目后即可预览与发布"}</h2>
        <p>支持局域网/公网扫码试玩、微信小游戏工程预检与体验版上传，以及一键发布到 GitHub Pages。</p>
        <div className="studio-buttons">
          <button className="primary" onClick={() => setBinding(true)}>绑定本地项目</button>
          <button onClick={() => onNavigate("studio")}>前往游戏工坊</button>
        </div>
      </section>
    ) : (
      <div className="studio-publish-layout">
        <section className="studio-sheet studio-readiness">
          <div className="studio-top">
            <div className="studio-game-strip">
              {ws.games.length > 0 ? (
                <label>目标游戏工程
                  <select aria-label="目标游戏工程" value={ws.selectedPath} onChange={e => ws.setSelectedPath(e.target.value)}>
                    {ws.games.map(g => <option key={g.relativePath} value={g.relativePath}>
                      {g.title}（{g.relativePath}{g.published ? " · 已发布" : ""}）
                    </option>)}
                  </select>
                </label>
              ) : (
                <div>
                  <strong>当前项目：{project.name}</strong>
                  <p className="studio-muted">未检测到双端 Studio 工程；如果是微信原生工程，仍可直接使用下方预检与网页取回。</p>
                </div>
              )}
            </div>
            <div className="studio-status-pills">
              <span className={"badge " + (env?.ghLogin ? "ok" : "")}>gh: {env?.ghLogin ? `@${env.ghLogin}` : env?.gh ? "未登录" : "未安装"}</span>
              <span className={"badge " + (env?.cloudflared ? "ok" : "")}>公网隧道: {env?.cloudflared ? "就绪" : "未安装"}</span>
              <span className={"badge " + (env?.wechatCli ? "ok" : "")}>微信 CLI: {env?.wechatCli ? "就绪" : "未安装"}</span>
              <button disabled={!!busy} onClick={() => void runAction("refresh", () => ws.refreshList(ws.selectedPath))}>
                <RefreshCw size={14} aria-hidden="true" />刷新状态
              </button>
            </div>
          </div>
        </section>

        <section className="studio-sheet studio-publish-hero">
          <header className="studio-section-head">
            <div>
              <h2><Rocket size={19} aria-hidden="true" /> 一键发布到 GitHub Pages</h2>
              <p>使用本机已登录的 <code>gh</code> 将单款游戏或整面游戏墙发布为公开网页（仅写入带 <code>.dsh-game-studio.json</code> 标记的仓库）。</p>
            </div>
          </header>

          {game?.published && <div className="studio-live-banner">
            <div>
              <span className="badge ok">已上线 · {game.published.status}</span>
              <a href={game.published.url} target="_blank" rel="noopener noreferrer">
                {game.published.url} <ExternalLink size={14} aria-hidden="true" />
              </a>
              <small>仓库 {game.published.repo} · 构建 {game.published.buildId ?? "最新"}</small>
            </div>
            <button disabled={!!busy} onClick={() => void runAction("unpublish-game", async () => {
              const r = await api<{ state?: GameState }>("game-studio/publish", {
                projectId: project.id, gamePath: ws.selectedPath, githubRepo: ghRepo.trim() || "dsh-games", remove: true,
              });
              if (alive.current) { if (r.state) ws.setGameState(r.state); setStatus("已从 GitHub Pages 下架该游戏。"); }
            })}>下架此游戏</button>
          </div>}

          <div className="studio-tool-row">
            <div>
              <h3>发布当前游戏</h3>
              <p>{game ? (game.build ? `待发布：《${game.title}》（${game.build.buildId} · ${formatBytes(game.build.bytes)}）` : "请先在「游戏工坊」构建 dist/index.html。") : "请先在「游戏工坊」创建并构建双端游戏工程。"}</p>
            </div>
            <div className="studio-buttons">
              <input value={ghRepo} onChange={e => setGhRepo(e.target.value)} placeholder="仓库名（默认 dsh-games）" aria-label="GitHub 仓库名" />
              <button className="primary" disabled={!!busy || !game?.build || !env?.ghLogin} onClick={() => void runAction("publish-game", async () => {
                const r = await api<{ url: string; status: string; state?: GameState }>("game-studio/publish", {
                  projectId: project.id, gamePath: ws.selectedPath, githubRepo: ghRepo.trim() || "dsh-games",
                });
                if (alive.current) { if (r.state) ws.setGameState(r.state); setStatus(`发布成功（${r.status}）：${r.url}`); }
              })}><Rocket size={15} aria-hidden="true" />{busy === "publish-game" ? "发布中…" : game?.published ? "更新线上版本" : "一键发布游戏"}</button>
            </div>
          </div>

          <div className="studio-tool-row">
            <div>
              <h3>多游戏墙（Game Wall）</h3>
              <p>将当前工作区全部已构建游戏打包成离线游戏墙，或一键发布到 GitHub Pages <code>/wall/</code>。</p>
            </div>
            <div className="studio-buttons">
              <button disabled={!!busy || !ws.games.some(g => g.built)} onClick={() => void runAction("export-wall", async () => {
                const wall = await api<{ bytes: number; games: number; html: string }>("game-studio/export-wall", { projectId: project.id });
                downloadBlob(new Blob([wall.html], { type: "text/html;charset=utf-8" }), "game-wall.html");
                if (alive.current) setStatus(`已导出离线游戏墙（含 ${wall.games} 款游戏，${formatBytes(wall.bytes)}）。`);
              })}><Download size={15} aria-hidden="true" />导出离线游戏墙</button>
              <button disabled={!!busy || !ws.games.some(g => g.built) || !env?.ghLogin} onClick={() => void runAction("publish-wall", async () => {
                const res = await api<{ url: string; status: string }>("game-studio/publish", {
                  projectId: project.id, wall: true, githubRepo: ghRepo.trim() || "dsh-games",
                });
                if (alive.current) setStatus(`游戏墙已发布（${res.status}）：${res.url}`);
              })}><Rocket size={15} aria-hidden="true" />{busy === "publish-wall" ? "正在发布游戏墙…" : "发布游戏墙"}</button>
            </div>
          </div>
        </section>

        <div className="studio-kits">
          <section className="studio-sheet">
            <header className="studio-section-head">
              <div>
                <h2><Share2 size={18} aria-hidden="true" /> 手机临时扫码预览</h2>
                <p>开启临时只读预览链接，手机扫码即玩，随时一键关闭。</p>
              </div>
            </header>
            <div className="studio-buttons">
              <button className="primary" disabled={!!busy || !game?.build} onClick={() => void runAction("share-lan", async () => {
                const r = await api<{ state: GameState }>("game-studio/share", {
                  projectId: project.id, gamePath: ws.selectedPath, action: "start", scope: "lan", minutes: 30,
                });
                if (alive.current) { ws.setGameState(r.state); setStatus("已开启 30 分钟局域网预览。"); }
              })}>局域网扫码</button>
              <button disabled={!!busy || !game?.build || !env?.cloudflared} onClick={() => void runAction("share-pub", async () => {
                const r = await api<{ state: GameState }>("game-studio/share", {
                  projectId: project.id, gamePath: ws.selectedPath, action: "start", scope: "public", minutes: 30,
                });
                if (alive.current) { ws.setGameState(r.state); setStatus("已开启 30 分钟公网隧道预览。"); }
              })}>公网临时链接</button>
              {game?.share && <button disabled={!!busy} onClick={() => void runAction("share-stop", async () => {
                const r = await api<{ state: GameState }>("game-studio/share", {
                  projectId: project.id, gamePath: ws.selectedPath, action: "stop",
                });
                if (alive.current) { ws.setGameState(r.state); setStatus("已停止临时预览服务。"); }
              })}>停止分享</button>}
            </div>
            {game?.share && <div className="studio-share-box">
              <img alt="预览二维码" src={"data:image/svg+xml;charset=utf-8," + encodeURIComponent(game.share.qrSvg)} />
              <div>
                <p><a href={game.share.url} target="_blank" rel="noopener noreferrer">{game.share.url}</a></p>
                <small>{game.share.scope === "public" ? "公网临时隧道" : "局域网预览"} · 有效期至 {new Date(game.share.expiresAt).toLocaleString("zh-CN")}</small>
              </div>
            </div>}
          </section>

          <section className="studio-sheet">
            <header className="studio-section-head">
              <div>
                <h2><FileCheck2 size={18} aria-hidden="true" /> 微信小游戏交付与预检</h2>
                <p>导出 <code>wx-minigame/</code>、本地只读预检并调用微信开发者工具上传体验版。</p>
              </div>
            </header>

            {game && <div className="studio-wx-form">
              <div className="studio-buttons">
                <input value={wxAppId} onChange={e => setWxAppId(e.target.value)} placeholder="AppID（上传须填正式 wx...）" aria-label="微信 AppID" />
                <button disabled={!!busy} onClick={() => void runAction("export-wx", async () => {
                  const r = await api<{ packageBytes: number; state: GameState }>("game-studio/export-wechat", {
                    projectId: project.id, gamePath: ws.selectedPath, appid: wxAppId.trim() || undefined,
                  });
                  if (alive.current) { ws.setGameState(r.state); setStatus(`已导出 wx-minigame/（${formatBytes(r.packageBytes)}）。`); }
                })}>导出微信包</button>
              </div>
              <div className="studio-buttons">
                <input value={wxVersion} onChange={e => setWxVersion(e.target.value)} placeholder="1.0.0" aria-label="体验版版本号" style={{ width: 92 }} />
                <input value={wxDesc} onChange={e => setWxDesc(e.target.value)} placeholder="玩家可见的中文更新说明" aria-label="体验版说明" />
                <button className="primary" disabled={!!busy || !game.wxExported || !env?.wechatCli} onClick={() => void runAction("upload-wx", async () => {
                  const r = await api<{ status: string; confirmationToken?: string; next: string }>("game-studio/upload-wechat", {
                    projectId: project.id, gamePath: ws.selectedPath, version: wxVersion.trim(),
                    desc: wxDesc.trim() || undefined, appid: wxAppId.trim() || undefined,
                    confirmToken: wxConfirmToken.trim() || undefined,
                  });
                  if (alive.current) {
                    if (r.status === "confirmation_required" && r.confirmationToken) {
                      setWxConfirmToken(r.confirmationToken);
                      setStatus(`请在微信开发者工具窗口确认上传，再点一次「继续核验上传」（${r.confirmationToken}）。`);
                    } else {
                      setWxConfirmToken("");
                      setStatus(`微信体验版上传成功：${r.next}`);
                    }
                  }
                })}><Upload size={14} aria-hidden="true" />{busy === "upload-wx" ? "上传中…" : wxConfirmToken ? "继续核验上传" : "上传微信体验版"}</button>
              </div>
            </div>}

            <div className="studio-tool-row">
              <div>
                <h3>微信工程预检</h3>
                <p>只读核对配置、方向、SVG 与 4 MiB 本地预算；不代替真机验收。</p>
              </div>
              <button disabled={!!busy} onClick={() => void runAction("check", async () => {
                setReport(undefined);
                const r = await api<Preflight>("game-studio/preflight", {
                  projectId: project.id, ...(ws.selectedPath ? { gamePath: ws.selectedPath } : {}),
                });
                if (alive.current) setReport(r);
              })}>{busy === "check" ? "检查中…" : "检查本地工程"}<ChevronRight size={15} aria-hidden="true" /></button>
            </div>
            {report && <div className="studio-report" role="status">
              <header><span className={"studio-status " + report.verdict}>{preflightStatusNames[report.verdict]}</span><b>{formatBytes(report.bytes)} / {formatBytes(report.budget)}</b></header>
              <p>{report.root}</p>
              <ul>{report.checks.map((c, i) => <li key={i}><span className={"studio-status " + c.status}>{c.status === "pass" && <Check size={12} aria-hidden="true" />}{preflightStatusNames[c.status]}</span><div><b>{c.label}</b><p>{c.detail}</p></div></li>)}</ul>
            </div>}

            <div className="studio-tool-row">
              <div>
                <h3>离线网页版</h3>
                <p>取回当前项目已构建的 <code>dist/index.html</code>（只读不触发构建）。</p>
              </div>
              <button disabled={!!busy} onClick={() => void runAction("html", async () => {
                const r = await api<{ html: string; bytes: number }>("game-studio/playable", {
                  projectId: project.id, ...(ws.selectedPath ? { gamePath: ws.selectedPath } : {}),
                });
                if (alive.current) {
                  downloadBlob(new Blob([r.html], { type: "text/html;charset=utf-8" }), "game-preview.html");
                  setStatus(`已请求保存网页版（${formatBytes(r.bytes)}）。`);
                }
              })}><Globe size={15} aria-hidden="true" />{busy === "html" ? "读取中…" : "取回已构建的网页版"}</button>
            </div>
          </section>
        </div>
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
