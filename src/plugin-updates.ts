import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { githubAssetId, githubAssetUrl, githubBytes, githubReleaseCommit, githubReleaseListUrl, githubReleaseToken, UpdateError } from "./github-release-client.js";
import { hostPlatform, nodeExecutable } from "./host-platform.js";
import { extractPlugin } from "./plugin-archive.js";
import { switchPlugin, updateLock } from "./plugin-installation.js";
import { compareVersion, MAX_PACKAGE_BYTES, parseRelease, pluginArchiveName, PLUGIN_NAME, RELEASE_MANIFEST, RELEASE_PREFIX, stableVersion, type PluginRelease } from "./plugin-release.js";

export interface UpdateStatus {
  currentVersion: string;
  phase: "idle" | "checking" | "available" | "downloading" | "installing" | "ready" | "error";
  latestVersion?: string;
  downloadedBytes?: number;
  totalBytes?: number;
  error?: string;
  checkedAt?: number;
}
type Bytes = (url: string, maxBytes: number, signal?: AbortSignal, progress?: (bytes: number) => void) => Promise<Buffer>;
type SelectedRelease = PluginRelease & { assetUrl: string };
export class PluginUpdates {
  private state: UpdateStatus = { currentVersion: "0.0.0", phase: "idle" };
  private latest?: SelectedRelease;
  private prepared?: { version: string; installed: string };
  private checking?: Promise<void>;
  private installing?: Promise<void>;
  private lastCheck = 0;
  private abort = new AbortController();
  constructor(private root: string, private packageRoot: string, private profile: string,
    private options: { download?: Bytes; target?: string; smoke?: (root: string) => Promise<void> } = {}) {}
  async init() {
    const pkg = JSON.parse(await readFile(join(this.packageRoot, "package.json"), "utf8"));
    this.state.currentVersion = stableVersion.parse(pkg.version);
    try {
      const installed = JSON.parse(await readFile(join(this.root, "updates", "installed.json"), "utf8"));
      if (stableVersion.safeParse(installed.version).success && compareVersion(installed.version, pkg.version) > 0 &&
          typeof installed.installed === "string" && await realpath(join(this.profile, "node_modules", PLUGIN_NAME)) === await realpath(installed.installed)) {
        this.prepared = { version: installed.version, installed: installed.installed };
        this.state = { ...this.state, phase: "ready", latestVersion: installed.version };
      }
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") this.state.error = "上次更新记录无法读取，请检查安装状态。"; }
  }
  snapshot() {
    if (!this.abort.signal.aborted && !this.installing && Date.now() - this.lastCheck >= 15 * 60_000)
      void this.check().catch(() => {});
    return { ...this.state };
  }
  async check(force = false) {
    if (this.installing || this.abort.signal.aborted) return;
    if (this.checking) return this.checking;
    if (!force && Date.now() - this.lastCheck < 15 * 60_000) return;
    this.lastCheck = Date.now();
    const work = this.checkLatest(); this.checking = work;
    try { await work; } finally { if (this.checking === work) this.checking = undefined; }
  }
  private async checkLatest() {
    this.state.phase = "checking"; this.state.error = undefined;
    try {
      const signal = this.abort.signal;
      const token = this.options.download ? undefined : (await githubReleaseToken(signal)) ?? null;
      const download: Bytes = this.options.download ?? ((url, limit, requestSignal, progress) => githubBytes(url, limit, requestSignal, progress, token));
      const read = (url: string, limit: number) => download(url, limit, signal);
      const versions: { version: string; tag: string; release: unknown }[] = [];
      for (let page = 1; page <= 10; page++) {
        const releases = JSON.parse((await read(githubReleaseListUrl(page), 4 * 1024 * 1024)).toString());
        if (!Array.isArray(releases)) throw new UpdateError("UPDATE_MANIFEST", "GitHub 未返回有效的版本列表。");
        for (const release of releases) {
          const tag = release?.tag_name;
          if (typeof tag === "string" && tag.startsWith(RELEASE_PREFIX) && release.draft === false && release.prerelease === false &&
              typeof release.published_at === "string" && Date.parse(release.published_at) <= Date.now()) {
            const value = stableVersion.safeParse(tag.slice(RELEASE_PREFIX.length));
            if (value.success) versions.push({ version: value.data, tag, release });
          }
        }
        if (releases.length < 100) break;
      }
      const selected = versions.sort((a,b) => compareVersion(b.version,a.version))[0];
      let latest: SelectedRelease | undefined;
      if (selected && compareVersion(selected.version, this.prepared?.version ?? this.state.currentVersion) > 0) {
        const { version, tag, release } = selected;
        const manifestId = githubAssetId(release, RELEASE_MANIFEST), archiveId = githubAssetId(release, pluginArchiveName(version));
        if (!manifestId || !archiveId || manifestId === archiveId) throw new UpdateError("UPDATE_MANIFEST", "GitHub Release 缺少有效的发布清单或更新包资产。");
        const data = JSON.parse((await read(githubAssetUrl(manifestId), 64 * 1024)).toString());
        const manifest = parseRelease(data, version, this.options.target ?? `${hostPlatform.platform}-${hostPlatform.arch}`);
        if (manifest.commit !== await githubReleaseCommit(tag, read)) throw new UpdateError("UPDATE_MANIFEST", "发布清单与 GitHub Release 标签提交不一致，未准备更新。");
        latest = { ...manifest, assetUrl: githubAssetUrl(archiveId) };
      }
      this.latest = latest;
      this.state = { currentVersion: this.state.currentVersion, checkedAt: Date.now(),
        latestVersion: latest?.version ?? this.prepared?.version, phase: latest ? "available" : this.prepared ? "ready" : "idle" };
    } catch (error) {
      this.latest = undefined;
      this.state.latestVersion = this.prepared?.version;
      this.state.phase = this.prepared ? "ready" : "error";
      this.state.error = error instanceof UpdateError ? error.message : "版本检查未完成，请稍后重试。";
      throw error;
    }
  }
  begin(version?: string) {
    if (this.installing) return this.snapshot();
    if (this.abort.signal.aborted) throw new UpdateError("UPDATE_BUSY", "插件更新服务已停止。");
    if (version !== undefined && version !== this.state.latestVersion)
      throw new UpdateError("UPDATE_VERSION", "可更新版本已变化，请重新检查更新。");
    const work = this.installLatest().catch(error => {
      this.state.phase = "error";
      this.state.error = error instanceof UpdateError ? error.message : "更新未完成，原插件与数据已保留，请重试。";
      if (this.prepared) this.state.error += ` 上次已准备的版本为 ${this.prepared.version}。`;
    }).finally(() => {
      if (this.installing === work) {
        this.installing = undefined;
        if (this.state.phase === "installing" && this.prepared) this.state.phase = "ready";
      }
    });
    this.installing = work;
    return this.snapshot();
  }
  private async installLatest() {
    try { await this.check(true); }
    catch { return; } // checkLatest already published the error and retained any prepared package.
    if (this.latest) await this.install(this.latest);
  }
  private async install(release: SelectedRelease) {
    this.state = { ...this.state, phase: "downloading", error: undefined, downloadedBytes: 0, totalBytes: release.bytes };
    const updates = join(this.root, "updates");
    await updateLock(updates, async () => {
      const download = this.options.download ?? githubBytes;
      const bytes = await download(release.assetUrl, MAX_PACKAGE_BYTES, this.abort.signal, count => { this.state.downloadedBytes = count; });
      if (bytes.length !== release.bytes || createHash("sha256").update(bytes).digest("hex") !== release.sha256)
        throw new UpdateError("UPDATE_CHECKSUM", "更新包校验失败，原插件未变更，请重试。");
      this.abort.signal.throwIfAborted();
      this.state.phase = "installing";
      const staging = await mkdtemp(join(updates, "staging-"));
      let installationRoot = staging;
      let activated = false;
      try {
        await extractPlugin(bytes, staging);
        const pkg = JSON.parse(await readFile(join(staging, "package.json"), "utf8"));
        const meta = JSON.parse(await readFile(join(staging, "release.json"), "utf8"));
        if (pkg.name !== PLUGIN_NAME || pkg.version !== release.version || meta.version !== release.version || meta.commit !== release.commit || !pkg.dsh?.bundle?.patch)
          throw new UpdateError("UPDATE_MANIFEST", "更新包内容与发布清单不一致，未安装。");
        for (const file of ["lib/index.js", "lib/client.js", "dist/index.html", "dist/app.js", "cordis.patch.yml", "node_modules/zod/package.json"])
          if (!(await stat(join(staging, file))).isFile()) throw new UpdateError("UPDATE_ARCHIVE", "更新包缺少运行文件，未安装。");
        if (this.options.smoke) await this.options.smoke(staging);
        else await promisify(execFile)(nodeExecutable(), ["--input-type=module", "-e", "await import(process.argv[1])", pathToFileURL(join(staging, "lib/index.js")).href],
          { timeout: 30_000, maxBuffer: 64 * 1024, windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" } });
        this.abort.signal.throwIfAborted();
        const installed = join(updates, `release-${release.version}-${Date.now()}`);
        await rename(staging, installed);
        installationRoot = installed;
        const backup = join(updates, `backup-${Date.now()}`);
        const previous = this.prepared?.installed ?? this.packageRoot;
        await switchPlugin(this.profile, previous, installed, backup, async () => {
          const receipt = join(updates, "installed.json");
          await writeFile(receipt + ".new", JSON.stringify({ version: release.version, commit: release.commit, previous, installed, backup }) + "\n", { mode: 0o600 });
          await rename(receipt + ".new", receipt);
        });
        activated = true;
        this.prepared = { version: release.version, installed };
      } catch (error) {
        // A failed recovery must retain the new directory as well as the backup.
        if (error instanceof UpdateError && error.code === "UPDATE_ROLLBACK") activated = true;
        throw error;
      } finally { if (!activated) await rm(installationRoot, { recursive: true, force: true }); }
    });
  }
  async stop() { this.abort.abort(); await Promise.allSettled([this.checking, this.installing]); }
}
