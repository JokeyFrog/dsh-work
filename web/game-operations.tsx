import { useState } from "react";
import { ArrowUpRight, BarChart3, CheckCircle2, ChevronRight, Circle, ClipboardCheck, Clock3, RefreshCw, Rocket, Settings2, Sparkles } from "lucide-react";
import type { GameCenterViewEntry as Game } from "../src/game-center-types.js";
import { analyticsRows, auditLabels, releaseChecks, releaseLabels, uploadLabels } from "../src/game-release.js";
import { GameBriefModal, type GameBrief } from "./game-brief.js";
import type { StudioNavigateOptions, StudioSection } from "./studio-shared.js";

const sources: Record<string, string> = {
  "wechat-api": "微信接口", "custom-endpoint": "状态网关", "wechat-cli": "开发者工具", manual: "人工登记",
};
const syncLabels = {ok: "已同步", partial: "部分同步", error: "同步异常", unconfigured: "仅本地", idle: "待同步"};
const analyticsDate = (s?: string) => s?.replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3") || "暂无统计日期";
const format = (n?: number) => n ? new Date(n).toLocaleString("zh-CN", {month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit"}) : "";
const version = (v?: string) => v ? "v" + v : "—";

export function GameOperations({games, game, loading, busy, select, navigate, configure, sync, record, schedule, refresh, edit}: {
  games: Game[];
  game?: Game;
  busy: boolean;
  loading: boolean;
  select: (id: string) => void;
  navigate: (view: StudioSection, projectId?: string, opts?: StudioNavigateOptions) => void;
  configure: (game: Game) => void;
  sync: (game: Game) => void;
  record: (game: Game) => void;
  schedule: () => void;
  refresh: () => void;
  edit: (game: Game, tab: "craft" | "publish") => void;
}) {
  const [brief, setBrief] = useState<GameBrief>();
  const header = <header className="studio-top">
    <div className="studio-identity"><span className="studio-mark"><Rocket size={22}/></span>
      <div><h2>发行与运营</h2><p>核对微信版本、真机验收与留存数据</p></div>
    </div>
    <div className="studio-buttons">
      <select aria-label="运营游戏" disabled={busy || !games.length} value={game?.id ?? ""} onChange={e=>select(e.target.value)}>
        {!game && <option value="">选择收录的游戏</option>}
        {games.map(g=><option key={g.id} value={g.id}>{g.title} · {g.projectName || g.gamePath}{g.archived ? "（归档）" : ""}</option>)}
      </select>
      <button disabled={busy} onClick={schedule} title="定时同步设置" aria-label="定时同步设置"><Clock3 size={16}/></button>
      {game && <button disabled={busy} onClick={()=>configure(game)}><Settings2 size={15}/>微信接入</button>}
      {game && <button className="primary" disabled={busy} onClick={()=>sync(game)}><RefreshCw size={15}/>同步微信</button>}
    </div>
  </header>;
  if (!game) return <>{header}<section className="studio-welcome">
    {loading ? <p role="status">正在读取游戏中心…</p> : <>
      <h3>未找到对应的游戏</h3><p>请在游戏中心扫描工作区或登记工程，再选择要核对的游戏。</p>
      <div className="studio-buttons"><button onClick={refresh}>重新读取</button><button className="primary" onClick={()=>navigate("game-center")}>打开游戏中心</button></div>
    </>}
  </section></>;
  const {wechat: w, title, projectId, gamePath} = game;
  const {devUpload: dev, experience: exp, audit, release, analytics: a} = w;
  const stages = [
    {label:"开发版", status:dev ? uploadLabels[dev.status] : "暂无上传记录", data:dev, at:dev?.uploadedAt, bad:dev?.status === "failed"},
    {label:"体验版", status:exp?.version ? "已记录" : "待核对", data:exp, at:exp?.updatedAt},
    {label:"微信审核", status:audit ? auditLabels[audit.status] : "暂无记录", data:audit, at:audit?.checkedAt, bad:audit?.status === "rejected"},
    {label:"线上版本", status:release ? releaseLabels[release.status] : "暂无记录", data:release, at:release?.releasedAt, good:release?.status === "live"},
  ];
  const checks = releaseChecks(game);
  const remaining = checks.filter(check => !check.done);
  const metrics = analyticsRows(a);
  const facts = metrics.filter(([,v])=>v !== undefined).map(([label,v,unit])=>label + " " + v + unit);
  const canDraft = !!projectId && game.local.exists;
  const draft = (iteration: boolean) => {
    if (!projectId) return;
    const recorded = stages.filter(s=>s.data).map(s=>s.label + " " + version(s.data?.version) + " " + s.status + "（" + (s.data?.source ? sources[s.data.source] : "来源待核对") + "）");
    const context = [recorded.join("，"), "微信同步状态 " + syncLabels[w.lastSyncStatus]];
    setBrief({projectId, gamePath, title: "《" + title + "》" + (iteration ? "运营复盘与迭代实验" : "微信发布前复测"),
      detail: (iteration ? [...context, "运营快照 " + (a?.refDate ?? "日期未知") + "，来源 " + (a ? sources[a.source] : "待同步"), facts.join("，"),
        "核对统计日期和版本归属，区分已知事实和推测。从首局完成率、回访或分享中选一个可验证的假设。只有单日数据时不推断趋势。"]
        : [...context, "本地构建 " + (game.local.buildId || "待核实"), ...remaining.map(c=>c.label + " · " + c.detail),
          "先复核本地代码和已有证据，按风险排序并提出最小修复与复测步骤。保留所有未测项。"]).filter(Boolean).join("\n"),
      acceptance: iteration ? ["明确目标用户、基线、对照组与观察窗口", "列出主指标、保护指标和停止实验的条件", "先提交实验设计，等待确认"] :
        ["列出每项的工程依据及复现方式", "分别记录本地结果与需人工真机验证的步骤", "不代填审核或上线状态"]});
  };
  const center = () => navigate("game-center", projectId, {gamePath});
  return <>{header}
    <section className="ops-panel" aria-label="微信版本进度">
      <div className="ops-head">
        <div><h3>{title}{game.archived ? " · 已归档" : ""}</h3><small>{game.projectName || "未绑定项目"} · {gamePath}</small></div>
        <div className="studio-buttons"><small>{syncLabels[w.lastSyncStatus]} {format(w.lastSyncAt)}</small>
          <button disabled={busy} onClick={center}>游戏档案<ArrowUpRight size={14}/></button></div>
      </div>
      <div className="ops-flow">{stages.map(s=><article key={s.label}>
        <span>{s.label}</span>
        <div><b>{version(s.data?.version)}</b><span className={s.bad ? "ops-bad" : s.good ? "ops-good" : ""}>{s.status}</span></div>
        <small>{s.data ? [sources[s.data.source],format(s.at)].filter(Boolean).join(" · ") : "暂无来源"}</small>
      </article>)}</div>
      {audit?.status === "rejected" && <p className="ops-bad">审核反馈 · {audit.reason || "请到微信公众平台查看驳回原因。"}</p>}
      {w.lastSyncStatus !== "ok" && <p role="status">{w.lastSyncStatus === "error" || w.lastSyncStatus === "partial"
        ? "微信数据可能不完整，请核对接入权限与各项来源时间。" : "尚无完整同步记录。可配置微信接入或手动登记审核与发布状态。"}</p>}
    </section>
    <div className="ops-columns">
      <section className="ops-panel" aria-label="发布核对">
        <div className="ops-head"><h3><ClipboardCheck size={18}/>发布核对</h3><small>{checks.length-remaining.length} / {checks.length} 项通过</small></div>
        <div className="ops-progress" aria-hidden="true">{checks.map(c=><i key={c.label} className={c.done ? "done" : ""}/>)}</div>
        <div>{checks.map(c=><button className="ops-check" key={c.label} disabled={busy} onClick={()=>{
          if (c.action === "config") configure(game);
          else if (c.action === "record") record(game);
          else if (c.action === "center") center();
          else edit(game,c.action);
        }}>
          {c.done ? <CheckCircle2 className="ops-good" size={17}/> : <Circle size={17}/>}
          <strong>{c.label}</strong><small>{c.detail}</small><ChevronRight size={15}/>
        </button>)}</div>
        <div className="studio-buttons">
          <button disabled={busy} onClick={()=>record(game)}>登记真机与审核</button>
          <button disabled={busy || !canDraft} onClick={()=>draft(false)}><Sparkles size={15}/>拟定复测任务</button>
        </div>
      </section>
      <section className="ops-panel" aria-label="运营数据">
        <div className="ops-head"><h3><BarChart3 size={18}/>运营数据</h3><small>{analyticsDate(a?.refDate)}{a && " · " + sources[a.source]}</small></div>
        {facts.length ? <>
          <div className="ops-metrics">{metrics.map(([label,value,unit])=><div key={label}><span>{label}</span>
            <b>{value === undefined ? "—" : value.toLocaleString("zh-CN") + unit}</b>
            {unit === "%" && value !== undefined && <meter aria-label={label} min="0" max="100" value={value}/>}
          </div>)}</div>
          <small>读取于 {format(a?.fetchedAt) || "未知时间"} · 留存按各自观察周期统计</small>
        </> : <div className="ops-empty"><BarChart3 size={28}/><strong>还没有运营数据</strong>
          <p>同步后可查看访问、新增、停留和留存。</p><button disabled={busy} onClick={()=>configure(game)}>检查微信接入</button></div>}
        {w.apiCapabilities?.analyticsStatus === "unauthorized" && <p className="ops-bad">当前微信账号缺少数据接口权限。</p>}
        <div className="studio-buttons">
          <button disabled={busy || !projectId} onClick={()=>navigate("todos",projectId,{gamePath})}>开发待办</button>
          <button disabled={busy || !canDraft || !facts.length} onClick={()=>draft(true)}><Sparkles size={15}/>拟定迭代实验</button>
        </div>
      </section>
    </div>
    {!canDraft && <p className="studio-note">打开游戏档案并关联本地工程后，可按游戏生成任务草稿。</p>}
    {brief && <GameBriefModal brief={brief} onClose={()=>setBrief(undefined)} onTodos={()=>navigate("todos",brief.projectId,{gamePath:brief.gamePath})}/>}
  </>;
}
