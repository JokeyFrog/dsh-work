import type { State, Model } from "../src/types.js";
import type { WorkProgress } from "../src/work-progress.js";
export type Snapshot = State & {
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
export async function api<T = any>(route: string, data?: unknown): Promise<T> {
  const r = await fetch("./api/" + route, {
    method: data === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json", "X-Hikwork-Client": "1" },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  const value = await r.json();
  if (!r.ok) throw new Error(value.error ?? "请求失败");
  return value;
}
export async function binary(route: string, body?: File) {
  const r = await fetch("./api/" + route, {
    method: body ? "POST" : "GET",
    headers: { "X-Hikwork-Client": "1" },
    body,
  });
  if (!r.ok) {
    const v = await r.json();
    throw new Error(v.error ?? "文件操作失败");
  }
  return r;
}
