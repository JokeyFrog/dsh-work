import { randomUUID } from "node:crypto";
import { readFile, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { cloudBase } from "./validation.js";
import type { Run, Target } from "./types.js";
import { IntegrationError } from "./integration-error.js";
export interface CloudCatalog {
  projects: { id: string; name: string }[];
  agents: {
    id: string;
    name: string;
    modelId?: string;
    description?: string;
  }[];
}
export class Cloud {
  private token = "";
  private auth: "bearer" | "cookie" = "bearer";
  base = "";
  username?: string;
  connectorId = "";
  readonly instanceId = randomUUID();
  get pluginCredential() { return this.auth === "bearer" && this.token.startsWith("hkplug_"); }
  identityProof() {
    if (!this.base || !this.token || !this.username) throw Error('请先连接智能测试工作台，记忆中心使用已验证的平台账号');
    if (new URL(this.base).origin !== 'http://10.43.104.178:32083') throw Error('当前工作台未登记为记忆中心的身份来源');
    return { token: this.token, auth: this.auth, username: this.username };
  }
  constructor(private root: string) {}
  async load(verifyAccount = false) {
    const connectorFile = join(this.root, "connector-id");
    try { this.connectorId = (await readFile(connectorFile, "utf8")).trim(); }
    catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      this.connectorId = randomUUID();
      try { await writeFile(connectorFile, this.connectorId, { mode: 0o600, flag: "wx" }); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        this.connectorId = (await readFile(connectorFile, "utf8")).trim();
      }
    }
    try {
      const c = JSON.parse(
        await readFile(join(this.root, "cloud-credential.json"), "utf8"),
      );
      this.base = cloudBase(c.base);
      this.token = c.token;
      this.auth = c.auth === "cookie" ? "cookie" : "bearer";
      if (verifyAccount) await this.verifyAccount(undefined, AbortSignal.timeout(2500));
    } catch (e) {
      if (!verifyAccount && (e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      this.base = "";
      this.token = "";
      this.username = undefined;
    }
  }
  async disconnect() {
    this.base = "";
    this.token = "";
    this.username = undefined;
    await rm(join(this.root, "cloud-credential.json"), { force: true });
  }
  async connect(
    base: string,
    token: string,
    auth: "bearer" | "cookie" = "bearer",
    expectedOwner?: string,
  ) {
    const candidate = new Cloud(this.root);
    candidate.base = cloudBase(base);
    candidate.token = token;
    candidate.auth = auth;
    await candidate.verifyAccount(expectedOwner);
    const catalog = await candidate.catalog();
    await writeFile(join(this.root, "cloud-credential.json"),
      JSON.stringify({ base: candidate.base, token, auth }), { mode: 0o600 });
    this.base = candidate.base;
    this.token = token;
    this.auth = auth;
    this.username = candidate.username;
    return catalog;
  }
  private async verifyAccount(expectedOwner?: string, signal?: AbortSignal) {
    const username = (await this.request("/auth/me", undefined, undefined, undefined, signal))?.username;
    if (typeof username !== "string" || !username.trim()) throw new IntegrationError("平台未返回有效的账号", "auth");
    if (expectedOwner && username !== expectedOwner) throw new IntegrationError("平台账号与本工作台已绑定的平台身份不一致", "auth");
    this.username = username;
  }
  async request(
    path: string,
    body?: unknown,
    key?: string,
    method?: string,
    signal?: AbortSignal,
  ): Promise<any> {
    if (!this.base || !this.token)
      throw new IntegrationError("请在设置中连接云端账号", "auth");
    const r = await fetch(this.base + "/api/v2" + path, {
      method: method ?? (body === undefined ? "GET" : "POST"),
      headers: {
        ...(this.auth === "cookie"
          ? { Cookie: `amr_sso_session=${this.token}`, Origin: this.base }
          : { Authorization: `Bearer ${this.token}` }),
        "Content-Type": "application/json",
        ...(key ? { "Idempotency-Key": key } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.any([AbortSignal.timeout(25000), ...(signal ? [signal] : [])]),
    });
    if (!r.ok) {
      const problem = await r.json().catch(() => ({}));
      throw Object.assign(new IntegrationError(
        r.status === 401
          ? "云端登录已失效"
          : r.status === 403
            ? "无权访问该云端项目"
            : typeof problem.detail === "string"
              ? problem.detail
              : `云端请求失败（${r.status}）`,
        r.status === 401 ? "auth" : r.status === 403 ? "permission" : "network",
      ), { status: r.status, code: problem.code });
    }
    return r.json();
  }
  async bindBot(dialogueId: string, channelId: string, rebind = false) {
    const r = await this.request(
      `/ai-dialogues/${encodeURIComponent(dialogueId)}/hikbot-binding`,
      { channel_id: channelId, rebind },
    );
    return r.data;
  }
  async unbindBot(dialogueId: string) {
    return this.request(
      `/ai-dialogues/${encodeURIComponent(dialogueId)}/hikbot-binding`,
      undefined,
      undefined,
      "DELETE",
    );
  }
  async catalog(): Promise<CloudCatalog> {
    const d = await this.request("/ai-dialogues/draft");
    if (
      !Array.isArray(d.admitted_projects) ||
      !Array.isArray(d.admitted_targets)
    )
      throw new IntegrationError("云端目录接口与当前版本不兼容");
    return {
      projects: d.admitted_projects
        .filter((p: any) => p.project_id)
        .map((p: any) => ({ id: p.project_id, name: p.project_name })),
      agents: d.admitted_targets.map((a: any) => ({
        id: a.id,
        name: a.name,
        modelId: a.llm_profile_id ?? undefined,
        description: a.capability_label,
      })),
    };
  }
  async start(target: Target, prompt: string, key: string) {
    if (target.kind !== "cloud") throw new Error("执行目标错误");
    const r = await this.request(
      "/ai-dialogues",
      {
        scope: { kind: "project", project_id: target.projectId },
        target: {
          mode: "agent",
          agent_id: target.agentId,
          ...(target.modelId ? { llm_profile_id: target.modelId } : {}),
        },
        initial_message: prompt,
        configuration_confirmed: true,
      },
      key,
    );
    const id = r.data?.id ?? r.data?.dialogue_id;
    if (!id) throw new Error("云端未返回对话标识，请核对云端对话列表");
    return String(id);
  }
  async observe(
    id: string,
  ): Promise<{ state: Run["state"]; result?: string; error?: string }> {
    const d = await this.request(
      "/ai-dialogues/" + encodeURIComponent(id) + "/canvas-projection",
    );
    const phase = d.states?.turn;
    if (phase === "completion_unknown")
      return {
        state: "unknown",
        error: "云端尚未确认任务终态，请打开执行对话核对",
      };
    if (["failed", "error", "cancelled", "interrupted"].includes(phase))
      return { state: "failed", error: "云端任务失败或中断，请查看云端对话" };
    if (
      ["completed", "done", "succeeded", "succeeded_with_warnings"].includes(
        phase,
      )
    )
      return {
        state: "done",
        result: `云端本轮任务已结束。结果与附件：${this.base}/projects/ai-dialogues/${encodeURIComponent(id)}`,
      };
    return { state: "running" };
  }
}
