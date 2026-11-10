import type { State, Model } from "../src/types.js";
import type { WorkProgress } from "../src/work-progress.js";
export type Snapshot = State & {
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
  const readOnly = init.method === "GET" || route === "history";
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch("./api/" + route, init);
      if (!response.ok) {
        const value = await response.json();
        throw new Error(value.error ?? "工作台请求失败");
      }
      return await decode(response);
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
      if (!readOnly || attempt > 0) throw new WorkbenchConnectionError(readOnly
        ? "与本地工作台的连接中断，请检查 DSH 是否正在运行。"
        : "与本地工作台的连接中断，操作结果尚未确认。请刷新核对后再试。");
      await new Promise(resolve => setTimeout(resolve, 350));
    }
  }
}

export function api<T = any>(route: string, data?: unknown): Promise<T> {
  return request(route, {
    method: data === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json", "X-Hikwork-Client": "1" },
    body: data === undefined ? undefined : JSON.stringify(data),
  }, response => response.json());
}
export function binary(route: string, body?: File) {
  return request(route, {
    method: body ? "POST" : "GET",
    headers: { "X-Hikwork-Client": "1" },
    body,
  }, async response => response);
}
