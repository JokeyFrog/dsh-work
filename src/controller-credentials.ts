import { createHash } from "node:crypto";
import { systemCredentialEntry } from "./system-credential-store.js";
import { isIP } from "node:net";
import type { Workbench } from "./workbench.js";
import type { WorkProject } from "./types.js";

export interface ProjectLogin {
  host: string;
  port: number;
  username: string;
  ref: string;
}

export function sshEndpoint(login?: ProjectLogin) {
  if (login) return {host: login.host, port: login.port, username: login.username};
}

const hidden = "〔已隐藏〕";
const service = "amr-test-work.project-ssh.v1";
const hash = (value: string[]) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const userField = /(?:用户名|账号|\buser(?:name)?\b)[ \t]*(?:[=:：][ \t]*)?([A-Za-z0-9_.@-]+)/gi;
const hostField = /(?<![\w.])((?:\d{1,3}\.){3}\d{1,3})(?::(\d+))?(?![\w.:])/g;

function hasLoginFields(text: string) {
  return /用户名|账号|\buser(?:name)?\b/i.test(text) && /密码|\bpassword\b/i.test(text);
}
function passwordFields(text: string) {
  const fields: { start: number; end: number; value?: string }[] = [];
  const labels = /(?:密码|\bpassword\b)[ \t]*[=:：]?[ \t]*/gi;
  for (const label of text.matchAll(labels)) {
    if (label.index < (fields.at(-1)?.end ?? 0)) continue;
    const start = label.index + label[0].length, tail = text.slice(start);
    const quote = tail[0];
    let value: string | undefined;
    let end = text.length;
    if (quote === "'" || quote === '"') {
      const close = tail.indexOf(quote, 1);
      if (close > 0 && (close === tail.length - 1 || /[\s，。；]/.test(tail[close + 1]!))) {
        value = tail.slice(1, close);
        end = start + close + 1;
      }
    } else {
      value = /^\S+/.exec(tail)?.[0];
      if (value) end = start + value.length;
    }
    fields.push({start,end,value});
  }
  return fields;
}
export function redactLogin(text: string) {
  if (!hasLoginFields(text) && !/(?:密码|\bpassword\b)\s*[：:=]/i.test(text)) return text;
  for (const field of passwordFields(text).reverse())
    text = text.slice(0,field.start) + hidden + text.slice(field.end);
  return text;
}

