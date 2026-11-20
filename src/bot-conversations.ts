import { randomUUID } from "node:crypto";
import { digest } from "./digest.js";
import { redactLogin } from "./controller-credentials.js";
import type { BotInbound } from "./gateway.js";
import type { Workbench } from "./workbench.js";
import type { WorkProject } from "./types.js";

const command = /^\/(bind|switch)(?:\s+([\s\S]*))?$/;
export const isConversationCommand = (text: string) => command.test(text.trim());
const key = (id: string) => id.replace(/^session-/, "");
const shortKey = (id: string, rows: { id: string }[]) => {
  const value = key(id);
  let length = Math.min(8, value.length);
  while (length < value.length && rows.some(row => row.id !== id && key(row.id).startsWith(value.slice(0, length)))) length++;
  return value.slice(0, length);
};
type BotReceipt = WorkProject["botMessages"][number];

export class BotConversations {
  constructor(private w: Workbench) {}
  async command(p: WorkProject, text: string): Promise<string | undefined> {
    const match = command.exec(text);
    if (!match) return;
    if (p.controller) return "主控通道使用主控自己的对话；请在普通项目的通道中使用 /bind 和 /switch。";
    if (p.target.kind !== "local" || p.bot?.mode !== "local" || !p.bot.generation)
      return "请先在当前本地项目关联通道；云端通道继续在平台管理对话。";
    if (!this.w.host.projectConversations || !this.w.host.promptProjectConversation) return "当前 DSH 不支持项目对话关联，请更新插件。";
    const owner = this.w.s.account!.username, binding = p.bot, target = p.target;
    const current = () => this.w.s.account?.username === owner && this.w.s.projects.includes(p) && p.bot === binding && p.target === target && !this.w.s.paused;
    const action = match[1]!, selector = match[2]?.trim();
    if (action === "bind" && selector === "off") return this.w.serial(async () => {
      if (!current()) throw Error("通道关联已变化，请重新操作。");
      delete binding.conversation;
      await this.w.store.save();
      return "已解除对话关联，后续普通消息由项目助理处理。";
    });
    const rows = await this.w.host.projectConversations(target, (this.w.accountSignal ?? this.w.controllerSignal));
    if (!current()) throw Error("通道关联已变化，请重新操作。");
    if (!selector) {
      const selected = binding.conversation;
      const nextCommand = selected ? action : "bind";
      return [p.name, selected ? `当前关联：${selected.title}（${key(selected.sessionId).slice(0, 8)}）` : "当前未关联具体对话。",
        ...rows.slice(0, 30).map(row => `${shortKey(row.id, rows)} ${row.title.replace(/\s+/g, " ").slice(0, 100)}${row.id === selected?.sessionId ? " · 当前" : ""}${row.running ? " · 运行中" : ""}`),
        rows.length ? `发送 /${nextCommand} 对话编号（至少 8 位或完整 ID）${nextCommand === "bind" ? "关联" : "切换"}；/bind off 解除关联。` : "当前项目没有可关联的对话，请先在 DSH 项目下新建对话。",
        ...(rows.length > 30 ? ["仅显示最近 30 条；其他对话可使用完整 ID。"] : [])].join("\n");
    }
    if (action === "switch" && !binding.conversation) return "当前未关联对话，请先发送 /bind 查看列表并关联。";
    const exact = rows.find(row => row.id === selector);
    const matches = exact ? [exact] : selector.length >= 8 ? rows.filter(row => key(row.id).startsWith(selector)) : [];
    if (matches.length !== 1) return "对话编号无效、重复或不属于当前项目，请使用 /bind 或 /switch 获取列表，并使用更长编号。";
    const selected = matches[0]!;
    return this.w.serial(async () => {
      if (!current()) throw Error("通道关联已变化，请重新操作。");
      if (binding.conversation?.sessionId !== selected.id)
        binding.conversation = { sessionId: selected.id, title: selected.title, selectionId: randomUUID() };
      else binding.conversation.title = selected.title;
      await this.w.store.save();
      return `已${action === "bind" ? "关联" : "切换到"}对话：${selected.title}（${key(selected.id).slice(0, 8)}）。后续普通消息将在该对话继续；待办命令仍可使用。`;
    });
  }
  async forward(p: WorkProject, message: BotInbound, receivedAt: number) {
    const owner = this.w.s.account!.username, binding = p.bot!, selected = binding.conversation!, target = p.target;
    if (target.kind !== "local" || !this.w.host.projectConversations || !this.w.host.promptProjectConversation)
      return "当前 DSH 不支持继续项目对话，请使用 /bind off 解除关联后重试。";
    const current = () => this.w.s.account?.username === owner && this.w.s.projects.includes(p) && p.bot === binding && p.target === target &&
      binding.conversation?.selectionId === selected.selectionId && !this.w.s.paused;
    const existing = p.botMessages.find(m => m.id === message.id);
    if (existing?.conversation && (existing.conversation.selectionId !== selected.selectionId || existing.conversation.textHash !== digest(message.text.trim())))
      return "这条消息的原关联对话已变化，请确认当前对话后重新发送。";
    const rows = await this.w.host.projectConversations(target, (this.w.accountSignal ?? this.w.controllerSignal));
    if (!current()) throw Error("通道或关联对话已变化，已停止投递。");
    if (!rows.some(row => row.id === selected.sessionId)) return "关联对话已归档、移除或不属于当前项目，请使用 /switch 重新选择。";
    const receipt = await this.w.serial(async () => {
      if (!current()) throw Error("通道或关联对话已变化，已停止投递。");
      const receipt: BotReceipt = existing ?? { id: message.id, state: "received", receivedAt };
      if (!existing) p.botMessages.push(receipt);
      receipt.conversation ??= { sessionId: selected.sessionId, selectionId: selected.selectionId, textHash: digest(message.text.trim()),
        requestId: "amr-project-bot:" + digest([owner, p.id, binding.appId, binding.generation, message.id, selected.sessionId]) };
      await this.w.store.save();
      return receipt;
    });
    let answer: string;
    try {
      answer = await this.w.host.promptProjectConversation(target, receipt.conversation!.sessionId, redactLogin(message.text.trim()), receipt.conversation!.requestId, (this.w.accountSignal ?? this.w.controllerSignal));
    } catch (error) {
      if (!current()) throw Error("通道或关联对话已变化，已停止回复。");
      answer = error instanceof Error ? error.message : "未取得确定的对话回执，请在 DSH 原对话核对后再发送。";
    }
    if (!current()) throw Error("通道或关联对话已变化，已停止回复。");
    return answer;
  }
}
