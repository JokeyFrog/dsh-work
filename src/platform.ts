/** Host capabilities and client layout use the same OS names, with separate inputs. */
export function platformInfo(platform: string, arch = "") {
  const windows = platform === "win32", mac = platform === "darwin";
  return Object.freeze({
    platform, arch, windows, mac,
    pathDelimiter: windows ? ";" : ":",
    executableSuffix: windows ? ".exe" : "",
    directoryLink: windows ? "junction" as const : "dir" as const,
    cloudLogin: mac,
    cast: windows && ["ia32", "x64"].includes(arch),
  });
}
