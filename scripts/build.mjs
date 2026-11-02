import { execFileSync } from "node:child_process";
import { build } from "esbuild";
import { mkdir, copyFile, readFile, writeFile } from "node:fs/promises";
await mkdir("lib", { recursive: true });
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
await copyFile("src/client.js", "lib/client.js");
if (process.platform === "darwin")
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
console.log("Built DSH host, client module and amr-test-work interface.");
