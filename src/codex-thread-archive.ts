import { createInterface } from "node:readline";
import type { ChildProcessWithoutNullStreams } from "node:child_process";

type Request = (method: string, params: Record<string, unknown>) => Promise<any>;

/** Use the native store's own archive operation and verify repeated requests against its listing. */
export async function setThreadArchived(request: Request, threadId: string, archived: boolean) {
  const { thread } = await request("thread/read", { threadId, includeTurns: false });
  if (thread?.id !== threadId || thread.modelProvider !== "amr_dsh")
    throw Error("Codex 线程与 DSH 执行记录不匹配");
  try {
    await request(archived ? "thread/archive" : "thread/unarchive", { threadId });
  } catch (error) {
    // A previous attempt can have committed before its response reached DSH.
    let cursor: string | null = null;
    do {
      const page = await request("thread/list", { archived, cwd: thread.cwd, modelProviders: ["amr_dsh"], limit: 100, cursor });
      if (page.data.some((row: { id: string }) => row.id === threadId)) return;
      cursor = page.nextCursor;
    } while (cursor);
    throw error;
  }
}

/** Sequential metadata requests for an unloaded thread. No model or turn is started. */
export async function archiveStoredThread(child: ChildProcessWithoutNullStreams, threadId: string, archived: boolean, initialize: Record<string, unknown>, signal: AbortSignal) {
  const lines = createInterface({ input: child.stdout });
  const replies = lines[Symbol.asyncIterator]();
  const close = () => lines.close();
  child.once("error", close);
  child.stdin.on("error", close);
  child.stderr.resume();
  signal.addEventListener("abort", close, { once: true });
  let serial = 0;
  const request: Request = async (method, params) => {
    signal.throwIfAborted();
    const id = ++serial;
    child.stdin.write(JSON.stringify({ id, method, params }) + "\n");
    for (;;) {
      const line = await replies.next();
      signal.throwIfAborted();
      if (line.done) throw Error("Codex CLI 归档连接已关闭");
      const message = JSON.parse(line.value);
      if (message.id !== id || message.method) continue;
      if (message.error) throw Error(`Codex CLI ${method} 失败（${message.error.code}）`);
      return message.result;
    }
  };
  try {
    await request("initialize", initialize);
    child.stdin.write('{"method":"initialized","params":{}}\n');
    await setThreadArchived(request, threadId, archived);
  } finally {
    signal.removeEventListener("abort", close);
    lines.close();
  }
}
