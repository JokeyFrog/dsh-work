import { MessageComposer, type MessageDraft } from "./composer.js";
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Inbox,
  AtSign,
  MessageSquare,
  Users,
  UserRound,
  Search,
  Link2,
  X,
  ChevronRight,
  FolderOpen,
  Reply as ReplyIcon,
  Copy,
  Check,
} from "lucide-react";
import type { Chat, Message, InboxItem } from "../src/types.js";
import { api, type Snapshot, type RunAction } from "./ui.js";
import { chatDisplayName } from "../src/chat-display.js";
import { QuotedBubble } from "./message-quote.js";
import { AttachmentCard } from "./attachments.js";
const day = new Intl.DateTimeFormat("zh-CN", { month: "long", day: "numeric", weekday: "short" });
const time = (n: number) =>
  new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(n);
const flip = (ids: string[], id: string) =>
  ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
function CopyMessage({ message }: { message: Message }) {
  const [status, setStatus] = useState<"idle" | "copied" | "error">("idle");
  useEffect(() => {
    if (status === "idle") return;
    const timer = setTimeout(() => setStatus("idle"), 2500);
    return () => clearTimeout(timer);
  }, [status]);
  const text = [message.text, !message.quote && message.attachment && `[${message.attachment.kind === "image" ? "图片" : "文件"}] ${message.attachment.name}`].filter(Boolean).join("\n");
  return <>
    <button className="icon message-copy" aria-label={status === "copied" ? "已复制消息" : "复制消息"} title={status === "copied" ? "已复制" : "复制消息"}
      disabled={!text} onClick={async () => {
        try { await navigator.clipboard.writeText(text); setStatus("copied"); }
        catch { setStatus("error"); }
      }}>{status === "copied" ? <Check size={14} /> : <Copy size={14} />}</button>
    {status !== "idle" && <span className={status === "error" ? "message-copy-error" : "sr-only"} role="status">{status === "copied" ? "消息已复制" : "复制失败，请重试"}</span>}
  </>;
}
export function Messages({
  s,
  onBind,
  run,
  replyFilterRequest = 0,
  onRefresh,
}: {
  s: Snapshot;
  onBind: (ids: string[]) => void;
  run: RunAction;
  replyFilterRequest?: number;
  onRefresh: () => void;
}) {
  const [active, setActive] = useState<string>(),
    [focus, setFocus] = useState<number>(),
    [history, setHistory] = useState<Message[]>([]),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(false),
    [filter, setFilter] = useState("all"),
    [query, setQuery] = useState(""),
    [drawer, setDrawer] = useState(false),
    [allFilter, setAllFilter] = useState("all"),
    [allQuery, setAllQuery] = useState(""),
    [selected, setSelected] = useState<string[]>([]);
  const [drafts,setDrafts] = useState<Record<string,MessageDraft>>({});
  const [sentVersion,setSentVersion] = useState(0);
  const search = useRef<HTMLInputElement>(null);
  const activeChat = useRef(active);
  activeChat.current = active;
  const dialog = useRef<HTMLDialogElement>(null),
    historyNode = useRef<HTMLDivElement>(null);
  const historyView = useRef<{ chatId: string; focus?: number; sentVersion: number }>(undefined);
  const scrollPending = useRef(false);
  const chat = s.chats.find((c) => c.id === active),
    binding = s.bindings.find((b) => b.chatId === active),
    project = s.projects.find((p) => p.id === binding?.projectId);
  const blocked = !!active && !!s.blockedChatIds?.includes(active);
  const displayName = (c: Chat) =>
    chatDisplayName(c, s.inbox, [...s.messages, ...history]);
  const pending = s.replies.filter(r => s.workProgress.pendingReplyIds.includes(r.id));
  const replyCount = (id: string) => pending.filter(r => r.chatId === id).length;
  const extra = s.chats.filter(c => replyCount(c.id) && !s.inbox.some(i => i.chatId === c.id)).map(c => ({
    chatId:c.id, messageId:"", seq:c.latestSeq, time:c.lastTime, senderName:"", preview:c.preview,
    kind:c.kind === "direct" ? "direct" as const : "mention" as const,
  }));
  const inbox = [...(s.inbox ?? []), ...(filter === "reply" ? extra : [])]
    .sort((a, b) => b.time - a.time)
    .filter(
      (i) =>
        !s.blockedChatIds?.includes(i.chatId) &&
        (filter === "all" || (filter === "reply" ? replyCount(i.chatId) > 0 : i.kind === filter)) &&
        (
          i.senderName +
          " " +
          (s.chats.find((c) => c.id === i.chatId)?.name ?? "") +
          " " +
          i.preview
        )
          .toLowerCase()
          .includes(query.toLowerCase()),
    );
  const all = s.chats.filter(
    (c) =>
      displayName(c).toLowerCase().includes(allQuery.toLowerCase()) &&
      (allFilter === "all" ||
        allFilter === c.kind ||
        (allFilter === "blocked" && s.blockedChatIds?.includes(c.id)) ||
        (allFilter === "bound" && s.bindings.some((b) => b.chatId === c.id))),
  );
  const selectable = all.filter((c) => ["group", "direct"].includes(c.kind));
  const open = (id: string, seq?: number) => {
    setActive(id);
    setFocus(seq);
    setDrawer(false);
  };
  useEffect(() => {
    if (!replyFilterRequest) return;
    setFilter("reply"); setQuery("");
    if (!pending.some(r => r.chatId === active) && pending[0]) open(pending[0].chatId);
    search.current?.focus();
    search.current?.scrollIntoView({block:"nearest"});
  }, [replyFilterRequest]);
  useEffect(() => {
    if (!active && s.inbox?.length) open(s.inbox[0]!.chatId, s.inbox[0]!.seq);
  }, [s.inbox?.[0]?.messageId, active]);
  useEffect(() => {
    if (drawer) dialog.current?.showModal();
    else dialog.current?.close();
  }, [drawer]);
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    const previous = historyView.current;
    const navigate = previous?.chatId !== active || previous.focus !== focus || previous.sentVersion !== sentVersion;
    const replace = previous?.chatId !== active || (previous.focus !== focus && previous.sentVersion === sentVersion);
    setLoading(navigate);
    setError("");
    void api<Message[]>("history", {
      chatId: active,
      ...(navigate && focus ? { aroundSeq: focus } : {}),
    })
      .then((v) => {
        if (cancelled) return;
        historyView.current = { chatId: active, focus, sentVersion };
        scrollPending.current = navigate;
        setHistory(old => {
          if (replace) return v;
          // Sync returns a rolling window; retain the records already being read.
          const ids = new Set(old.map(m => m.id));
          const latest = old.at(-1)?.seq ?? -Infinity;
          const added = v.filter(m => m.seq > latest && !ids.has(m.id));
          return added.length ? [...old, ...added.sort((a, b) => a.seq - b.seq)] : old;
        });
      })
      .catch((e) => {
        if (!cancelled) setError(e.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [active, focus, s.lastSync, sentVersion, blocked]);
  useLayoutEffect(() => {
    if (!loading && scrollPending.current) {
      scrollPending.current = false;
      const node = historyNode.current?.querySelector('[data-focused="true"]');
      if (node) node.scrollIntoView({ block: "center" });
      else if (historyNode.current)
        historyNode.current.scrollTop = historyNode.current.scrollHeight;
    }
  }, [history, loading]);
  const associate = (ids: string[]) => {
    setDrawer(false);
    onBind(ids);
  };
  return (
    <>
      {s.inboxError && (
        <p className="inline-error">收件箱更新未完成：{s.inboxError}</p>
      )}
      <section className="message-panel inbox-panel">
        <div className="chat-list">
          <div className="list-toolbar inbox-toolbar">
            <div className="search">
              <Search size={15} aria-hidden="true" />
              <input
                ref={search}
                aria-label="搜索相关消息"
                placeholder="搜索相关消息"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
            <div className="segmented inbox-filters" role="group" aria-label="相关消息筛选">
              {[
                ["all", "全部"],
                ["mention", "@我/所有人"],
                ["direct", "私聊"],
                ["reply", "待回复"],
              ].map(([k, n]) => (
                <button
                  type="button"
                  key={k}
                  className={filter === k ? "active" : ""}
                  aria-pressed={filter === k}
                  aria-label={n}
                  title={k === "mention" ? "提及我或所有人" : undefined}
                  onClick={() => setFilter(k!)}
                >
                  {k === "mention" ? <AtSign size={16} aria-hidden="true" /> : n}
                </button>
              ))}
            </div>
          </div>
          <div className="chat-scroll">
            {inbox.map((i) => {
              const c = s.chats.find((c) => c.id === i.chatId);
              return c ? (
                <button
                  key={i.chatId}
                  className={"inbox-item" + (active === c.id ? " active" : "")}
                  title={`${displayName(c)} · ${i.kind === "mention" ? "提及我或所有人" : "发给我"}${s.bindings.some((b) => b.chatId === c.id) ? " · 已关联项目" : ""}\n${i.kind === "mention" ? i.senderName + "：" : ""}${i.preview || "新消息"}`}
                  onClick={() => open(c.id, i.seq)}
                >
                  <span className={"avatar " + c.kind}>
                    {i.kind === "mention" ? (
                      <AtSign size={18} />
                    ) : (
                      <UserRound size={18} />
                    )}
                  </span>
                  <span className="inbox-info">
                    <b title={displayName(c)}>{displayName(c)}</b>
                    <span>
                      {i.kind === "mention" ? i.senderName + "：" : ""}
                      {i.preview || "新消息"}
                    </span>
                  </span>
                  <span className="inbox-meta">
                    <time>{time(i.time)}</time>
                    {!!replyCount(c.id) && <small className="reply-pending-badge" aria-label={`${replyCount(c.id)} 条待回复`}>待回复 {replyCount(c.id)}</small>}
                  </span>
                </button>
              ) : null;
            })}
            {!inbox.length && (
              <div className="empty">
                <Inbox size={26} />
                <h3>{filter === "reply" ? "暂无待回复对话" : s.inboxPending ? "正在查找相关消息" : "暂无相关消息"}</h3>
                <small>{filter === "reply" ? "发送成功后，对话会自动移出此列表。" : "近一周群内 @ 我、@ 所有人与收到的私聊"}</small>
              </div>
            )}
          </div>
          <button
            type="button"
            className="btn-all-chats"
            title={`查看全部会话（共 ${s.chats.length} 个）`}
            aria-haspopup="dialog"
            onClick={() => setDrawer(true)}
          >
            <MessageSquare size={15} aria-hidden="true" />
            全部会话
            <small>{s.chats.length}</small>
            <ChevronRight size={14} aria-hidden="true" />
          </button>
        </div>
        <div className="chat-detail">
          {!chat ? (
            <div className="empty">
              <MessageSquare size={28} />
              <h3>选择相关会话</h3>
              <button onClick={() => setDrawer(true)}>查看全部会话</button>
            </div>
          ) : (
            <>
              <div className="chat-header">
                <div>
                  <h2>{displayName(chat)}{!!replyCount(chat.id) && <small className="reply-pending-badge">待回复 {replyCount(chat.id)}</small>}</h2>
                  {(project || binding || chat.kind === "file-helper") && <p>
                    {project?.name ?? binding?.target.name ?? "文件传输助手"}
                  </p>}
                </div>
                <div className="button-row">
                  {chat.kind === "group" && <button onClick={() => run(async () => {
                    await api("chats/block", { chatId: chat.id, blocked: !blocked });
                  })}>{blocked ? "解除屏蔽" : "屏蔽此群"}</button>}
                  {focus && (
                    <button onClick={() => setFocus(undefined)}>
                      最新消息
                    </button>
                  )}
                  {["group", "direct"].includes(chat.kind) && (
                    <button
                      className="secondary"
                      onClick={() => associate([chat.id])}
                    >
                      <Link2 size={13} />
                      {binding ? "修改关联" : "关联项目"}
                    </button>
                  )}
                </div>
              </div>
              {blocked && <p className="blocked-notice" role="status">此群已屏蔽：不再自动接收和处理消息，仅显示已保存内容。解除后从新消息恢复。</p>}
              <div className="message-history" ref={historyNode} role="log" aria-label={`${displayName(chat)}的消息记录`} aria-live="off">
                {loading && <p className="muted">正在读取…</p>}
                {error && (
                  <p role="alert" className="inline-error">
                    {error}
                  </p>
                )}
                {!loading && !history.length && !error && (
                  <div className="empty">暂无可读取的消息</div>
                )}
                {history.map((m, index) => (
                  <Fragment key={m.id}>
                  {(!index || new Date(m.time).toDateString() !== new Date(history[index - 1]!.time).toDateString()) && m.time > 0 && <div className="message-day"><time dateTime={new Date(m.time).toISOString()}>{day.format(m.time)}</time></div>}
                  <article
                    data-focused={m.seq === focus}
                    className={
                      "message " +
                      (m.own ? "own " : "") +
                      (m.seq === focus ? "focused" : "")
                    }
                  >
                    <span className="message-avatar">
                      {m.senderName.slice(0, 1) || "?"}
                    </span>
                    <div className="message-content">
                      <div className="message-meta">
                        <b>{m.senderName}</b>
                        <time>{m.time ? time(m.time) : ""}</time>
                        {m.mentions?.includes("all") ? (
                          <span className="mention-label">@ 所有人</span>
                        ) : m.mentions?.includes(s.account!.username) && (
                          <span className="mention-label">@ 我</span>
                        )}
                        {["direct","group","file-helper"].includes(chat.kind) && m.chatId === chat.id &&
                          (m.imType ? ["text","image","quote_message"].includes(m.imType) : (!!m.text || m.attachment?.kind === "image")) &&
                          <button type="button" className="icon message-copy" aria-label="引用这条消息" title="引用这条消息"
                            disabled={s.account?.status === "expired" || drafts[chat.id]?.sending || drafts[chat.id]?.uncertain || !!drafts[chat.id]?.attachments?.length}
                            onClick={() => setDrafts(old=>({...old,[chat.id]:{...old[chat.id],text:old[chat.id]?.text ?? "",
                              quote:{chatId:chat.id,seq:m.seq,senderName:m.senderName,text:m.text,attachment:m.quote ? undefined : m.attachment},
                              reply:undefined,quoteUnavailable:false,textId:undefined,status:undefined}}))}><ReplyIcon size={14}/></button>}
                        <CopyMessage message={m} />
                      </div>
                      {m.quote ? <QuotedBubble message={m} quote={m.quote}/> : m.attachment ? (
                        <AttachmentCard a={m.attachment} s={s} run={run} />
                      ) : (
                        <p className="message-text">{m.text || "此消息类型暂不展示正文"}</p>
                      )}
                    </div>
                  </article>
                  </Fragment>
                ))}
              </div>
              {(["direct","group"].includes(chat.kind) || (chat.kind === "file-helper" && (drafts[chat.id]?.quote || drafts[chat.id]?.text))) && <MessageComposer
                key={s.account?.username+":"+chat.id} chatId={chat.id} chatName={displayName(chat)} quoteRequired={chat.kind === "file-helper"}
                draft={drafts[chat.id] ?? {text:""}} onChange={value=>setDrafts(old=>({...old,[chat.id]:value}))} disabled={s.account?.status === "expired"}
                replies={pending.filter(r=>r.chatId===chat.id)}
                onSent={()=>{onRefresh();if(activeChat.current===chat.id){setFocus(undefined);setSentVersion(v=>v+1);}}}/>}
              {binding && (
                <div className="chat-footer">
                  <FolderOpen size={13} />
                  {project?.name ?? binding.target.name}
                  <span>
                    {project?.bot?.state === "online"
                      ? "助理在线"
                      : "项目已关联"}
                  </span>
                  <button
                    className="text-button"
                    onClick={() =>
                      run(async () => {
                        await api("unbind", { chatId: chat.id });
                      })
                    }
                  >
                    解除关联
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </section>
      <dialog
        ref={dialog}
        className="conversation-drawer"
        onCancel={() => setDrawer(false)}
        onClick={(e) => {
          if (e.target === e.currentTarget) setDrawer(false);
        }}
      >
        <div className="drawer-inner">
          <div className="modal-head">
            <h2>
              全部会话 <small>{s.chats.length}</small>
            </h2>
            <button
              className="icon"
              aria-label="关闭会话抽屉"
              onClick={() => setDrawer(false)}
            >
              <X size={17} />
            </button>
          </div>
          <div className="list-toolbar">
            <div className="search">
              <Search size={15} />
              <input
                placeholder="搜索会话名称"
                value={allQuery}
                onChange={(e) => setAllQuery(e.target.value)}
              />
            </div>
            <div className="segmented">
              {[
                ["all", "全部"],
                ["group", "群组"],
                ["direct", "私聊"],
                ["bound", "已关联"],
                ["blocked", "已屏蔽"],
              ].map(([k, n]) => (
                <button
                  key={k}
                  className={allFilter === k ? "active" : ""}
                  onClick={() => setAllFilter(k!)}
                >
                  {n}
                </button>
              ))}
            </div>
          </div>
          <div className="selection-bar">
            <label>
              <input
                type="checkbox"
                aria-label="选择当前列表全部群组和私聊"
                checked={
                  !!selectable.length &&
                  selectable.every((c) => selected.includes(c.id))
                }
                onChange={(e) =>
                  setSelected(
                    e.target.checked ? selectable.map((c) => c.id) : [],
                  )
                }
              />
              已选 {selected.length}
            </label>
            <button
              disabled={!selected.length}
              onClick={() => associate(selected)}
            >
              <Link2 size={13} />
              关联项目
            </button>
          </div>
          <div className="drawer-chats">
            {all.map((c) => (
              <div key={c.id} className="chat-row">
                <input
                  type="checkbox"
                  aria-label={"选择 " + displayName(c)}
                  disabled={!["group", "direct"].includes(c.kind)}
                  checked={selected.includes(c.id)}
                  onChange={() => setSelected(flip(selected, c.id))}
                />
                <button className="chat-choice" onClick={() => open(c.id)}>
                  <span className={"avatar " + c.kind}>
                    {c.kind === "group" ? (
                      <Users size={18} />
                    ) : c.kind === "file-helper" ? (
                      <FolderOpen size={18} />
                    ) : (
                      <UserRound size={18} />
                    )}
                  </span>
                  <span className="chat-info">
                    <b title={displayName(c)}>{displayName(c)}</b>
                    <span title={c.preview || "查看消息"}>
                      {c.preview || "查看消息"}
                    </span>
                    <small>
                      {s.blockedChatIds?.includes(c.id) ? "已屏蔽 · " : ""}
                      {s.projects.find((p) =>
                        s.bindings.some(
                          (b) => b.chatId === c.id && b.projectId === p.id,
                        ),
                      )?.name ??
                        (s.bindings.some((b) => b.chatId === c.id)
                          ? "已关联"
                          : "未关联")}
                    </small>
                  </span>
                  <ChevronRight size={13} />
                </button>
              </div>
            ))}
            {!all.length && <div className="empty">没有匹配的会话</div>}
          </div>
          <p className="coverage">{s.coverage || "尚未同步"}</p>
        </div>
      </dialog>
    </>
  );
}
