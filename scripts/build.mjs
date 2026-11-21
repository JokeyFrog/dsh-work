import { build } from "esbuild";
import { mkdir, copyFile, writeFile, rm } from "node:fs/promises";
import { clientBundle } from "./client-bundle.mjs";
import { buildStudioExamples, buildStudioKit } from "./studio-kits.mjs";
await mkdir("lib", { recursive: true });
await rm("lib/hiklink-keychain", { force: true });
await rm("lib/cloud-login", { force: true });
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
await buildStudioKit('templates/wechat-minigame','dist/wechat-minigame.zip',['game.js','game.json','project.config.json','README.md']);
await buildStudioKit('studio-engine','dist/studio-engine.zip',['cli.mjs','README.md','LICENSE','vendor/three.LICENSE.txt']);
await buildStudioExamples('dist');
await writeFile("lib/client.js", await clientBundle());
console.log("Built DSH host, client module and amr-test-work interface.");
