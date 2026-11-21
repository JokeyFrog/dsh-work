import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export interface StudioEngineModules {
  operations: any;
  assets: any;
  github: any;
  tunnel: any;
  wechat: any;
  share: any;
  util: any;
  project: any;
  png: any;
  wall: any;
  codex: any;
  qrcode: any;
  generation: any;
}

const cache = new Map<string, Promise<StudioEngineModules>>();

function resolveEngineRoot(packageRoot: string): string {
  const candidate = join(packageRoot, "studio-engine", "core", "operations.mjs");
  if (existsSync(candidate)) return join(packageRoot, "studio-engine", "core");
  return join(dirname(fileURLToPath(import.meta.url)), "..", "studio-engine", "core");
}

export function loadStudioEngine(packageRoot: string): Promise<StudioEngineModules> {
  const coreRoot = resolveEngineRoot(packageRoot);
  const existing = cache.get(coreRoot);
  if (existing) return existing;
  const load = (async () => {
    const mod = (rel: string) => import(pathToFileURL(join(coreRoot, rel)).href);
    const [operations, assets, github, tunnel, wechat, share, util, project, png, wall, codex, qrcode, generation] = await Promise.all([
      mod("operations.mjs"),
      mod("assets.mjs"),
      mod("github.mjs"),
      mod("tunnel.mjs"),
      mod("wechat.mjs"),
      mod("share.mjs"),
      mod("util.mjs"),
      mod("project.mjs"),
      mod("png.mjs"),
      mod("wall.mjs"),
      mod("providers/codex.mjs"),
      mod("qrcode.mjs"),
      mod("generation.mjs"),
    ]);
    return { operations, assets, github, tunnel, wechat, share, util, project, png, wall, codex, qrcode, generation };
  })();
  cache.set(coreRoot, load);
  return load;
}
