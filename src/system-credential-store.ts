import { createRequire } from "node:module";
import type { AsyncEntry } from "@napi-rs/keyring";

export function credentialBinding(platform: NodeJS.Platform, arch: string) {
  if (platform === "win32" && ["x64", "ia32", "arm64"].includes(arch))
    return "@napi-rs/keyring-win32-" + arch + "-msvc";
  if (platform === "darwin" && ["arm64", "x64"].includes(arch))
    return "@napi-rs/keyring-darwin-" + arch;
  throw Error("当前系统或处理器尚不支持项目凭据库");
}

export function systemCredentialEntry(service: string, account: string): AsyncEntry {
  const binding = credentialBinding(process.platform, process.arch);
  // Resolve the optional native package from its owner (also works with pnpm).
  // Windows Electron uses MSVC even if its Node config identifies a shared library.
  const require = createRequire(import.meta.url);
  const native = createRequire(require.resolve("@napi-rs/keyring/package.json"))(binding);
  return new native.AsyncEntry(service, account);
}
