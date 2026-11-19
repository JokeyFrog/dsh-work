import { hostPlatform } from "./host-platform.js";
import { createHash, randomUUID } from "node:crypto";
import {
  mkdir,
  readFile,
  writeFile,
  rename,
  stat,
  realpath,
  rm,
  open,
} from "node:fs/promises";
import { join, basename, sep } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { IncomingMessage } from "node:http";
import type { Attachment, DownloadRecord } from "./types.js";
import type { HiklinkPort } from "./hiklink.js";

const LIMIT = 100 * 1024 * 1024;
export function safeFilename(name: string) {
  return (
    basename(name.replaceAll("\\", "/"))
      .replace(/[\x00-\x1f\x7f:]/g, "_")
      .replace(/^\.+/, "")
      .slice(0, 160) || "附件"
  );
}
export class FileTransfers {
  private records = new Map<string, DownloadRecord>();
  private sources = new Map<string, Attachment>();
  private inflight = new Map<string, Promise<unknown>>();
  private writes = Promise.resolve();
  constructor(
    private root: string,
    private cli: HiklinkPort,
    private documents?: (owner: string, args: string[]) => Promise<any>,
  ) {}
  private key(owner: string, key: string) {
    return createHash("sha256")
      .update(owner + "\0" + key)
      .digest("hex");
  }
  async load() {
    try {
      for (const r of JSON.parse(
        await readFile(join(this.root, "downloads.json"), "utf8"),
      ) as DownloadRecord[]) {
        if (r.state === "downloading") r.state = "failed";
        const k = this.key(r.owner, r.key);
        this.records.set(k, r);
        this.sources.set(k, r.attachment);
      }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    }
  }
  private save() {
    const content = JSON.stringify([...this.records.values()]);
    this.writes = this.writes
      .catch(() => {})
      .then(async () => {
        await writeFile(join(this.root, "downloads.json.tmp"), content, {
          mode: 0o600,
        });
        await rename(
          join(this.root, "downloads.json.tmp"),
          join(this.root, "downloads.json"),
        );
      });
    return this.writes;
  }
  register(owner: string, attachment: Attachment) {
    this.sources.set(this.key(owner, attachment.key), attachment);
  }
  async list(owner: string, verify = true) {
    const result = [];
    for (const r of this.records.values()) {
      if (r.owner !== owner) continue;
      if (verify && (r.state === "downloaded" || r.state === "missing")) {
        try {
          await this.checkedPath(r);
          r.state = "downloaded";
        } catch {
          r.state = "missing";
        }
      }
      result.push({
        key: r.key,
        state: r.state,
        name: r.attachment.name,
        size: r.attachment.size,
        error: r.error,
        downloadedAt: r.downloadedAt,
      });
    }
    return result;
  }
  async download(owner: string, key: string) {
    const internal = this.key(owner, key);
    if (this.inflight.has(internal)) return this.inflight.get(internal);
    const task = this.downloadOne(owner, key, internal).finally(() =>
      this.inflight.delete(internal),
    );
    this.inflight.set(internal, task);
    return task;
  }
  private async downloadOne(owner: string, key: string, internal: string) {
    const attachment = this.sources.get(internal);
    if (!attachment) throw new Error("请重新加载消息或文档列表后下载");
    if (attachment.size > LIMIT)
      throw new Error("当前支持下载 100 MB 以内的文件");
    const prior = this.records.get(internal);
    if (prior?.state === "downloaded") {
      try {
        await this.checkedPath(prior);
        return { ok: true };
      } catch {}
    }
    const directory = join(
      this.root,
      "downloads",
      this.key(owner, "account").slice(0, 16),
    );
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const realRoot = await realpath(this.root);
    if (!(await realpath(directory)).startsWith(realRoot + sep))
      throw new Error("下载目录不可用");
    let path = join(
      directory,
      internal.slice(0, 16) + "-" + safeFilename(attachment.name),
    );
    const temporary = path + "." + randomUUID() + ".part";
    const record: DownloadRecord = {
      key,
      owner,
      attachment,
      path,
      state: "downloading",
    };
    this.records.set(internal, record);
    await this.save();
    try {
      const transfer =
        attachment.source === "doc" && this.documents
          ? (args: string[]) => this.documents!(owner, args)
          : (args: string[]) => this.cli.call(args);
      const result = await transfer(
        attachment.source === "im"
          ? [
              "im",
              "download",
              "--file-id",
              attachment.fileId,
              "--flag",
              attachment.flag ?? "BLUE",
              "--output",
              temporary,
            ]
          : [
              "doc",
              "download",
              "--file-token",
              attachment.fileId,
              "--output",
              temporary,
            ],
      );
      if (attachment.source === "doc" && typeof result?.filename === "string") {
        record.attachment.name = safeFilename(result.filename);
        path = join(
          directory,
          internal.slice(0, 16) + "-" + record.attachment.name,
        );
        record.path = path;
      }
      const size = (await stat(temporary)).size;
      if (size > LIMIT) throw new Error("文件超过 100 MB 下载限制");
      const f = await open(temporary, "r+");
      await f.chmod(0o600);
      await f.close();
      await rename(temporary, path);
      record.attachment.size = size;
      record.state = "downloaded";
      record.downloadedAt = Date.now();
      return { ok: true };
    } catch (e) {
      record.state = "failed";
      record.error = e instanceof Error ? e.message : "下载失败";
      throw e;
    } finally {
      await rm(temporary, { force: true });
      await this.save();
    }
  }
  private async checkedPath(record: DownloadRecord) {
    const root = await realpath(
      join(
        this.root,
        "downloads",
        this.key(record.owner, "account").slice(0, 16),
      ),
    );
    if (!root.startsWith((await realpath(this.root)) + sep))
      throw new Error("下载目录不可用");
    const p = await realpath(record.path);
    if (!p.startsWith(root + sep) || !(await stat(p)).isFile())
      throw new Error("本地文件不存在，请重新下载");
    return p;
  }
  private record(owner: string, key: string) {
    const r = this.records.get(this.key(owner, key));
    if (!r || r.state !== "downloaded") throw new Error("请先下载文件");
    return r;
  }
  async content(owner: string, key: string) {
    await this.download(owner, key);
    const record = this.record(owner, key);
    const path = await this.checkedPath(record);
    if ((await stat(path)).size > LIMIT) throw new Error("文件超过 100 MB 下载限制");
    const bytes = await readFile(path);
    if (bytes.length > LIMIT) throw new Error("文件超过 100 MB 下载限制");
    return { bytes, name: safeFilename(record.attachment.name) };
  }
  async reveal(owner: string, key: string, folder: boolean) {
    const path = await this.checkedPath(this.record(owner, key));
    if (!hostPlatform.mac)
      throw new Error("当前打开文件功能仅在 macOS 可用");
    await promisify(execFile)("/usr/bin/open", folder ? ["-R", path] : [path], {
      timeout: 10000,
    });
    return { ok: true };
  }
  async preview(owner: string, key: string, maxBytes = LIMIT) {
    const r = this.record(owner, key);
    if (r.attachment.kind !== "image") throw new Error("仅支持图片预览");
    const path = await this.checkedPath(r);
    if ((await stat(path)).size > maxBytes) throw new Error("图片超过本轮读取大小限制");
    const bytes = await readFile(path);
    if (bytes.length > maxBytes) throw new Error("图片超过本轮读取大小限制");
    const mime =
      bytes.subarray(1, 4).toString() === "PNG"
        ? "image/png"
        : bytes[0] === 255 && bytes[1] === 216
          ? "image/jpeg"
          : bytes.subarray(0, 3).toString() === "GIF"
            ? "image/gif"
            : bytes.subarray(8, 12).toString() === "WEBP"
              ? "image/webp"
              : bytes.subarray(0, 2).toString() === "BM"
                ? "image/bmp"
                : undefined;
    if (!mime) throw new Error("此图片格式请下载后打开");
    return { bytes, mime };
  }
  async upload(
    req: IncomingMessage,
    owner: string,
    folder: string,
    name: string,
  ) {
    if (!folder) throw new Error("请先选择上传目录");
    return this.withLocalCopy(req, owner, name, async path => {
      await (this.documents
        ? (args: string[]) => this.documents!(owner, args)
        : (args: string[]) => this.cli.call(args))([
          "doc", "upload", "--location", path, "--file-name", safeFilename(name),
          "--parent-folder-token", folder,
        ]);
      return {ok: true};
    });
  }
  async withLocalCopy<T>(req: IncomingMessage, owner: string, name: string,
    consume: (path: string, digest: string) => Promise<T>) {
    const directory = join(
      this.root,
      "uploads",
      this.key(owner, "account").slice(0, 16),
      randomUUID(),
    );
    await mkdir(directory, { recursive: true, mode: 0o700 });
    if (
      !(await realpath(directory)).startsWith((await realpath(this.root)) + sep)
    )
      throw new Error("上传目录不可用");
    const path = join(directory, safeFilename(name));
    const digest = createHash("sha256");
    const file = await open(path, "wx", 0o600);
    let size = 0;
    try {
      for await (const chunk of req) {
        size += chunk.length;
        if (size > LIMIT) throw new Error("上传文件不能超过 100 MB");
        digest.update(chunk);
        await file.writeFile(chunk);
      }
      await file.close();
      if (!size) throw new Error("文件为空");
      return await consume(path, digest.digest("hex"));
    } finally {
      await file.close().catch(() => {});
      await rm(directory, { recursive: true, force: true });
    }
  }
}
