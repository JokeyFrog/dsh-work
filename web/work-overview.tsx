import { type Dispatch, type SetStateAction, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ownerAction, todoStatus } from "./todo-status.js";
import { PixelAgent } from "./pixel-agent.js";
import type { Snapshot } from "./ui.js";
import { activeMergeSession, currentVerification } from "../src/merge-state.js";
import { isRunningTodo } from "../src/todo-tracking.js";

const number = new Intl.NumberFormat("zh-CN");
const time = new Intl.DateTimeFormat("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });

function StageHint({ title, kind, open, setActive, children }: {
  title: string; kind: string; open: boolean; setActive: Dispatch<SetStateAction<string | undefined>>; children: ReactNode;
}) {
  const [position, setPosition] = useState({ left: 12, top: 12 });
  const id = useId(), wrapper = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null), card = useRef<HTMLDivElement>(null);
  const closing = useRef<ReturnType<typeof setTimeout>>(undefined);
  const show = () => { clearTimeout(closing.current); setActive(kind); };
  const close = () => setActive(current => current === kind ? undefined : current);
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!wrapper.current?.contains(e.target as Node)) setActive(current => current === kind ? undefined : current);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open, kind, setActive]);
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
    onMouseLeave={() => { closing.current = setTimeout(() => { if (!wrapper.current?.contains(document.activeElement)) close(); }, 150); }}
    onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) close(); }}
    onKeyDown={e => { if (e.key === "Escape") { trigger.current?.focus(); close(); e.stopPropagation(); } }}>
    <button className="pixel-agent-trigger" ref={trigger} aria-label={`${title}提示`} aria-expanded={open} aria-controls={open ? id : undefined}
      onFocus={show} onClick={show}><PixelAgent kind={kind} /></button>
    {open && <div id={id} ref={card} className="pixel-agent-popover" role="dialog" aria-label={`${title}详情`} style={position}>
      <div className="pixel-popover-heading"><span className="pixel-status-light" />{title}</div>
      {children}
    </div>}
  </div>;
}

function StatusRow({ title, children, active = false }: { title: string; children: ReactNode; active?: boolean }) {
  return <div className={active ? "is-live" : undefined}><dt>{title}</dt><dd>{children}</dd></div>;
}

