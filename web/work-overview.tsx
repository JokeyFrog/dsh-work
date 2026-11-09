import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Snapshot } from "./ui.js";

const number = new Intl.NumberFormat("zh-CN");
const time = new Intl.DateTimeFormat("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });

function PixelAgent({ kind }: { kind: string }) {
  return <svg className="pixel-agent" viewBox="0 0 36 40" shapeRendering="crispEdges" aria-hidden="true">
    <ellipse className="pixel-shadow" cx="18" cy="37" rx="12" ry="2" />
    <g className="pixel-body">
      <path className="pixel-antenna" d="M16 3h4v4h-4zM17 7h2v3h-2z" />
      <path className="pixel-shell" d="M8 10h20v3h3v16h-3v3H8v-3H5V13h3z" />
      <path className="pixel-shine" d="M9 12h17v2H9zM7 14h2v9H7z" />
      <path className="pixel-visor" d="M10 16h16v10H10z" />
      <g className="pixel-eyes"><path d="M12 18h3v4h-3zM21 18h3v4h-3z" /></g>
      <path className="pixel-smile" d="M16 23h4v1h-4z" />
      <path className="pixel-feet" d="M10 32h5v3h-5zM21 32h5v3h-5z" />
      <path className="pixel-arm left" d="M2 20h3v8H2z" />
      <path className="pixel-arm right" d="M31 20h3v8h-3z" />
      {kind === "sync" && <path className="pixel-tool" d="M24 28h2v3h-2zM27 25h2v6h-2zM30 22h2v9h-2z" />}
      {kind === "triage" && <g className="pixel-tool"><path d="M23 26h10v9H23z" /><path className="pixel-tool-ink" d="M25 28h6v1h-6zM25 31h4v1h-4z" /></g>}
      {kind === "confirm" && <path className="pixel-tool" d="M25 26h2v3h3v-5h2v7h-7z" />}
      {kind === "execute" && <g className="pixel-tool"><path d="M22 26h12v9H22z" /><path className="pixel-tool-ink" d="m24 28 2 2-2 2h2l2-2-2-2zM29 32h3v1h-3z" /></g>}
      {kind === "feedback" && <g className="pixel-tool"><path d="M22 27h12v8H22z" /><path className="pixel-tool-ink" d="m23 28 5 3 5-3v2l-5 3-5-3z" /></g>}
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
  const p = s.workProgress, activity = s.controllerActivity;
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
    ["待处理任务", p.pendingTodos, "与待办事项的“待处理”列表一致：包含待处理、执行失败和跟踪中的事项。"],
    ["执行中任务", p.runningTodos, "已派发、尚未完成的待办任务。"],
  ] as const;
  const pendingLink = <button className="text-button work-pending-link" onClick={onPendingTodos}>{number.format(p.pendingTodos)} 项待处理<span aria-hidden="true"> ↗</span></button>;
  const stages = [
    { title: "消息同步", kind: "sync", detail: syncState, active: !s.paused && s.syncStatus === "syncing", error: s.syncStatus === "error",
      content: <><p>{syncState}</p><p className="pixel-popover-muted">{s.lastSync ? `最近同步 ${time.format(s.lastSync)}` : "尚未完成同步"}</p>{pendingLink}
        {p.failedTodos > 0 && <p className="pixel-popover-muted">其中 {number.format(p.failedTodos)} 项执行未完成</p>}
        {s.syncStatus === "error" && <p className="pixel-popover-warning">{s.lastError || "同步异常，请检查网络或登录状态。"}</p>}</> },
    { title: "助理整理", kind: "triage", detail: triageState, active: running || p.processingMessages > 0, error: controller?.phase === "error",
      content: <><p>{activity?.title ?? triageState}{running && controller?.lastStartedAt ? ` · 已用 ${Math.max(0, Math.floor((Date.now() - controller.lastStartedAt) / 60000))} 分钟` : ""}</p>
        {activity && <>
          <p className="pixel-popover-muted">当前模型 · {activity.model}</p>
          <span className="pixel-popover-label">正在处理的对话</span>
          {activity.messages.length ? activity.messages.map(m => <div className="pixel-current-message" key={m.id}><strong>{m.chatName} · {m.senderName}</strong><p>{m.text}</p></div>) : <p className="pixel-popover-muted">正在核对主控历史与工作习惯</p>}
          <span className="pixel-popover-label">当前输出片段</span><pre className="pixel-output">{activity.output || "正在读取上下文，等待模型输出…"}</pre>
        </>}
        {running && !activity && <p className="pixel-popover-muted">正在准备上下文或保存整理结果，尚无输出片段。</p>}
        {controller?.error && !running && <p className="pixel-popover-warning">本轮整理未完成：{controller.error}。{retrying ? `将按 ${controller.intervalSeconds} 秒间隔自动重试。` : "恢复自动整理后继续。"}</p>}
        {controller?.noticeError && <p className="pixel-popover-warning">整理结果已保存，进展通知未送达；可在待办事项中查看。</p>}
        {!running && !controller?.error && <p className="pixel-popover-muted">{number.format(p.waitingMessages)} 条消息等待整理；每轮按当前配置处理。</p>}
      </> },
    { title: "用户确认", kind: "confirm", detail: `${number.format(p.pendingTodos)} 项待处理`, active: false,
      content: <>{pendingLink}<p className="pixel-popover-muted">核对项目归属、补充信息、处理失败结果或确认合入。</p></> },
    { title: "项目执行", kind: "execute", detail: `${number.format(p.runningTodos)} 项执行中`, active: p.runningTodos > 0,
      content: <><p>{number.format(p.runningTodos)} 项任务正在执行</p><p className="pixel-popover-muted">已交给项目的任务会持续回报处理结果。</p></> },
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
