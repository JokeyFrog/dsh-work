import type { State, Model } from "../src/types.js";
import type { WorkProgress } from "../src/work-progress.js";
export type Snapshot = State & {
  handoff?: import("../src/controller-handoff.js").ControllerHandoff["status"];
  controllerWorkerCount?: number;
  controllerHistoryCount?: number;
  backgroundActivity?: import("../src/controller.js").Controller["backgroundActivity"];
  controllerActivities: import("../src/controller.js").ControllerActivity[];
  replyActivity?: import("../src/unanswered-replies.js").UnansweredReplies["activity"];
  workProgress: WorkProgress;
  hostAvailable: boolean;
  cloudConnected: boolean;
  botAuthenticated: boolean;
  mode: "live" | "fixture";
  arch: string;
  downloads: {
    key: string;
    name?: string;
    state: string;
    error?: string;
    size: number;
    downloadedAt?: number;
  }[];
};
export type Catalog = {
  projects: { id: string; name: string; path: string }[];
  models: Model[];
};
export type RunAction = (fn: () => Promise<void>) => void;
export class WorkbenchConnectionError extends Error {}

async function request<T>(route: string, init: RequestInit, decode: (response: Response) => Promise<T>) {
  const readOnly = init.method === "GET" || ["history","controller/segments","controller/transcript","controller/memory-browse"].includes(route);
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
export function binary(route: string, body?: File, signal?: AbortSignal) {
  return request(route, {
    method: body ? "POST" : "GET",
    headers: { "X-Hikwork-Client": "1" },
    body,
    signal,
  }, async response => response);
}
