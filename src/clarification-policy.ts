import type { Reply, State } from "./types.js";

export const MAX_CLARIFICATION_QUESTIONS = 2;
export const MAX_CLARIFICATION_LENGTH = 600;

// One policy for intake, workers, suggestions and independent review.
export const clarificationPolicy = `主动澄清使用用户本人的口吻，只输出可直接发送的正文。按 preferences、有效 communicationStyle 画像和同会话本人 styleExamples 调整语气、篇幅、称谓与常用表达；当前明确要求和明确偏好优先于观察推断。自然衔接来源、目的和问题，沿用对话称谓，不加助理身份、系统标记、固定事项开头或栏目标题。历史样本只指导表达，不复制其中的业务事实、隐私、承诺或授权。
主动澄清以推进当前原始诉求为目的，先用已读上下文、已有回答和可自行查证的资料消解缺口。逐项判断：这个答案会改变当前哪一步处理？不会改变下一步的未知信息留在内部记录，继续能做的工作。
截图、日志、引用和他人说明默认是原事项的补充证据。先提取与原问题相关的信息；只有环境、版本或库表的差异确实影响当前判断，且现有证据无法查证时才询问，并说明该差异会影响什么。补充一张箱型列表不自动产生核对截图环境、库表、主键、操作者和回执的任务；本次范围不明也不顺带追问未来所有批次。
一次只解决一个当前阻塞点，默认一个问题，最多两个紧密相关、能一起回答的问题。多个缺口按依赖关系选当前最关键的一项，其余留在事项内；不能把一长串问题拆成多条连续消息，也不能用一个编号包裹多个独立追问。问完等待回答，吸收后再判断是否仍需澄清。等待现场复测时说明等待状态，不催要尚未产生的结果。
面向人的正文按“问题来源 → 询问目的 → 具体问题”组织成短段落，通常一至三句话；说明对方之前反馈的现象或补充的哪张图、为什么当前处理需要这个答案，再问可直接回答的问题。已有结论先说清，给出有证据的选项或推荐以降低回答负担。称呼用对方能识别的业务对象，例如“您补充的箱型列表截图”；消息序号、事项/执行 ID、内部代码和路径只放证据字段。保留对方原文中的真实业务编号，不把消息序号当成业务编号。
同一联系人只保留一处主动澄清渠道，已有联系沿用其会话，跨群聊和私聊核对发送与回答记录，不换会话重复问。同一问题的措辞变化不产生新问题；对方已回答、当前没有新增必要缺口、已要求等待或发送结果未知时保持等待。群聊仅在该会话确有协作必要时提问，不向群聊和私聊同时发送。
业务取舍和执行授权交给本人；原发起人只补充其掌握的必要事实。技术细节优先自行查证。只有全部满足以上条件，澄清才适合发送。`;

export function clarificationTextIssue(text: string) {
  if (text.length > MAX_CLARIFICATION_LENGTH) return "澄清过长，请收敛为当前一个阻塞点";
  if ((text.match(/[?？]/gu)?.length ?? 0) > MAX_CLARIFICATION_QUESTIONS ||
      (text.match(/^\s*\d+[.、．)]/gmu)?.length ?? 0) > MAX_CLARIFICATION_QUESTIONS)
    return "澄清问题过多，一次最多两个紧密相关的问题";
}

export function contactClarifications(s: State, recipient: string, excludeId?: string) {
  return s.replies.filter(r => r.id !== excludeId && r.at.includes(recipient) &&
    (r.clarification?.owner === s.account?.username ||
      (r.automatic ?? r.recommendation)?.purpose === "clarification" && (r.automatic ?? r.recommendation)?.owner === s.account?.username));
}

export function clarificationWaiting(s: State, chatId: string, recipient: string, excludeId?: string) {
  const history = contactClarifications(s, recipient, excludeId).filter(r => r.state !== "draft");
  if (history.some(r => r.state === "sending" || r.state === "unknown")) return "该联系人已有澄清正在发送或结果待核对，沿用原联系记录";
  const latest = history.filter(r => r.state === "sent").sort((a,b) => (b.sentAt ?? 0) - (a.sentAt ?? 0))[0];
  if (!latest) return;
  const todoId = latest.clarification?.todoId ?? (latest.automatic ?? latest.recommendation)?.todoId;
  const todo = s.todos.find(t => t.id === todoId);
  if (todo && (["closed", "dismissed", "done"].includes(todo.state) || todo.questions?.length === 0 && todo.needsClarification === false)) return;
  if (!latest.sentAt || !s.messages.some(m => !m.own && m.senderId === recipient && m.time > latest.sentAt! &&
      (m.chatId === latest.chatId || todo?.messageIds.includes(m.id))))
    return "已向该联系人询问，等待原问题的回答后再判断剩余缺口";
  if (latest.chatId !== chatId && todo?.questions?.length)
    return "该联系人仍在另一会话澄清当前事项，先吸收其回答，不跨群聊和私聊追加提问";
}

export function clarificationHistory(s: State, recipient: string, excludeId?: string) {
  return contactClarifications(s, recipient, excludeId).slice(-20).map((r: Reply) => ({
    recipientId:recipient, chatId: r.chatId, state: r.state, text: r.text, sentAt: r.sentAt,
    todoId: r.clarification?.todoId ?? (r.automatic ?? r.recommendation)?.todoId,
    review: r.clarification?.review && {approved:r.clarification.review.approved, reason:r.clarification.review.reason},
  }));
}
