import { z } from "zod";
import { GITLAB_ORIGIN, WORKBENCH_PROJECT, UpdateError } from "./gitlab-client.js";

export const PLUGIN_NAME = "dsh-amr-test-work";
export const RELEASE_PREFIX = "workbench-v";
export const RELEASE_MANIFEST = "dsh-amr-test-work-manifest.json";
export const MAX_PACKAGE_BYTES = 100 * 1024 * 1024;
export const stableVersion = z.string().regex(/^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/);
export const releaseManifest = z.object({
  schema: z.literal(1), name: z.literal(PLUGIN_NAME), version: stableVersion,
  commit: z.string().regex(/^[a-f0-9]{40}$/),
  targets: z.array(z.enum(["darwin-arm64", "darwin-x64", "win32-x64", "win32-arm64"])).min(1),
  file: z.string().regex(/^dsh-amr-test-work-\d+\.\d+\.\d+\.zip$/),
  bytes: z.number().int().positive().max(MAX_PACKAGE_BYTES),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
export type PluginRelease = z.infer<typeof releaseManifest>;
export function compareVersion(a: string, b: string) {
  const left = stableVersion.parse(a).split(".").map(Number), right = stableVersion.parse(b).split(".").map(Number);
  for (let i = 0; i < 3; i++) if (left[i] !== right[i]) return left[i] - right[i];
  return 0;
}
export function packageUrl(version: string, file: string) {
  stableVersion.parse(version);
  if (file !== RELEASE_MANIFEST && file !== `${PLUGIN_NAME}-${version}.zip`) throw new UpdateError("UPDATE_MANIFEST", "发布包名称与版本不一致。");
  return `${GITLAB_ORIGIN}/api/v4/projects/${WORKBENCH_PROJECT}/packages/generic/${PLUGIN_NAME}/${version}/${file}`;
}
export function parseRelease(data: unknown, version: string, target: string) {
  const result = releaseManifest.safeParse(data);
  if (!result.success || result.data.version !== version || result.data.file !== `${PLUGIN_NAME}-${version}.zip`)
    throw new UpdateError("UPDATE_MANIFEST", "GitLab 发布清单无效，原插件保持可用。");
  if (!result.data.targets.includes(target as PluginRelease["targets"][number])) throw new UpdateError("UPDATE_PLATFORM", "新版本尚未提供当前系统的发布包。");
  return result.data;
}
