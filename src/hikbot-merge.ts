import { quotedEvidence } from "./hiklink.js";
import type { Workbench } from "./workbench.js";
import type { BotInbound } from "./gateway.js";
import type { ChannelNotice, WorkProject } from "./types.js";
import { awaitsMergeReview, currentApproval, matchesMergeTarget, verifiedMerge } from "./merge-state.js";
import { MergeRejected } from "./merge-command.js";

export function mergeConfirmation(message: BotInbound) {
  return !message.unsupported && /^(?:确认合入|同意合入)(?:\s+(https?:\/\/\S+))?$/u.exec(message.text.trim().replace(/[。！!]$/, "").trimEnd());
}

// Resolve the owner's reply against what this binding had been sent when it arrived.
export function confirmNotifiedMerge(w: Workbench, p: WorkProject, msg: BotInbound, receivedAt: number, url?: string) {
  const owner = w.s.account?.username, bot = p.bot;
  if (!owner || msg.sender !== owner || msg.session !== owner)
    return "仅通道绑定账号本人可以确认合入。";
  if (w.s.paused || !p.controller?.enabled || p.controller.autoProgress === "off")
    return "主控推进已暂停，请在工作台恢复后重新确认合入。";
  if (!bot?.generation || bot.mode !== "local") return "通道关联已变化，请核对当前审查提醒。";

  type Review = NonNullable<ChannelNotice["mergeReview"]>;
  const quote = msg.quoteMessage === undefined ? undefined : quotedEvidence(msg.quoteMessage, "").quote;
  if (quote && (quote.kind !== "text" || quote.senderId !== bot.appId))
    return "请引用本通道发出的合入提醒，或用“确认合入 MR链接”指定事项。";
  const reviews = new Map<string, { target: Review; at: number }>();
  for (const n of w.s.channelNotices ?? []) {
    const at = n.queuedAt ?? n.createdAt, target = n.mergeReview;
    if (!target || n.native || n.state !== "queued" || n.projectId !== p.id || n.appId !== bot.appId ||
        n.generation !== bot.generation || at > receivedAt || at < receivedAt - 7 * 86400000 ||
        (quote && quote.text?.trim() !== n.text.trim()) || (url && target.url !== url)) continue;
    const previous = reviews.get(target.todoId);
    if (quote && previous && (previous.target.commit !== target.commit || previous.target.url !== target.url ||
        previous.target.branch !== target.branch || previous.target.targetBranch !== target.targetBranch))
      return "多次审查提醒正文相同，请在原事项核对并确认当前版本。";
    if (!previous || previous.at <= at) reviews.set(target.todoId, { target, at });
  }
  const ordered = [...reviews.values()].sort((a, b) => b.at - a.at);
  // A newer, obsolete reminder still makes a bare reply ambiguous.
  const choices = ordered.map(({ target, at }) => ({
    target, at, todo: w.s.todos.find(t => t.id === target.todoId),
  })).filter(({ at, todo }) => at === ordered[0]?.at ||
    todo && !w.isTodoBlocked(todo) && todo.requestTracking?.state === "open" && !currentApproval(todo));
  if (!choices.length) return "在此通道找不到对应的近期合入提醒。请核对原事项的待审 MR。";
  if (choices.length > 1) {
    const urls = choices.filter(({ todo }) => todo && !w.isTodoBlocked(todo)).map(({ target }) => target.url);
    return "有多条合入提醒，请回复“确认合入 MR链接”指定一项。\n" + urls.join("\n");
  }

  const { target, todo } = choices[0]!;
  if (!todo || w.isTodoBlocked(todo)) return "该合入提醒已失效，请核对原事项。";
  if (!matchesMergeTarget(todo, target)) return "这条提醒中的 MR 版本已变化，请核对最新审查提醒后确认。";
  if (todo.requestTracking?.state === "merged") return "该 MR 已合入。\n" + target.url;
  if (!awaitsMergeReview(todo)) return "该版本当前不在待确认合入阶段，请在原事项查看进度。\n" + target.url;
  try {
    w.merges.recordApproval(todo.id, msg.id, target);
  } catch (error) {
    if (error instanceof MergeRejected) return error.message;
    throw error;
  }
  return { mergeTodoId: todo.id, answer: "已确认合入，已提交给 DSH 合入队列。\n" + target.url + "\n" +
    target.branch + " → " + target.targetBranch + " · " + target.commit.slice(0, 12) };
}

// A historical confirmation may have been fulfilled through the original card.
// Reconcile only an exact, unique notice/version with a subsequent verified approval.
export function fulfilledMergeInput(w: Workbench, p: WorkProject, input: import('./types.js').Message) {
  const confirmation = mergeConfirmation({ ...input, session: input.senderId, sender: input.senderId, unsupported: false });
  if (!confirmation || input.chatId !== `bot:${p.id}` || input.senderId !== w.s.account?.username) return false;
  const candidates = new Map<string, NonNullable<ChannelNotice['mergeReview']>>();
  for (const n of w.s.channelNotices ?? []) {
    const target = n.mergeReview, at = n.queuedAt ?? n.createdAt;
    if (!target || n.native || n.state !== 'queued' || n.projectId !== p.id ||
        n.appId !== p.bot?.appId || n.generation !== input.hikbotGeneration ||
        at > input.time || input.time - at > 7 * 86400000) continue;
    const todo = w.s.todos.find(t => t.id === target.todoId);
    const approval = todo && currentApproval(todo);
    if (todo && verifiedMerge(todo) && (todo.mergeVerification?.finishedAt ?? Infinity) < input.time) continue;
    if (approval && approval.approvedAt < input.time) continue;
    if (confirmation[1] && confirmation[1] !== target.url) continue;
    candidates.set(target.todoId, target);
  }
  if (candidates.size !== 1) return false;
  const target = [...candidates.values()][0]!;
  const todo = w.s.todos.find(t => t.id === target.todoId);
  const approval = todo && currentApproval(todo);
  return !!todo && !w.isTodoBlocked(todo) && matchesMergeTarget(todo, target) &&
    approval?.owner === input.senderId && approval.approvedAt >= input.time && verifiedMerge(todo);
}
