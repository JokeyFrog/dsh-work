import type { Chat, Message, State, Model } from "../src/types.js";
export type Snapshot = Pick<State, "version" | "projects" | "todos" | "seenTodoIds" | "runs" | "events" | "paused" | "cloudUrl"> & {
  account?: { username: string };
  chats: Pick<Chat, "id" | "name">[];
  messages: Pick<Message, "id" | "chatId" | "seq" | "senderName" | "time" | "text">[];
  handoff?: import("../src/controller-handoff.js").ControllerHandoff["status"];
  workerModelIssues?: import("../src/worker-models.js").ModelIssue[];
  controllerWorkerCount?: number;
  controllerHistoryCount?: number;
  hostAvailable: boolean;
  mode: "live" | "fixture";
};
export type Catalog = {
  projects: { id: string; name: string; path: string }[];
  models: Model[];
};
export type RunAction = (fn: () => Promise<void>) => void;
export class WorkbenchConnectionError extends Error {}

async function request<T>(route: string, init: RequestInit, decode: (response: Response) => Promise<T>) {
  const readOnly = init.method === "GET" || ["controller/segments", "controller/transcript", "controller/memory-browse"].includes(route);
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch("./api/" + route, {...init,signal:init.signal ?? (readOnly ? AbortSignal.timeout(15000) : undefined)});
      if (!response.ok && response.status !== 304) {
        const value = await response.json();
        throw new Error(value.error ?? "工作台请求失败");
      }
      return await decode(response);
    } catch (error) {
      if (error instanceof DOMException && ["TimeoutError","AbortError"].includes(error.name))
        throw new WorkbenchConnectionError("本地工作台响应较慢，请重试；当前页面会保留。");
      if (!(error instanceof TypeError)) throw error;
      if (!readOnly || attempt > 0) throw new WorkbenchConnectionError(readOnly
        ? "与本地工作台的连接中断，请检查 DSH 是否正在运行。"
        : "与本地工作台的连接中断，操作结果尚未确认。请刷新核对后再试。");
      await new Promise(resolve => setTimeout(resolve, 350));
    }
  }
}

export type SnapshotCache = {view:string;etag:string;value:Snapshot};
export function loadSnapshot(view:string, previous?:SnapshotCache) {
  const cached=previous?.view===view ? previous : undefined;
  return request<SnapshotCache>("state",{
    method:"GET",cache:"no-store",headers:{"X-Hikwork-Client":"1","X-Hikwork-View":view,"X-Hikwork-Delta":"1",...(cached?.etag ? {"If-None-Match":cached.etag} : {})},
  },async response=>{
    if(response.status===304 && cached)return cached;
    let value=await response.json();
    if(response.headers.get("X-Hikwork-Patch")==="1" && cached){
      const next={...cached.value,...value.changed};
      for(const key of value.removed)delete next[key];
      value=next;
    }
    return {view,etag:response.headers.get("ETag") ?? "",value};
  });
}

export function api<T = any>(route: string, data?: unknown): Promise<T> {
  return request(route, {
    method: data === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json", "X-Hikwork-Client": "1" },
    body: data === undefined ? undefined : JSON.stringify(data),
  }, response => response.json());
}
