import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Snapshot } from "./ui.js";
import { activeMergeSession, currentVerification } from "../src/merge-state.js";

const number = new Intl.NumberFormat("zh-CN");
const time = new Intl.DateTimeFormat("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });

function PixelAgent({ kind }: { kind: string }) {
  return <svg className="pixel-agent" viewBox="0 0 96 104" shapeRendering="crispEdges" aria-hidden="true">
    <path className="pixel-shadow" d="M20 98h58v2h6v2H14v-2h6z" />
    <g className="pixel-body">
      <path className="pixel-antenna" d="M42 4h10v2h2v8h-2v2H42v-2h-2V6h2zM46 16h4v6h-4z" />
      <path className="pixel-shine" d="M44 6h6v2h-6z" />
      <path className="pixel-feet" d="M28 86h12v6h2v4H24v-6h4zM54 86h12v6h4v4H52v-4h2z" />
      <path className="pixel-shell" d="M28 64h38v4h4v16h-4v4H28v-4h-4V68h4z" />
      <path className="pixel-panel" d="M30 68h34v14H30z" />
      <path className="pixel-joints" d="M32 86h6v4h-6zM56 86h6v4h-6zM34 94h8v2h-8zM62 94h8v2h-8z" />
      <path className="pixel-chest" d="M36 72h6v6h-6zM46 72h12v2H46zM46 76h8v2h-8z" />
      <g className="pixel-arm left"><path d="M16 64h8v4h4v12h-4v6h-8v-4h-4V68h4z" /><path className="pixel-panel" d="M16 70h6v10h-6z" /></g>
      <g className="pixel-arm right"><path d="M70 64h8v4h4v14h-4v4h-8v-6h-4V68h4z" /><path className="pixel-panel" d="M72 70h6v10h-6z" /></g>
      <path className="pixel-shell" d="M22 20h50v4h6v6h4v28h-4v6h-6v4H22v-4h-6v-6h-4V30h4v-6h6z" />
      <path className="pixel-panel" d="M24 24h46v4h6v30h-6v6H24v-6h-6V30h6z" />
      <path className="pixel-shine" d="M26 24h42v2H26zM20 30h2v24h-2zM24 28h6v2h-6z" />
      <path className="pixel-visor" d="M28 32h36v2h6v22h-6v4H28v-4h-4V36h4z" />
      <path className="pixel-visor-glint" d="M30 34h30v2H30zM26 38h2v12h-2z" />
      <g className="pixel-eyes"><path d="M32 40h8v10h-8zM54 40h8v10h-8z" /><path className="pixel-eye-glint" d="M34 40h2v2h-2zM56 40h2v2h-2z" /></g>
      <path className="pixel-smile" d="M42 52h10v2H42z" />
      <path className="pixel-cheek" d="M28 52h6v2h-6zM60 52h6v2h-6z" />
      <path className="pixel-joints" d="M14 36h4v14h-4zM76 36h4v14h-4z" />
      {kind === "sync" && <g className="pixel-tool"><path d="M68 78h26v18H68z" /><path className="pixel-tool-ink" d="M72 88h4v4h-4zM78 84h4v8h-4zM84 80h4v12h-4z" /><path className="pixel-tool-detail" d="M70 94h22v2H70zM84 68h4v2h-4zM90 72h4v4h-4z" /></g>}
      {kind === "triage" && <g className="pixel-tool"><path d="M68 70h24v28H68z" /><path className="pixel-tool-ink" d="M72 74h16v20H72z" /><path className="pixel-tool-detail" d="M76 68h8v8h-8zM74 80h12v2H74zM74 84h12v2H74zM74 88h8v2h-8z" /></g>}
      {kind === "confirm" && <g className="pixel-tool"><path d="M68 72h24v20h-4v4h-8v4h-4v-4h-8z" /><path className="pixel-tool-ink" d="M72 76h16v12H72z" /><path className="pixel-tool-detail" d="M74 80h4v4h4v-8h4v10H74z" /></g>}
      {kind === "execute" && <g className="pixel-tool"><path d="M64 72h30v24H64zM62 96h34v4H62z" /><path className="pixel-tool-ink" d="M68 76h22v16H68z" /><path className="pixel-tool-detail" d="m70 78 6 6-6 6h4l6-6-6-6zM82 88h6v2h-6zM72 96h14v2H72z" /></g>}
      {kind === "feedback" && <g className="pixel-tool"><path d="M64 76h30v22H64z" /><path className="pixel-tool-ink" d="M68 80h22v14H68z" /><path className="pixel-tool-detail" d="m66 78 13 10 13-10v4L79 92 66 82zM68 94h22v2H68z" /></g>}
    </g>
  </svg>;
}

function StageHint({ title, kind, children }: { title: string; kind: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState({ left: 12, top: 12 });
  const id = useId(), wrapper = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null), card = useRef<HTMLDivElement>(null);
  const closing = useRef<ReturnType<typeof setTimeout>>(undefined);
  const show = () => { clearTimeout(closing.current); setOpen(true); };
  useEffect(() => () => clearTimeout(closing.current), []);
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const anchor = trigger.current!.getBoundingClientRect(), box = card.current!.getBoundingClientRect();
      const preferred = kind === "sync" ? anchor.left : anchor.left + anchor.width / 2 - box.width / 2;
      const left = Math.max(12, Math.min(window.innerWidth - box.width - 12, preferred));
      const below = anchor.bottom + 8;
      const top = below + box.height <= window.innerHeight - 12 ? below : Math.max(12, anchor.top - box.height - 8);
      setPosition({ left, top });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => { window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true); };
  }, [open, children, kind]);
  return <div className="pixel-agent-wrapper" ref={wrapper} onMouseEnter={show}
    onMouseLeave={() => { closing.current = setTimeout(() => { if (!wrapper.current?.contains(document.activeElement)) setOpen(false); }, 150); }}
    onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}
    onKeyDown={e => { if (e.key === "Escape") { trigger.current?.focus(); setOpen(false); e.stopPropagation(); } }}>
    <button className="pixel-agent-trigger" ref={trigger} aria-label={`${title}提示`} aria-expanded={open} aria-controls={open ? id : undefined}
      onFocus={show} onClick={show}><PixelAgent kind={kind} /></button>
    {open && <div id={id} ref={card} className="pixel-agent-popover" role="dialog" aria-label={`${title}详情`} style={position}>
      <div className="pixel-popover-heading"><span className="pixel-status-light" />{title}</div>
      {children}
    </div>}
  </div>;
}

