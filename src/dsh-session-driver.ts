// DSH 0.2.2 has one process-wide AgentFactory. Keep its per-instance driver seam here.
type ActivePhase = {
  abort: AbortController;
  wakeRequested: boolean;
};
type Phase = { kind: "idle" } | ({ kind: "maintenance" } & ActivePhase)
  | ({ kind: "running"; turn: number; step: number } & ActivePhase);

export function dshSessionBusy(agent: any) {
  return agent?.status === "running" || agent?.phase?.kind === "maintenance";
}

interface ExternalExecutor {
  selected(): boolean;
  changing(): boolean;
  admit(message: any): boolean;
  ready(): boolean;
  run(turn: number, signal: AbortSignal): Promise<boolean>;
}

/** DSH keeps its own driver reservation, idle promise, status, maintenance and cancellation. */
export function bindSessionExecutor(agent: any, executor: ExternalExecutor) {
  const originalSend = agent.send, originalTurn = agent.turn;
  const sendDescriptor = Object.getOwnPropertyDescriptor(agent, "send");
  const turnDescriptor = Object.getOwnPropertyDescriptor(agent, "turn");
  let disposed = false, ownsTurn = false, returning = false;
  const watched = new WeakSet<AbortSignal>();

  // A stop retains the user's queue. Only a wake received after that stop may replay it.
  function watchStop(phase: ActivePhase) {
    const signal = phase.abort.signal;
    if (watched.has(signal) || signal.aborted) return;
    watched.add(signal);
    signal.addEventListener("abort", () => { phase.wakeRequested = false; }, { once: true });
  }

  function send(message: any, target: string, wakeup: boolean) {
    if (executor.changing()) throw Error("CLI 正在保存，请稍后重试");
    if (!executor.selected()) return originalSend.call(agent, message, target, wakeup);
    if (disposed) throw Error("当前 CLI 对话已关闭");
    if (!executor.admit(message)) return;
    const phase: Phase = agent.phase;
    if (typeof originalTurn !== "function" || !phase ||
        !["idle", "running", "maintenance"].includes(phase.kind) ||
        (phase.kind !== "idle" && !(phase.abort instanceof AbortController))) {
      throw Error("当前 DSH 对话驱动无法委派 CLI 回合，请核对宿主版本");
    }
    if (phase.kind !== "idle") watchStop(phase);
    if (wakeup && returning && phase.kind === "running") phase.wakeRequested = true;
    return originalSend.call(agent, message, target, wakeup);
  }

  const ready = () => executor.ready();

  async function turn() {
    if (!executor.selected()) return originalTurn.call(agent);
    const phase: Phase = agent.phase;
    if (phase.kind !== "running" || !Number.isSafeInteger(phase.turn) || !(phase.abort instanceof AbortController))
      throw Error("DSH 尚未为 CLI 预留回合");
    ownsTurn = true;
    returning = false;
    watchStop(phase);
    try {
      // Allow a synchronous Stop before consuming the newly enqueued input.
      await Promise.resolve();
      if (disposed || phase.abort.signal.aborted || !ready()) return false;
      const turn = ++phase.turn;
      const completed = await executor.run(turn, phase.abort.signal);
      if (disposed || phase.abort.signal.aborted || !completed || !ready()) return false;
      phase.abort = new AbortController();
      phase.step = 0;
      phase.wakeRequested = false;
      return true;
    } finally {
      ownsTurn = false;
      returning = true;
    }
  }

  Object.defineProperties(agent, {
    send: { value: send, configurable: true, writable: true },
    turn: { value: turn, configurable: true, writable: true },
  });
  const dispose = async () => {
    disposed = true;
    const phase: Phase = agent.phase;
    if (phase?.kind === "maintenance" && executor.selected()) phase.wakeRequested = false;
    if (ownsTurn) {
      agent.cancel({ kind: "disposed" }, { keepInbox: true });
      await agent.whenIdle();
    }
    for (const [key, bound, descriptor] of [["send", send, sendDescriptor], ["turn", turn, turnDescriptor]] as const) {
      if (agent[key] !== bound) continue;
      if (descriptor) Object.defineProperty(agent, key, descriptor);
      else delete agent[key];
    }
  };
  return dispose;
}
