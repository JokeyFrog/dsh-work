import { randomUUID } from "node:crypto";

export interface BotInbound {
  transId?: string;
  id: string;
  session: string;
  sender: string;
  text: string;
  unsupported: boolean;
}
export function decodeInbound(value: unknown): BotInbound | undefined {
  try {
    const f = typeof value === "string" ? JSON.parse(value) : value;
    if (!f || f.cmd !== "SERVER_MSG_PUSH") return;
    const m = typeof f.msgJson === "string" ? JSON.parse(f.msgJson) : f.msgJson;
    if (!m || typeof f.session !== "string" || !f.session) return;
    const id = Number.isSafeInteger(m.seqId) ? String(m.seqId) : f.transId;
    if (typeof id !== "string" || !id) return;
    return {
      id,
      transId: typeof f.transId === "string" ? f.transId : undefined,
      session: f.session,
      sender: typeof m.sender === "string" ? m.sender : f.session,
      text:
        m.msgType === "text" && typeof m.asrText === "string"
          ? m.asrText.trim()
          : "",
      unsupported: m.msgType !== "text",
    };
  } catch {
    return;
  }
}
export function streamFrames(
  appId: string,
  session: string,
  text: string,
  transId: string = randomUUID(),
) {
  if (!session) throw new Error("HikBot 尚未取得会话地址");
  const base = {
    appId,
    cmd: "CLIENT_MSG_PUSH",
    msgType: "stream",
    transId,
    version: "1.0.0",
    session,
  };
  return [
    { ...base, finished: false, msgJson: "" },
    { ...base, finished: false, msgJson: text },
    { ...base, finished: true, msgJson: "" },
  ];
}
type SocketFactory = (url: string) => WebSocket;
export class BotGateway {
  private socket?: WebSocket;
  private stopped = false;
  private uid = "";
  private retry?: ReturnType<typeof setTimeout>;
  private heartbeat?: ReturnType<typeof setInterval>;
  private authTimer?: ReturnType<typeof setTimeout>;
  private delay = 3000;
  private tx = Promise.resolve();
  private rx = Promise.resolve();
  constructor(
    private appId: string,
    private secret: string,
    private environment: "production" | "test",
    private inbound: (message: BotInbound) => Promise<void>,
    private state: (
      state: "connecting" | "online" | "offline" | "failed",
      error?: string,
    ) => void,
    private factory: SocketFactory = (url) => new WebSocket(url),
  ) {}
  start() {
    this.stopped = false;
    this.connect();
  }
  stop() {
    this.stopped = true;
    clearTimeout(this.retry);
    clearTimeout(this.authTimer);
    clearInterval(this.heartbeat);
    this.uid = "";
    this.socket?.close();
    this.socket = undefined;
  }
  private connect() {
    if (this.stopped) return;
    this.state("connecting");
    let socket: WebSocket;
    try {
      socket = this.factory(
        `wss://${this.environment === "test" ? "moa1-test" : "moa"}.hikvision.com:92/bot/gateway`,
      );
    } catch {
      this.state("failed", "无法建立 HikBot 连接，请重新连接");
      return;
    }
    this.socket = socket;
    let authFailed = false;
    socket.addEventListener("open", () => {
      if (this.stopped || this.socket !== socket) return;
      socket.send(
        JSON.stringify({
          appId: this.appId,
          appSecret: this.secret,
          cmd: "CLIENT_AUTH",
          transId: randomUUID(),
          version: "1.0",
        }),
      );
      this.authTimer = setTimeout(() => socket.close(), 20000);
      this.authTimer.unref?.();
    });
    socket.addEventListener("message", (event) => {
      if (
        this.stopped ||
        this.socket !== socket ||
        typeof event.data !== "string" ||
        event.data.length > 2 * 1024 * 1024
      )
        return;
      let frame: any;
      try {
        frame = JSON.parse(event.data);
      } catch {
        return;
      }
      if (frame.cmd === "SERVER_AUTH_REPLY") {
        clearTimeout(this.authTimer);
        if (
          frame.result !== true ||
          typeof frame.uid !== "string" ||
          !frame.uid
        ) {
          authFailed = true;
          this.state("failed", "HikBot 凭据未通过认证，请重新关联通道");
          socket.close();
          return;
        }
        this.uid = frame.uid;
        this.delay = 3000;
        this.state("online");
        clearInterval(this.heartbeat);
        this.heartbeat = setInterval(() => {
          if (socket.readyState === 1)
            socket.send(
              JSON.stringify({
                appId: this.appId,
                cmd: "HEART_PING",
                transId: randomUUID(),
                version: "1.0",
              }),
            );
        }, 30000);
        this.heartbeat.unref?.();
        return;
      }
      if (!this.uid) return;
      if (frame.cmd === "HEART_PING") {
        socket.send(
          JSON.stringify({
            appId: this.appId,
            cmd: "HEART_PONG",
            transId: randomUUID(),
            version: "1.0",
          }),
        );
        return;
      }
      const message = decodeInbound(frame);
      // The gateway auth uid is the channel owner's address. Other principals cannot operate local projects.
      if (!message || message.session !== this.uid) return;
      this.rx = this.rx
        .catch(() => {})
        .then(async () => {
          if (!this.stopped && this.socket === socket)
            await this.inbound(message);
        })
        .catch(() =>
          this.state("online", "上一条消息处理失败，请在工作台核对"),
        );
    });
    socket.addEventListener("error", () => {});
    socket.addEventListener("close", () => {
      clearTimeout(this.authTimer);
      clearInterval(this.heartbeat);
      if (this.socket !== socket) return;
      this.uid = "";
      this.socket = undefined;
      if (this.stopped || authFailed) return;
      this.state("offline", "连接中断，正在重连");
      this.retry = setTimeout(() => this.connect(), this.delay);
      this.retry.unref?.();
      this.delay = Math.min(60000, this.delay * 2);
    });
  }
  send(text: string, transId?: string) {
    const action = this.tx
      .catch(() => {})
      .then(async () => {
        const socket = this.socket,
          uid = this.uid;
        if (this.stopped || !socket || socket.readyState !== 1 || !uid)
          throw new Error("HikBot 通道离线，消息未发送");
        const chunks = text.match(/[\s\S]{1,6000}/g) ?? [];
        for (const [index, chunk] of chunks.entries()) {
          const frames = streamFrames(
            this.appId,
            uid,
            chunk,
            index === 0 && transId ? transId : randomUUID(),
          );
          for (let i = 0; i < frames.length; i++) {
            if (
              this.stopped ||
              socket !== this.socket ||
              socket.readyState !== 1
            )
              throw new Error("HikBot 发送结果未确认，请核对客户端");
            socket.send(JSON.stringify(frames[i]));
            await new Promise((resolve) =>
              setTimeout(resolve, [500, 800, 2500][i]),
            );
          }
        }
      });
    this.tx = action;
    return action;
  }
}
