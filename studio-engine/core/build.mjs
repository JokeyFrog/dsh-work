/* Single-file builder adapted from dsh-game-studio; see ../LICENSE. */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { loadLedger, loadManifest, paths, licenses } from "./project.mjs";
import { mimeOf, sha256, StudioError, writeFileAtomic } from "./util.mjs";
import { recordVersion } from "./versions.mjs";
import { writeState } from "./assets.mjs";
const RUNTIMES = ["three"];
const MAX_ARTIFACT_BYTES = 24 * 1024 * 1024;
const CSP = [
  "default-src 'none'",
  "img-src data: blob:",
  "media-src data: blob:",
  "font-src data:",
  "style-src 'unsafe-inline'",
  "script-src 'unsafe-inline'",
  "connect-src 'none'",
  "form-action 'none'"
].join("; ");
const STYLE = "html,body{margin:0;width:100%;height:100%;height:100dvh;overflow:hidden;background:#000;color:#eef1f6;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;overscroll-behavior:none}canvas{display:block;width:100vw;height:100vh;height:100dvh;touch-action:none;outline:none;-webkit-tap-highlight-color:transparent}";
const RUNTIME_FILES = {
  // Built by scripts/build.mjs; resolves from src/, lib/, and plugins/game-studio/scripts/.
  three: [
    new URL("../vendor/three.js", import.meta.url)
  ]
};
async function readRuntimeScript(id) {
  if (!RUNTIMES.includes(id)) {
    throw new StudioError(`Unknown runtime "${id}" in game.json; available: ${RUNTIMES.join(", ")}`, "BAD_MANIFEST");
  }
  for (const url of RUNTIME_FILES[id]) {
    try {
      return await readFile(url, "utf8");
    } catch {
    }
  }
  throw new StudioError(`Runtime "${id}" is missing from this dsh-game-studio install`, "MISSING_RUNTIME");
}
async function runtimeScripts(manifest) {
  const scripts = [];
  for (const id of manifest.runtime ?? []) {
    scripts.push(await readRuntimeScript(id));
  }
  return scripts;
}
async function runtimeTag(id) {
  return `<script>${inlineSafe(await readRuntimeScript(id))}<\/script>`;
}
function inlineSafe(text) {
  return text.replace(/<\/(script)/giu, "<\\/$1").replace(/<!--/gu, "<\\!--");
}
function escapeHtml(text) {
  return text.replace(/[&<>"]/gu, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
}
async function renderHtml(dir, manifest) {
  const assets = {};
  for (const [slot, spec] of Object.entries(manifest.slots)) {
    const path = join(dir, spec.file);
    let bytes;
    try {
      bytes = await readFile(path);
    } catch {
      throw new StudioError(`Asset for slot "${slot}" is missing: ${spec.file}`, "MISSING_ASSET");
    }
    assets[slot] = `data:${mimeOf(spec.file)};base64,${bytes.toString("base64")}`;
  }
  let code;
  try {
    code = await readFile(paths.code(dir), "utf8");
  } catch {
    throw new StudioError(`game.js is missing in ${dir}`, "MISSING_CODE");
  }
  const ledger = await loadLedger(dir);
  const game = {
    title: manifest.title,
    rules: manifest.rules,
    slots: Object.fromEntries(Object.entries(manifest.slots).map(([slot, spec]) => [slot, {
      tile: spec.tile === true,
      custom: ledger?.assets[slot] !== void 0 && ledger.assets[slot].source !== "template"
    }])),
    assets
  };
  const runtimes = await runtimeScripts(manifest);
  return [
    "<!doctype html>",
    '<html lang="zh-CN"><head><meta charset="utf-8">',
    "<!--\n" + await licenses((manifest.runtime ?? []).includes("three")) + "\n-->",
    '<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover">',
    `<meta http-equiv="Content-Security-Policy" content="${CSP}">`,
    `<title>${escapeHtml(manifest.title)}</title>`,
    `<style>${STYLE}</style></head><body><canvas id="game" tabindex="0"></canvas>`,
    ...runtimes.map((script) => `<script>${inlineSafe(script)}<\/script>`),
    `<script>window.GAME=${inlineSafe(JSON.stringify(game))};<\/script>`,
    `<script>${inlineSafe(code)}<\/script>`,
    "</body></html>",
    ""
  ].join("\n");
}
async function buildProject(dir, note = "Built") {
  const manifest = await loadManifest(dir);
  const html = await renderHtml(dir, manifest);
  const bytes = Buffer.byteLength(html);
  if (bytes > MAX_ARTIFACT_BYTES) {
    throw new StudioError(`Build is ${(bytes / 1048576).toFixed(1)} MB; the limit is ${MAX_ARTIFACT_BYTES / 1048576} MB. Use smaller assets.`, "TOO_LARGE");
  }
  await writeFileAtomic(paths.artifact(dir), html);
  const result = {
    artifact: paths.artifact(dir),
    buildId: sha256(html).slice(0, 12),
    bytes,
    title: manifest.title,
    builtAt: (/* @__PURE__ */ new Date()).toISOString()
  };
  await recordVersion(dir, result, note);
  await writeState(dir, result);
  return result;
}
export {
  RUNTIMES,
  buildProject,
  readRuntimeScript,
  renderHtml,
  runtimeTag
};
