import { execFileSync } from "node:child_process";
import { build } from "esbuild";
import { mkdir, copyFile, readFile, writeFile, rm } from "node:fs/promises";
import { createHash } from "node:crypto";
import { clientBundle } from "./client-bundle.mjs";
await mkdir("lib", { recursive: true });
await rm("lib/hiklink-keychain", { force: true });
await mkdir("dist", { recursive: true });
await build({
  entryPoints: ["src/index.ts"],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  outfile: "lib/index.js",
  packages: "external",
});
await build({ entryPoints: ["src/platform.ts"], bundle: true, platform: "neutral", format: "esm", outfile: "lib/platform.js" });
await build({ entryPoints: ["scripts/verify-windows.ts"], bundle: true, platform: "node", format: "esm", target: "node22", packages: "external", outfile: "scripts/verify-windows.mjs" });
await build({
  entryPoints: ["web/main.tsx"],
  bundle: true,
  platform: "browser",
  format: "esm",
  target: "es2022",
  outfile: "dist/app.js",
  minify: true,
});
await copyFile("web/index.html", "dist/index.html");
await writeFile("lib/client.js", await clientBundle());
const castManifest=JSON.parse(await readFile("src/cast-portable-manifest.json","utf8"));
try {
  const source=".runtime/artifacts/"+castManifest.fileName;
  const bytes=await readFile(source);
  if(bytes.length!==castManifest.bytes || createHash("sha256").update(bytes).digest("hex")!==castManifest.sha256)
    throw Error("本地投屏程序与发布清单不一致，请先运行 build:cast。");
  await copyFile(source,"dist/"+castManifest.fileName);
} catch(error) {if(error.code!=="ENOENT") throw error;}
if (process.platform === "darwin") {
  execFileSync(
    "xcrun",
    [
      "swiftc",
      "native/CloudLogin.swift",
      "-o",
      "lib/cloud-login",
      "-framework",
      "Cocoa",
      "-framework",
      "WebKit",
    ],
    { stdio: "inherit" },
  );
}
console.log("Built DSH host, client module and amr-test-work interface.");
