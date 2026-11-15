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
}

/** Admission owns durability; model queues only hold a reservation for a source ID. */
export class ControllerInbox {
  private active = new Map<string, { state: State; project: WorkProject; text: string; result: Promise<string | undefined> }>();
  constructor(private w: Workbench) {}

  has(id: string) { return this.active.get(id)?.state === this.w.s; }

  submit(text: string, channel: ControllerChannel | undefined, sourceId: string | undefined,
    work: (source: Message) => Promise<string | undefined>): Promise<string | undefined> {
    const w = this.w, state = w.s, p = w.controller.project, account = state.account, signal = w.controllerSignal;
    const id = sourceId ?? randomUUID(), body = redactLogin(text);
    const prior = this.active.get(id);
    if (prior?.state === state && prior.project === p) return prior.text === body ? prior.result : Promise.reject(new Error("主控输入编号对应的正文不一致"));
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
        if (state.triaged.includes(id) || contextState(p).completedInputs?.includes(id)) return;
        source = state.messages.find(m => m.id === id);
        if (source && (source.text !== body || source.chatId !== `bot:${p.id}` || source.senderId !== account.username))
          throw new Error("主控输入编号对应的来源不一致");
        if (!source) {
          source = { id, chatId: `bot:${p.id}`, seq: Date.now(), senderId: account.username,
            senderName: account.username, text: body, time: channel?.receivedAt ?? Date.now(), own: false,
            hikbotGeneration: channel?.generation, ...structuredClone(channel?.evidence) };
          if (source.quote?.text) source.quote.text = redactLogin(source.quote.text);
          state.messages.push(source);
        }
        // No model call, native session submission or waiting on a model lane before this save.
        await w.store.save();
      });
      current();
      return source ? work(source) : undefined;
    }).finally(() => { if (this.active.get(id)?.result === result) this.active.delete(id); });
    this.active.set(id, { state, project: p, text: body, result });
    return result;
  }
}