// Old DSH evidence can contain a second, unlabelled copy (e.g. in an image description).
// Learn literals only from human login fields and mask values before historic evidence leaves the host.
export class LoginRedactions {
  private passwords = new Set<string>();
  observe(text: string) {
    if (!hasLoginFields(text) || !/^(?:请)?(?:记住|保存|更新|替换)/.test(text.trim())) return;
    const fields = passwordFields(text);
    const value = fields[0]?.value;
    if (fields.length === 1 && value && !value.startsWith(hidden)) this.passwords.add(value);
  }
  inSession(messages: any[]) {
    if (!this.passwords.size) return false;
    return messages.some(m => Array.isArray(m.content) && m.content.some((b: {text?: string}) =>
      typeof b.text === "string" && this.mask(b.text) !== b.text));
  }
  mask(text: string) {
    for (const value of this.passwords) text = text.replaceAll(value, () => hidden);
    return text;
  }
  document(text: string) {
    if (!this.passwords.size || this.mask(text) === text && !text.includes("\\")) return text;
    // Structured calls concatenate instructions and a JSON document. Preserve its keys and escaping.
    for (const match of text.matchAll(/(?:^|\n)(?=[{[])/g)) {
      const i = match.index + match[0].length;
      try {
        const data = JSON.parse(text.slice(i), (_key, value) => typeof value === "string" ? this.mask(value) : value);
        return this.mask(text.slice(0,i)) + JSON.stringify(data);
      } catch { /* An instruction line can also begin with a JSON example. */ }
    }
    return this.mask(text);
  }
}

type CredentialEntry = Pick<ReturnType<typeof systemCredentialEntry>, "setPassword" | "getPassword" | "deleteCredential">;

async function systemEntry(owner: string, ref: string): Promise<CredentialEntry> {
  return systemCredentialEntry(service, hash([owner, ref]));
}

export class ControllerCredentials {
  constructor(private w: Workbench, private entry: (owner: string, ref: string) => Promise<CredentialEntry> = systemEntry) {}
  async passwordFor(project: WorkProject) {
    const owner = this.w.s.account?.username, login = project.sshLogin;
    if (!owner || !login || !this.w.s.projects.includes(project) || this.w.s.paused) throw Error("当前项目没有可读取的 SSH 凭据");
    let password;
    try { password = await (await this.entry(owner, login.ref)).getPassword(); }
    catch { throw Error("系统凭据库暂时不可读取"); }
    if (!password || this.w.s.account?.username !== owner || project.sshLogin !== login || !this.w.s.projects.includes(project) || this.w.s.paused)
      throw Error("当前项目 SSH 凭据不可用");
    return password;
  }

  // Called only with an authenticated local human input or a verified legacy source.
  async prepare(text: string, sourceId: string, legacy = false) {
    const safe = redactLogin(text);
    const projects = this.w.s.projects.filter(p => !p.controller);
    const lookup = /^\/ssh-credential\s+(.+?)\s*$/i.exec(text);
    if (lookup && !legacy) {
      const project = projects.find(p => p.name === lookup[1]);
      if (!project?.sshLogin) return "工作台核验：该项目没有已登记的 SSH 凭据。";
      try { await this.passwordFor(project); }
      catch { return "工作台核验：该项目的 SSH 密码当前不可读取。"; }
      const {host,port,username} = project.sshLogin;
      return `工作台核验：${project.name} 的 SSH 密码已从系统凭据库读取，连接入口为 ${username}@${host}:${port}。本次仅核验本地凭据。`;
    }
    if (!hasLoginFields(text) || safe === text) return safe;
    if (!/^(?:请)?(?:记住|保存|更新|替换)/.test(text.trim()) || /(?:不要|别|禁止)(?:记住|保存|更新|替换)/.test(text)) return safe;
    const subject = text.split(/用户名|账号|密码|\buser(?:name)?\b/i,1)[0]!;
    const targets = projects.filter(p => {
      const name = p.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      return new RegExp("(?<![A-Za-z0-9_.-])" + name + "(?![A-Za-z0-9_.-])", "i").test(subject);
    });
    const hosts = [...text.matchAll(hostField)], users = [...text.matchAll(userField)], passwords = passwordFields(text);
    const host = hosts[0]?.[1], port = Number(hosts[0]?.[2] ?? 22), username = users[0]?.[1];
    const password = passwords[0]?.value;
    if (!targets.length || hosts.length !== 1 || !host || isIP(host) !== 4 || !Number.isInteger(port) || port < 1 || port > 65535 ||
      users.length !== 1 || !username || passwords.length !== 1 || !password || password === hidden || /[\r\n\0]/.test(password)) {
      return "工作台未保存 SSH 凭据。请提供已关联的项目全名、一组 IPv4:端口、用户名和密码。含空格的密码请用引号包住。";
    }
    const owner = this.w.s.account?.username;
    if (!owner) throw Error("请先登录工作台");
    const ref = hash([this.w.store.root, owner, sourceId]);
    return this.w.serial(async () => {
      const current = () => this.w.s.account?.username === owner && !this.w.s.paused && targets.every(p => this.w.s.projects.includes(p));
      if (!current()) throw Error("当前账号或项目已变化");
      const controller = this.w.controller.project?.controller;
      if (!controller) throw Error("当前主控已变化");
      if (controller.savedSshInputs?.includes(ref)) return safe + "\n工作台回执：此输入已处理，沿用项目当前的凭据记录。";
      const selected = legacy ? targets.filter(p => !p.sshLogin) : targets;
      if (selected.length) {
        try {
          const vault = await this.entry(owner, ref);
          await vault.setPassword(password);
          if (await vault.getPassword() !== password) throw Error();
        } catch { throw Error("SSH 密码未确认保存，请检查系统凭据库及本机原生组件后重试"); }
        if (!current()) throw Error("当前账号或项目已变化");
        const previous = selected.map(p => p.sshLogin);
        for (const project of selected) project.sshLogin = {host,port,username,ref};
        controller.savedSshInputs = [...(controller.savedSshInputs ?? []),ref];
        try { await this.w.store.save(); }
        catch (error) {
          controller.savedSshInputs = controller.savedSshInputs.filter(id => id !== ref);
          selected.forEach((project,i) => { project.sshLogin = previous[i]; });
          if (!this.w.s.projects.some(p => p.sshLogin?.ref === ref)) await (await this.entry(owner,ref)).deleteCredential();
          throw error;
        }
        for (const old of new Set(previous.map(p => p?.ref))) {
          if (old && !this.w.s.projects.some(p => p.sshLogin?.ref === old)) await (await this.entry(owner, old)).deleteCredential();
        }
      }
      return safe + "\n工作台回执：已为" + targets.map(p => p.name).join("、") + "登记 SSH 凭据，密码由系统凭据库保管。";
    });
  }

  async remove(project: WorkProject) {
    const owner = this.w.s.account?.username, ref = project.sshLogin?.ref;
    if (owner && ref && !this.w.s.projects.some(p => p !== project && p.sshLogin?.ref === ref))
      await (await this.entry(owner, ref)).deleteCredential();
  }

  private async maskStoredEvidence(owner: string, sourceId: string) {
    const ref = hash([this.w.store.root, owner, sourceId]);
    const state = this.w.s, controller = this.w.controller.project?.controller;
    if (!controller?.savedSshInputs?.includes(ref) || controller.maskedLegacySshInputs?.includes(ref)) return;
    await this.w.serial(async () => {
      if (this.w.s !== state || state.account?.username !== owner || state.paused || controller.maskedLegacySshInputs?.includes(ref)) return;
      const project = state.projects.find(p => p.sshLogin?.ref === ref);
      if (!project?.sshLogin) return;
      let password: string;
      try { password = await this.passwordFor(project); }
      catch {
        this.w.event("triage", "历史 SSH 凭据脱敏待重试", "凭据库可读后将在下次启动或登录时继续。", project.id);
        await this.w.store.save();
        return;
      }
      const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      // OCR and old summaries sometimes recorded "username/password" or "username password".
      // Require a credential label or the actual login name, and only edit text, never IDs.
      const prefix = "(?:(?<![A-Za-z0-9_.@-])" + escape(project.sshLogin.username) + "[ /:：,，\\t]+|(?:密码|口令|password)[ \\t:：=]*)";
      const pair = new RegExp("(" + prefix + ")" + escape(password) + "(?![A-Za-z0-9_])", "gu");
      const mask = (text: string) => text.replace(pair, (_,label: string) => label + hidden);
      for (const msg of state.messages) {
        msg.text = mask(msg.text);
        if (msg.quote?.text) msg.quote.text = mask(msg.quote.text);
        if (msg.attachment?.reading) msg.attachment.reading.detail = mask(msg.attachment.reading.detail);
      }
      for (const todo of state.todos) {
        todo.detail = mask(todo.detail);
        if (todo.review) todo.review.summary = mask(todo.review.summary);
      }
      for (const event of state.events) if (event.detail) event.detail = mask(event.detail);
      for (const notice of state.channelNotices ?? []) notice.text = mask(notice.text);
      controller.maskedLegacySshInputs = [...(controller.maskedLegacySshInputs ?? []), ref];
      await this.w.store.save();
    });
  }

  async importConfirmed() {
    const controller = this.w.controller.project, owner = this.w.s.account?.username;
    if (!owner || !controller || this.w.s.paused) return;
    // Only native messages explicitly retained as active memory by this account are eligible.
    for (const memory of [...controller.controller!.memories].sort((a,b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))) {
      if (memory.status !== "active" || (memory.expiresAt && memory.expiresAt <= Date.now())) continue;
      for (const id of memory.messageIds.filter(id => id.startsWith("native:"))) {
        const msg = this.w.s.messages.find(m => m.id === id && m.senderId === owner && m.chatId === "bot:" + controller.id);
        if (!msg || !hasLoginFields(msg.text) || !/^(?:请)?(?:记住|保存|更新|替换)/.test(msg.text)) continue;
        if (msg.text.includes(hidden)) {
          // Load the original host evidence for redaction even after the workbench copy was masked.
          await this.w.host.controllerHistory?.(id.slice("native:".length, id.lastIndexOf(":")));
          await this.maskStoredEvidence(owner, id);
          continue;
        }
        this.w.host.protectLegacyLogin?.(msg.text);
        let receipt: string;
        try { receipt = await this.prepare(msg.text, id, true); }
        catch {
          this.w.event("triage", "项目 SSH 凭据迁移待重试", "请确认系统凭据库可用后重试，原来源已保留。", controller.id);
          await this.w.store.save();
          continue;
        }
        if (receipt.includes("\n工作台回执：") && this.w.s.account?.username === owner) {
          msg.text = redactLogin(msg.text);
          await this.w.store.save();
          await this.maskStoredEvidence(owner, id);
        }
      }
    }
  }
}