export function WorkOverview({ s, onPendingTodos, onOwnerTodos, onPendingReplies }: { s: Snapshot; onPendingTodos: () => void; onOwnerTodos: () => void; onPendingReplies: () => void }) {
  const [activeStage, setActiveStage] = useState<string>();
  const [clock, setClock] = useState(Date.now);
  useEffect(() => {
    if (activeStage !== "triage") return;
    setClock(Date.now());
    const timer = setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [activeStage]);
  const now = activeStage === "triage" ? clock : Date.now();
  const runs = s.runs.filter(r => r.state === "running" || r.state === "queued");
  const sending = s.replies.filter(r => r.state === "sending").length + (s.outgoingMessages ?? []).filter(m => m.state === "sending").length;
  const runningRuns = runs.filter(r => r.state === "running").length;
  const p = s.workProgress, activities = s.controllerActivities, replies=s.replyActivity;
  const replying=!!replies?.running.length;
  const activity = activities.find(a => a.kind === "conversation" || a.kind === "style") ?? activities[0];
  const conversations = new Map<string, { name: string; messages: Map<string, { senderName: string; text: string }> }>();
  for (const a of activities.filter(a => a.kind === "messages" || a.kind === "conversation")) {
    for (const message of a.messages) {
      const conversation = conversations.get(message.chatId) ?? { name: message.chatName, messages: new Map() };
      conversation.messages.set(message.id, message);
      conversations.set(message.chatId, conversation);
    }
  }
  const controller = s.projects.find(project => project.controller)?.controller;
  const activeReviews = new Set(s.backgroundActivity?.reviewIds ?? (activity?.todoId ? [activity.todoId] : []));
  const pendingReviews = Object.values(controller?.context?.lifecycle?.pending ?? {}).filter(e => !activeReviews.has(e.todoId));
  const blockedReviews = pendingReviews.filter(e => e.blocked).length;
  const retryingReviews = pendingReviews.filter(e => !e.blocked && e.nextAttemptAt > now).length;
  const readyReviews = pendingReviews.length - blockedReviews - retryingReviews;
  const background = s.backgroundActivity;
  const checks = [background?.supervising && "巡检", background?.advancing && "事项推进", background?.catalog && "项目匹配"].filter(Boolean);
  const merges = s.todos.filter(t => t.state === "tracking" && isRunningTodo(t));
  const runningMerges = merges.filter(t => activeMergeSession(t)?.sessionState === "running" || currentVerification(t)?.state === "running");
  const ownerTodos = s.todos.filter(ownerAction);
  const mergeReviews = ownerTodos.filter(t => t.state === "tracking");
  const unknownReplies = s.replies.filter(r => r.state === "unknown").length + (s.outgoingMessages ?? []).filter(r => r.state === "unknown").length;
  const pendingNotices = (s.channelNotices ?? []).filter(n => n.state === "pending").length;
  const syncState = s.paused ? "同步已暂停" : s.syncStatus === "error" ? "同步异常" : s.syncStatus === "syncing" ? "正在同步" : "同步就绪";
  const retrying = controller?.enabled && !s.paused;
  const running = controller?.phase === "running" || !!activity;
  const triageState = conversations.size ? `正在处理 ${number.format(conversations.size)} 个对话` : activity?.kind === "review" ? "正在复核待办" : activity?.kind === "style" ? "正在整理表达习惯" : activity?.kind === "conversation" ? "正在处理主控对话" : p.processingMessages || activity ? "正在整理" : running ? "整理收尾" : s.paused ? "整理已暂停" : controller?.phase === "error" ? retrying ? "等待自动重试" : "整理未完成" : controller && !controller.enabled ? "自动整理已关闭" : p.waitingMessages ? "等待下一批" : "暂无积压";
  const metrics = [
    ["已同步消息", p.totalMessages, "当前本地保留的消息总数，包含历史补扫；并非账号全部历史。"],
    ["本轮新增", p.syncAdded, "本轮同步新入库的消息；空轮次归零，失败时保留已入库数量。"],
    ["正在整理", p.processingMessages, "当前实际提交给助理处理的消息。"],
    ["等待整理", p.waitingMessages, "符合当前整理范围、尚未处理的消息；不含正在整理的批次。"],
    ["待处理任务", p.pendingTodos, "与待办事项的“待处理”列表一致：等待推进、补充、审查或异常处理的事项。"],
    ["执行中任务", p.runningTodos, "调查、实现、已确认的合入排队与执行，以及合入后验证中的事项。"],
  ] as const;
  const ownerLink = <button className="text-button work-pending-link" onClick={onOwnerTodos}>查看需我处理 · {number.format(ownerTodos.length)} 项<span aria-hidden="true"> ↗</span></button>;
  const stages = [
    { title: "消息同步", kind: "sync", detail: syncState, active: !s.paused && s.syncStatus === "syncing", error: s.syncStatus === "error",
      content: <><p>{syncState}</p><p className="pixel-popover-muted">{s.lastSync ? `最近同步 ${time.format(s.lastSync)}` : "尚未完成同步"}</p>
        <dl className="pixel-status-list"><StatusRow title="本轮新增">{p.syncAdded === undefined ? "尚无记录" : `${p.syncAdded} 条消息`}</StatusRow>
          <StatusRow title="收件箱">{s.inboxError ? "扫描待重试" : s.inboxPending ? `${s.inboxPending} 个会话待扫描` : "暂无待扫描会话"}</StatusRow></dl>
        {s.syncStatus === "error" && <p className="pixel-popover-warning">{s.lastError || "同步异常，请检查网络或登录状态。"}</p>}</> },
    { title: "助理整理", kind: "triage", detail: replying ? "正在准备回复" : triageState, active: replying || running || p.processingMessages > 0, error: controller?.phase === "error",
      content: <><p>{activity?.title ?? triageState}{activity ? ` · 已用 ${Math.max(0, Math.floor((now - activity.startedAt) / 60000))} 分钟` : ""}</p>
        <dl className="pixel-status-list">
          <StatusRow title="消息队列" active={conversations.size > 0}>{number.format(conversations.size)} 个对话处理中 · {p.waitingMessages} 条待整理</StatusRow>
          <StatusRow title="待办复核" active={activeReviews.size > 0}>{activeReviews.size > 0 && `${activeReviews.size} 项复核中 · `}{readyReviews} 项排队{retryingReviews > 0 && ` · ${retryingReviews} 项待重试`}{blockedReviews > 0 && ` · ${blockedReviews} 项待新证据`}</StatusRow>
          {background?.maintenance && <StatusRow title="会话维护" active>处理中</StatusRow>}
          {background?.cancellationPending && <StatusRow title="取消收尾">部分旧请求尚未结束</StatusRow>}
        </dl>
        <span className="pixel-popover-label">正在处理的对话 · {number.format(conversations.size)} 个</span>
        {[...conversations].map(([id, conversation]) => <div className="pixel-current-message" key={id}>
          <strong>{conversation.name}</strong>
          {[...conversation.messages].slice(0, 2).map(([messageId, message]) => {
            const text = message.text.replace(/\s+/g, " ").trim();
            return <p key={messageId}>{message.senderName}：{text.slice(0, 80)}{text.length > 80 ? "…" : ""}</p>;
          })}
          {conversation.messages.size > 2 && <p className="pixel-popover-muted">另有 {conversation.messages.size - 2} 条消息</p>}
        </div>)}
        {!conversations.size && <p className="pixel-popover-muted">当前没有正在处理的对话</p>}
        {activity && <>
          <p className="pixel-popover-muted">当前模型 · {activity.model}</p>
          {activity.kind === "review" && <><span className="pixel-popover-label">待办来源</span>
            {activity.messages.length ? activity.messages.map(m => <div className="pixel-current-message" key={m.id}><strong>{m.chatName} · {m.senderName}</strong><p>{m.text}</p></div>) : <p className="pixel-popover-muted">正在核对事项与执行回执</p>}</>}
          {activity.kind === "style" && <p className="pixel-popover-muted">正在核对主控历史与工作习惯</p>}
          <span className="pixel-popover-label">当前输出片段</span><pre className="pixel-output">{activity.output || "正在读取上下文，等待模型输出…"}</pre>
        </>}
        {running && !activity && <p className="pixel-popover-muted">正在准备上下文或保存整理结果，尚无输出片段。</p>}
        {replies && <div className="pixel-reply-activity">
          <span className="pixel-popover-label">推荐回复</span>
          <p>{replies.running.length} 个会话处理中 · {replies.waiting} 个等待 · 并发上限 {replies.limit}</p>
          {replies.running.map(r=><div className="pixel-current-message" key={r.messageId}><strong>{r.chatName} · {r.senderName}</strong><p>{r.stage} · 已用 {Math.max(0,Math.floor((now-r.startedAt)/1000))} 秒</p><p>{r.text || "核对最新消息的附件"}</p></div>)}
          {!replying && <p className="pixel-popover-muted">{s.paused ? "已暂停" : controller?.enabled ? "只处理近七天的最新事项；依据不足时不推荐。" : "启用主控后处理推荐回复。"}</p>}
        </div>}
        {controller?.error && !running && <p className="pixel-popover-warning">本轮整理未完成：{controller.error}。{retrying ? `将按 ${controller.intervalSeconds} 秒间隔自动重试。` : "恢复自动整理后继续。"}</p>}

        {s.todos.filter(t => activeReviews.has(t.id) && t.id !== activity?.todoId).map(t =>
          <p key={t.id} className="pixel-current-message">复核事项：{t.title}</p>)}
      </> },
    { title: "用户确认", kind: "confirm", detail: `${number.format(ownerTodos.length)} 项需我处理`, active: false,
      content: <><dl className="pixel-status-list">
        <StatusRow title="补充与确认">{ownerTodos.length - mergeReviews.length} 项</StatusRow>
        <StatusRow title="审查合入">{mergeReviews.length} 项</StatusRow>
      </dl>
      {ownerTodos.slice(0, 3).map(t => <p key={t.id} className="pixel-current-message"><strong>{t.title}</strong><br/>{ownerAction(t)}</p>)}
      {ownerLink}</> },
    { title: "项目执行", kind: "execute", detail: `${number.format(p.runningTodos)} 项执行中`, active: runningRuns > 0 || checks.length > 0 || runningMerges.length > 0,
      content: <><dl className="pixel-status-list">
        <StatusRow title="执行任务" active={runningRuns > 0}>{runningRuns} 项运行 · {runs.length - runningRuns} 项排队</StatusRow>
        {merges.length > 0 && <StatusRow title="合入跟进" active={runningMerges.length > 0}>{runningMerges.length} 项运行 · {merges.length - runningMerges.length} 项排队或待回执</StatusRow>}
        <StatusRow title="后台检查" active={checks.length > 0}>{checks.length ? checks.join(" · ") : s.paused ? "已暂停" : controller?.enabled ? "等待巡检" : "未启用"}</StatusRow></dl>
        {runs.map(run =>
          <p className="pixel-current-message" key={run.id}>{run.modelWaiting ? "等待模型服务" : run.state === "running" ? "执行中" : "排队中"} · {run.todoIds.map(id => s.todos.find(t => t.id === id)?.title ?? id).join("、")}</p>)}
        {merges.map(t => <p className="pixel-current-message" key={t.id}>{todoStatus(t, s).label} · {t.title}</p>)}</> },
    { title: "反馈会话", kind: "feedback", detail: sending ? `${sending} 条发送中` : `${number.format(p.draftReplies)} 条待发送`, active: sending > 0,
      content: <><button className="text-button" onClick={onPendingReplies}>查看待回复对话 · {number.format(p.draftReplies)} 条草稿 ↗</button><p className="pixel-popover-muted">进入对话查看浅色草稿，按 Tab 采用后可编辑并发送。</p><dl className="pixel-status-list">
        <StatusRow title="反馈草稿">{p.draftReplies} 条待发送</StatusRow>
        <StatusRow title="投递中" active={sending > 0}>{sending} 条发送中</StatusRow>
        <StatusRow title="进展通知">{pendingNotices} 条待投递</StatusRow>
        {unknownReplies > 0 && <StatusRow title="结果未确认">{unknownReplies} 条需核对</StatusRow>}
      </dl>{controller?.noticeError && <p className="pixel-popover-warning">进展通知未送达，请核对反馈记录。</p>}</> },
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
        <StageHint title={stage.title} kind={stage.kind} open={activeStage === stage.kind} setActive={setActiveStage}>
          {stage.content}
        </StageHint>
        <span><b>{stage.title}</b><small>{stage.detail}</small></span>
      </li>)}
    </ol>
    {s.coverage?.includes("未确认") && <p className="work-overview-note">{s.coverage}</p>}
  </section>;
}
