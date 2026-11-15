import { randomUUID } from "node:crypto";
import { contextState } from "./controller-context.js";
import { redactLogin } from "./controller-credentials.js";
import type { Message, State, WorkProject } from "./types.js";
import type { Workbench } from "./workbench.js";

export interface ControllerChannel {
  projectId: string;
  appId: string;
  generation?: string;
  receivedAt?: number;
  evidence?: Pick<Message, "quote" | "attachment">;
  receiptId?: string;
  replyViaOutbox?: boolean;
}

/** Admission owns durability; model queues only hold a reservation for a source ID. */
export class ControllerInbox {
  private active = new Map<string, { state: State; project: WorkProject; text: string; channelKey: string; result: Promise<string | undefined> }>();
  constructor(private w: Workbench) {}

  has(id: string) { return this.active.get(id)?.state === this.w.s; }

  isDirect(source: Message) {
    return source.chatId === `bot:${this.w.controller.project?.id}` && source.senderId === this.w.s.account?.username && !source.own &&
      !!(source.controllerInput || source.hikbotGeneration || /^(native:|hikbot-input:)/.test(source.id));
  }

  channel(source: Message, recovering = true): ControllerChannel | undefined {
    const saved = source.controllerInput?.channel;
    // Earlier durable inputs only recorded their generation. Recover them only
    // through the binding that still owns that generation.
    const p = this.w.controller.project;
    const channel = saved ?? (source.hikbotGeneration && p ? {
      projectId: p.id, appId: p.bot?.appId ?? "", generation: source.hikbotGeneration,
    } : undefined);
    return channel ? { ...channel, receivedAt: source.time, receiptId: source.controllerInput?.receiptId, replyViaOutbox: recovering,
      evidence: { quote: source.quote, attachment: source.attachment } } : undefined;
  }

  submit(text: string, channel: ControllerChannel | undefined, sourceId: string | undefined,
    work: (source: Message) => Promise<string | undefined>): Promise<string | undefined> {
    const w = this.w, state = w.s, p = w.controller.project, account = state.account, signal = w.controllerSignal;
    if (channel) channel = { ...channel, generation: channel.generation ?? p?.bot?.generation };
    const id = sourceId ?? randomUUID(), body = redactLogin(text);
    const channelKey = JSON.stringify(channel ? [channel.projectId, channel.appId, channel.generation] : null);
    const prior = this.active.get(id);
    if (prior?.state === state && prior.project === p) {
      if (prior.text !== body) return Promise.reject(new Error("主控输入编号对应的正文不一致"));
      return prior.channelKey === channelKey ? prior.result : Promise.reject(new Error("主控输入编号对应的通道不一致"));
    }
    if (!p || !account) return Promise.reject(new Error("请先登录并配置主控 Agent"));
    const current = () => {
      signal.throwIfAborted();
      if (w.s !== state || state.account !== account || w.controller.project !== p) throw new Error("账号或主控已变化，请重新发送");
      if (state.paused) throw new Error("工作台已暂停");
      if (channel && (channel.projectId !== p.id || p.bot?.appId !== channel.appId ||
          channel.generation && p.bot.generation !== channel.generation)) throw new Error("主控通道已变化，请重新发送");
    };
    const result = Promise.resolve().then(async () => {
      let source: Message | undefined;
      await w.serial(async () => {
        current();
        source = state.messages.find(m => m.id === id);
        if (source && (source.text !== body || source.chatId !== `bot:${p.id}` || source.senderId !== account.username))
          throw new Error("主控输入编号对应的来源不一致");
        const saved = source?.controllerInput?.channel;
        if (saved && (!channel || saved.projectId !== channel.projectId || saved.appId !== channel.appId || saved.generation !== channel.generation))
          throw new Error("主控输入编号对应的通道不一致");
        if (state.triaged.includes(id) || contextState(p).completedInputs?.includes(id)) { source = undefined; return; }
        if (!source) {
          source = { id, chatId: `bot:${p.id}`, seq: Date.now(), senderId: account.username,
            senderName: account.username, text: body, time: channel?.receivedAt ?? Date.now(), own: false,
            hikbotGeneration: channel?.generation, ...structuredClone(channel?.evidence) };
          if (source.quote?.text) source.quote.text = redactLogin(source.quote.text);
          state.messages.push(source);
        }
        source.controllerInput ??= {};
        if (channel) source.controllerInput.channel ??= {
          projectId: channel.projectId, appId: channel.appId, generation: channel.generation,
        };
        if (channel?.receiptId) {
          source.controllerInput.receiptId = channel.receiptId;
          const receipt = p.botMessages.find(r => r.id === channel.receiptId);
          if (receipt) receipt.inputId = id;
          else p.botMessages.push({ id: channel.receiptId, inputId: id, state: "received", receivedAt: source.time });
        }
        // No model call, native session submission or waiting on a model lane before this save.
        await w.store.save();
      });
      current();
      return source ? work(source) : undefined;
    }).finally(() => { if (this.active.get(id)?.result === result) this.active.delete(id); });
    this.active.set(id, { state, project: p, text: body, channelKey, result });
    return result;
  }
}