export function WorkOverview({ s, onPendingTodos, onPendingReplies }: { s: Snapshot; onPendingTodos: () => void; onPendingReplies: () => void }) {
  const p = s.workProgress, activity = s.controllerActivity, replies=s.replyActivity;
  const replying=!!replies?.running.length;
  const controller = s.projects.find(project => project.controller)?.controller;
  const syncState = s.paused ? "同步已暂停" : s.syncStatus === "error" ? "同步异常" : s.syncStatus === "syncing" ? "正在同步" : "同步就绪";
  const retrying = controller?.enabled && !s.paused;
  const running = controller?.phase === "running" || !!activity;
  const triageState = p.processingMessages || activity ? "正在整理" : running ? "整理收尾" : s.paused ? "整理已暂停" : controller?.phase === "error" ? retrying ? "等待自动重试" : "整理未完成" : controller && !controller.enabled ? "自动整理已关闭" : p.waitingMessages ? "等待下一批" : "暂无积压";
  const metrics = [
    ["已同步消息", p.totalMessages, "当前本地保留的消息总数，包含历史补扫；并非账号全部历史。"],
    ["本轮新增", p.syncAdded, "本轮同步新入库的消息；空轮次归零，失败时保留已入库数量。"],
    ["正在整理", p.processingMessages, "当前实际提交给助理处理的消息。"],
    ["等待整理", p.waitingMessages, "符合当前整理范围、尚未处理的消息；不含正在整理的批次。"],
    ["待处理任务", p.pendingTodos, "与待办事项的“待处理”列表一致：等待推进、补充、审查或异常处理的事项。"],
    ["执行中任务", p.runningTodos, "调查、实现、已确认的合入排队与执行，以及合入后验证中的事项。"],
  ] as const;
  const pendingLink = <button className="text-button work-pending-link" onClick={onPendingTodos}>{number.format(p.pendingTodos)} 项待处理<span aria-hidden="true"> ↗</span></button>;
  const stages = [
    { title: "消息同步", kind: "sync", detail: syncState, active: !s.paused && s.syncStatus === "syncing", error: s.syncStatus === "error",
      content: <><p>{syncState}</p><p className="pixel-popover-muted">{s.lastSync ? `最近同步 ${time.format(s.lastSync)}` : "尚未完成同步"}</p>{pendingLink}
        {p.failedTodos > 0 && <p className="pixel-popover-muted">其中 {number.format(p.failedTodos)} 项执行未完成</p>}
        {s.syncStatus === "error" && <p className="pixel-popover-warning">{s.lastError || "同步异常，请检查网络或登录状态。"}</p>}</> },
    { title: "助理整理", kind: "triage", detail: replying ? "正在准备回复" : triageState, active: replying || running || p.processingMessages > 0, error: controller?.phase === "error",
      content: <><p>{activity?.title ?? triageState}{running && controller?.lastStartedAt ? ` · 已用 ${Math.max(0, Math.floor((Date.now() - controller.lastStartedAt) / 60000))} 分钟` : ""}</p>
        {activity && <>
          <p className="pixel-popover-muted">当前模型 · {activity.model}</p>
          <span className="pixel-popover-label">正在处理的对话</span>
          {activity.messages.length ? activity.messages.map(m => <div className="pixel-current-message" key={m.id}><strong>{m.chatName} · {m.senderName}</strong><p>{m.text}</p></div>) : <p className="pixel-popover-muted">正在核对主控历史与工作习惯</p>}
          <span className="pixel-popover-label">当前输出片段</span><pre className="pixel-output">{activity.output || "正在读取上下文，等待模型输出…"}</pre>
        </>}
        {running && !activity && <p className="pixel-popover-muted">正在准备上下文或保存整理结果，尚无输出片段。</p>}
        {replies && <div className="pixel-reply-activity">
          <span className="pixel-popover-label">推荐回复</span>
          <p>{replies.running.length} 个会话处理中 · {replies.waiting} 个等待 · 并发上限 {replies.limit}</p>
          {replies.running.map(r=><div className="pixel-current-message" key={r.messageId}><strong>{r.chatName} · {r.senderName}</strong><p>{r.stage} · 已用 {Math.max(0,Math.floor((Date.now()-r.startedAt)/1000))} 秒</p><p>{r.text || "核对最新消息的附件"}</p></div>)}
          {!replying && <p className="pixel-popover-muted">{s.paused ? "已暂停" : controller?.enabled ? "只处理近七天的最新事项；依据不足时不推荐。" : "启用主控后处理推荐回复。"}</p>}
        </div>}
        {controller?.error && !running && <p className="pixel-popover-warning">本轮整理未完成：{controller.error}。{retrying ? `将按 ${controller.intervalSeconds} 秒间隔自动重试。` : "恢复自动整理后继续。"}</p>}
        {controller?.noticeError && <p className="pixel-popover-warning">整理结果已保存，进展通知未送达；可在待办事项中查看。</p>}
        {!running && !controller?.error && <p className="pixel-popover-muted">{number.format(p.waitingMessages)} 条消息等待整理；每轮按当前配置处理。</p>}
      </> },
    { title: "用户确认", kind: "confirm", detail: `${number.format(p.pendingTodos)} 项待处理`, active: false,
      content: <>{pendingLink}<p className="pixel-popover-muted">核对项目归属、补充信息、处理失败结果或确认合入。</p></> },
    { title: "项目执行", kind: "execute", detail: `${number.format(p.runningTodos)} 项执行中`, active: s.todos.some(t => t.state === "running" || t.state === "tracking" &&
        (activeMergeSession(t)?.sessionState === "running" || currentVerification(t)?.state === "running")),
      content: <><p>{number.format(p.runningTodos)} 项任务正在推进</p><p className="pixel-popover-muted">包含已确认的合入排队、执行与验证；具体阶段在待办事项中查看。</p></> },
    { title: "反馈会话", kind: "feedback", detail: `${number.format(p.draftReplies)} 条待发送`, active: false,
      content: <><button className="text-button" onClick={onPendingReplies}>查看待回复对话 · {number.format(p.draftReplies)} 条草稿 ↗</button><p className="pixel-popover-muted">进入对话查看浅色草稿，按 Tab 采用后可编辑并发送。</p></> },
  ];
  return <section className="work-overview" aria-label="当前工作概览">
    <div className="work-overview-heading"><h2>工作概览</h2></div>
    <dl className="work-metrics">
      {metrics.map(([label, value, hint]) => <div key={label} title={hint}>
        <dt>{label}</dt><dd>{label === "待处理任务" ? <button className="work-metric-link" aria-label={`查看 ${number.format(value)} 项待处理任务`} onClick={onPendingTodos}>{number.format(value)}</button> : value === undefined ? "—" : number.format(value)}</dd>
      </div>)}
    </dl>
    <ol className="work-stages" aria-label="消息处理流程">
      {stages.map(stage => <li key={stage.title} className={`work-stage pixel-${stage.kind}${stage.active ? " active" : ""}${stage.error ? " has-error" : ""}`}>
        <StageHint title={stage.title} kind={stage.kind}>{stage.content}</StageHint>
        <span><b>{stage.title}</b><small>{stage.detail}</small></span>
      </li>)}
    </ol>
    {s.coverage?.includes("未确认") && <p className="work-overview-note">{s.coverage}</p>}
  </section>;
}
