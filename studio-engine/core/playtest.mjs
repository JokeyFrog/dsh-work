/* Adapted from MIT-licensed dsh-game-studio; see ../LICENSE and ../README.md. */
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { renderHtml } from "./build.mjs";
import { loadLedger, loadManifest, paths, templateDir } from "./project.mjs";
import { evaluateGameQuality, inspectViewportUiInPage } from "./quality.mjs";
import { StudioError, writeJson } from "./util.mjs";
const RENDERS_CONTRACT = 'Sidebar thumbnails and playtest close-ups of characters drawn in code come from game.js: window.__renderSlots(size) returns { <slot>: "data:image/png;base64,…" } for slots that still hold template art (transparent PNG, size×size, one character centred), and once after load the game posts { source: "dsh-game-studio", type: "renders", renders: __renderSlots(256) } to window.parent. The voxel template builds both from MODELS; the collector template from drawCharacter(g, slot, size), the one function that draws each character for both the game and the close-ups, so a character drawn in code belongs there. A game without them shows the slot files (assets/…) in the sidebar, which is right when you drew the characters into those files.';
const GAME_STATE_CONTRACT = `The playtest autopilot reads window.__gameState(), which must return { phase: "title" | "playing" | "won" | "lost", score, hearts, fps, hero: { x, y }, pickups: [{ x, y }], enemies: [{ x, y }], world: { w, h } } (positions in one world space; add heroOnScreen: false while the hero is out of view). It starts the round with a tap (phone) or Enter (desktop) and steers with the arrow keys. Keep this function when you rewrite game.js. A game not played by steering one hero with the arrow keys (grid, cards, aiming, rhythm, building, management) should also define window.__autoplay(state): during a playtest it is called about 10 times a second with the current __gameState() and makes one sensible move through the game's own functions (a valid swap, the first playable card, a shot at the hoop), so the playtest can play the real loop; players never trigger it, so it needs no rule or menu switch. Without it the autopilot only holds arrow keys toward the nearest pickup. Every keyboard action (steering, jump, dash, skills, cards) must also work by touch on phones: give active skills or jump/dash on-screen touch buttons bound to pointerdown (with stopPropagation), and track virtual joystick / button pointers by pointerId so one thumb can steer while the other taps a skill.`;
const PLAYTEST_PLATFORMS = ["web", "wechat"];
const KEEP_RUNS = 5;
const VIEWPORTS = {
  portrait: { width: 390, height: 844, touch: true },
  landscape: { width: 960, height: 540, touch: false },
  wechatLandscape: { width: 844, height: 390, touch: true }
};
const WX_CAPSULES = {
  portrait: { top: 51, bottom: 83, left: 291, right: 378, width: 87, height: 32 },
  landscape: { top: 12, bottom: 44, left: 745, right: 832, width: 87, height: 32 }
};
const KEYS = { up: "ArrowUp", down: "ArrowDown", left: "ArrowLeft", right: "ArrowRight" };
import { launchBrowser } from "./browser.mjs";
function checkRules(defaults, rules) {
  const unknown = Object.keys(rules).filter((key) => !(key in defaults));
  if (unknown.length > 0) {
    throw new StudioError(
      `Unknown rule${unknown.length > 1 ? "s" : ""} ${unknown.join(", ")}; this game's rules are: ${Object.keys(defaults).join(", ")}` + (unknown.some((key) => /auto|demo|bot|ai|cheat|play/iu.test(key)) ? ". To let the playtest play the game, define window.__autoplay(state) in game.js instead of a rule; it is only called during playtests." : ""),
      "BAD_RULES"
    );
  }
}
async function pruneRuns(dir) {
  const root = paths.playtests(dir);
  const runs = (await readdir(root).catch(() => [])).filter((name) => name.startsWith("run-")).sort();
  for (const old of runs.slice(0, Math.max(0, runs.length - KEEP_RUNS))) {
    await rm(join(root, old), { recursive: true, force: true });
  }
}
function steer(state, stuck) {
  const hero = state.hero;
  if (!hero) return /* @__PURE__ */ new Set();
  const scale = state.world?.size ?? Math.max(state.world?.w ?? 0, state.world?.h ?? 0) ?? 40;
  const avoid = (scale || 40) * 0.1;
  let dx = 0;
  let dy = 0;
  let best;
  for (const p of state.pickups ?? []) {
    if (!best || (p.x - hero.x) ** 2 + (p.y - hero.y) ** 2 < (best.x - hero.x) ** 2 + (best.y - hero.y) ** 2) best = p;
  }
  if (best) {
    const d = Math.hypot(best.x - hero.x, best.y - hero.y) || 1;
    dx = (best.x - hero.x) / d;
    dy = (best.y - hero.y) / d;
  }
  for (const e of state.enemies ?? []) {
    const d = Math.hypot(hero.x - e.x, hero.y - e.y);
    if (d > 0 && d < avoid) {
      dx += (hero.x - e.x) / d * (avoid - d) / avoid * 2;
      dy += (hero.y - e.y) / d * (avoid - d) / avoid * 2;
    }
  }
  if (stuck) [dx, dy] = [-dy, dx];
  const want = /* @__PURE__ */ new Set();
  if (dx > 0.3) want.add("right");
  if (dx < -0.3) want.add("left");
  if (dy > 0.3) want.add("down");
  if (dy < -0.3) want.add("up");
  return want;
}
async function playtest(dir, options = {}) {
  const platform = options.platform ?? "web";
  if (!PLAYTEST_PLATFORMS.includes(platform)) {
    throw new StudioError(`Unknown playtest platform "${platform}". Available: ${PLAYTEST_PLATFORMS.join(", ")}`, "BAD_PLATFORM");
  }
  const seconds = Math.min(60, Math.max(1, Math.round(options.seconds ?? 15)));
  const manifest = await loadManifest(dir);
  const rules = options.rules ?? {};
  checkRules(manifest.rules ?? {}, rules);
  const html = await renderHtml(dir, { ...manifest, rules: { ...manifest.rules, ...rules } });
  const current = Object.keys(rules).length > 0 ? await renderHtml(dir, manifest) : html;
  const built = await readFile(paths.artifact(dir), "utf8").catch(() => "");
  await mkdir(paths.playtests(dir), { recursive: true });
  await pruneRuns(dir);
  const runDir = join(paths.playtests(dir), `run-${(/* @__PURE__ */ new Date()).toISOString().replace(/[:.]/gu, "-")}`);
  await mkdir(runDir, { recursive: true });
  const gameFile = join(runDir, "game.html");
  await writeFile(gameFile, html);
  const landscape = options.portrait === void 0 ? manifest.orientation === "landscape" : options.portrait === false;
  const viewport = platform === "wechat" ? landscape ? VIEWPORTS.wechatLandscape : VIEWPORTS.portrait : landscape ? VIEWPORTS.landscape : VIEWPORTS.portrait;
  const capsuleRect = platform === "wechat" ? landscape ? WX_CAPSULES.landscape : WX_CAPSULES.portrait : void 0;
  const report = {
    runDir,
    browser: "",
    platform,
    viewport,
    ...capsuleRect ? { capsuleRect } : {},
    rules,
    phases: [],
    finalPhase: "",
    bestScore: 0,
    heroOffScreen: 0,
    errors: [],
    requests: [],
    shots: [],
    renders: [],
    fileSlots: [],
    notes: [],
    charactersOnly: options.charactersOnly === true,
    buildCurrent: built === current,
    drawsInCode: (manifest.runtime ?? []).length > 0 && (await templateSlots(dir, manifest)).length > 0,
    templateSlots: await templateSlots(dir, manifest),
    untouched: false,
    autoplay: "arrows"
  };
  report.untouched = Object.values(manifest.slots).filter((spec) => spec.transparent).length === report.templateSlots.length && await readFile(paths.code(dir), "utf8").catch(() => "") === await readFile(join(templateDir(manifest.template), "game.js"), "utf8").catch(() => null);
  if (options.signal?.aborted) throw new StudioError("Playtest was cancelled", "CANCELLED");
  const { browser, name } = await launchBrowser();
  report.browser = name;
  const onAbort = () => {
    void browser.close().catch(() => {
    });
  };
  options.signal?.addEventListener("abort", onAbort, { once: true });
  try {
    const context = await browser.newContext({
      offline: true,
      serviceWorkers: "block",
      acceptDownloads: false,
      viewport: { width: viewport.width, height: viewport.height },
      hasTouch: viewport.touch,
      isMobile: viewport.touch,
      // Phone screenshots at 2× pixels so small UI text (cards, scores, menus) can be read without cropping;
      // real phones render at 2-3× anyway. The 960-wide landscape view is readable at 1×.
      deviceScaleFactor: options.scale ?? (viewport.touch ? 1.25 : 1)
    });
    if (platform === "wechat" && capsuleRect) {
      await context.addInitScript(({ vw, vh, cap }) => {
        const storage = /* @__PURE__ */ new Map();
        const safeArea = {
          top: cap.top,
          bottom: vh - (vh > vw ? 34 : 21),
          left: 0,
          right: vw,
          width: vw,
          height: vh - cap.top - (vh > vw ? 34 : 21),
          capsule: { ...cap },
          topHudY: cap.bottom + 8
        };
        window.__wxSafeArea = safeArea;
        window.__wxWebglContexts = 0;
        window.__inRenderSlots = false;
        const origGetCtx = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function(type, attrs) {
          const ctx = origGetCtx.call(this, type, attrs);
          if (ctx && (type === "webgl" || type === "webgl2") && !window.__inRenderSlots) {
            if (!this.__countedWxGl) {
              ;
              this.__countedWxGl = true;
              window.__wxWebglContexts = (window.__wxWebglContexts || 0) + 1;
            }
          }
          return ctx;
        };
        const winInfo = {
          windowWidth: vw,
          windowHeight: vh,
          screenWidth: vw,
          screenHeight: vh,
          pixelRatio: 2,
          statusBarHeight: vh > vw ? 47 : 0,
          safeArea: { top: safeArea.top, bottom: safeArea.bottom, left: 0, right: vw, width: vw, height: safeArea.height }
        };
        window.wx = {
          getWindowInfo: () => ({ ...winInfo }),
          getSystemInfoSync: () => ({ ...winInfo, platform: "devtools", brand: "iPhone", model: "iPhone 15" }),
          getDeviceInfo: () => ({ platform: "devtools", brand: "iPhone", model: "iPhone 15" }),
          getMenuButtonBoundingClientRect: () => ({ ...cap }),
          getStorageSync: (k) => storage.get(String(k)) ?? "",
          setStorageSync: (k, v) => {
            storage.set(String(k), String(v));
          },
          removeStorageSync: (k) => {
            storage.delete(String(k));
          },
          clearStorageSync: () => {
            storage.clear();
          },
          vibrateShort: () => {
          },
          vibrateLong: () => {
          },
          showToast: () => {
          },
          showModal: () => {
          },
          setInnerAudioOption: () => {
          },
          onAudioInterruptionEnd: () => {
          },
          showShareMenu: () => {
          },
          onShareAppMessage: () => {
          },
          onShareTimeline: () => {
          },
          shareAppMessage: () => {
          },
          setUserCloudStorage: (opts) => {
            try { opts?.success?.({}); } catch {}
          },
          createInnerAudioContext: () => ({
            src: "",
            loop: false,
            autoplay: false,
            volume: 1,
            play() {
            },
            pause() {
            },
            stop() {
            },
            seek() {
            },
            destroy() {
            },
            onCanplay() {
            },
            onEnded() {
            },
            onError() {
            }
          }),
          createRewardedVideoAd: () => {
            let onCloseCb = null;
            return {
              load: () => Promise.resolve(),
              show: () => {
                setTimeout(() => {
                  onCloseCb?.({ isEnded: true });
                }, 30);
                return Promise.resolve();
              },
              onLoad: () => {
              },
              offLoad: () => {
              },
              onError: () => {
              },
              offError: () => {
              },
              onClose: (fn) => {
                onCloseCb = fn;
              },
              offClose: () => {
                onCloseCb = null;
              }
            };
          }
        };
        let gameVal;
        Object.defineProperty(window, "GAME", {
          configurable: true,
          get() {
            return gameVal;
          },
          set(next) {
            if (next && typeof next === "object") {
              next.isWeChatMiniGame = true;
              next.safeArea = safeArea;
            }
            gameVal = next;
          }
        });
        document.addEventListener("DOMContentLoaded", () => {
          const pill = document.createElement("div");
          pill.id = "__dsh-wx-capsule-overlay";
          pill.style.cssText = `position:fixed;left:${cap.left}px;top:${cap.top}px;width:${cap.width}px;height:${cap.height}px;border-radius:16px;background:rgba(0,0,0,0.58);border:0.5px solid rgba(255,255,255,0.28);display:flex;align-items:center;justify-content:space-around;box-sizing:border-box;padding:0 8px;pointer-events:none;z-index:2147483647;color:#fff;font:700 13px/1 -apple-system,sans-serif;`;
          pill.innerHTML = '<span style="letter-spacing:1.5px">•••</span><span style="width:1px;height:16px;background:rgba(255,255,255,0.25)"></span><span style="font-size:15px">◎</span>';
          (document.body || document.documentElement).appendChild(pill);
        });
      }, { vw: viewport.width, vh: viewport.height, cap: capsuleRect });
    }
    await context.route("**/*", (route) => {
      const u = route.request().url();
      return u === pathToFileURL(gameFile).href || u.startsWith("data:") || u.startsWith("blob:") ? route.continue() : route.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15e3);
    const fileUrl = pathToFileURL(gameFile).href;
    page.on("console", (message) => {
      if (message.type() === "error") report.errors.push(message.text().slice(0, 300));
    });
    page.on("pageerror", (error) => {
      report.errors.push(String(error.message ?? error).slice(0, 300));
    });
    page.on("request", (request) => {
      const url = request.url();
      if (url !== fileUrl && !url.startsWith("data:") && !url.startsWith("blob:")) report.requests.push(url.slice(0, 200));
    });
    const started = Date.now();
    const shot = async (shotName) => {
      const file = join(runDir, `${shotName}.jpg`);
      await page.screenshot({ path: file, type: "jpeg", quality: 68 });
      report.shots.push({ name: shotName, file, mediaType: "image/jpeg" });
    };
    const read = async () => {
      const state2 = await page.evaluate("window.__gameState()");
      const last2 = report.phases.at(-1);
      if (!last2 || last2.phase !== state2.phase) report.phases.push({ phase: state2.phase, at: Math.round((Date.now() - started) / 100) / 10 });
      report.bestScore = Math.max(report.bestScore, Number(state2.score) || 0);
      if (state2.heroOnScreen === false) report.heroOffScreen += 1;
      return state2;
    };
    await page.goto(fileUrl);
    try {
      await page.waitForFunction('typeof window.__gameState === "function"', void 0, { timeout: 1e4 });
    } catch {
      report.notes.push("The game never exposed window.__gameState(); the autopilot could not play it.");
      await shot("title");
      report.finalPhase = "unknown";
      return report;
    }
    await page.waitForTimeout(report.charactersOnly ? 300 : 800);
    await read();
    if (!report.charactersOnly) {
      report.uiAudit = {
        title: await page.evaluate(inspectViewportUiInPage, { vw: viewport.width, vh: viewport.height, cap: capsuleRect }).catch(() => null),
        playing: null,
      };
      await shot("title");
    }
    const size = report.charactersOnly ? 384 : 256;
    const renders = await page.evaluate(`(() => {
      window.__inRenderSlots = true
      try { return typeof window.__renderSlots === 'function' ? window.__renderSlots(${size}) : null }
      finally { window.__inRenderSlots = false }
    })()`).catch((error) => {
      report.errors.push(`__renderSlots failed: ${error.message.slice(0, 200)}`);
      return null;
    });
    if (renders && Object.keys(renders).length > 0) {
      await mkdir(paths.renders(dir), { recursive: true });
      for (const [slot, url] of Object.entries(renders)) {
        if (!Object.hasOwn(manifest.slots, slot) || typeof url !== "string" || !url.startsWith("data:image/png;base64,")) continue;
        const png = Buffer.from(url.slice(url.indexOf(",") + 1), "base64");
        await writeFile(join(paths.renders(dir), `${slot}.png`), png);
        report.renders.push(slot);
        if (report.charactersOnly) {
          const file = join(runDir, `${slot}.png`);
          await writeFile(file, png);
          report.shots.push({ name: slot, file, mediaType: "image/png" });
        }
      }
    }
    if (report.charactersOnly) {
      for (const [slot, spec] of Object.entries(manifest.slots)) {
        if (report.renders.includes(slot)) continue;
        const data = await readFile(join(dir, spec.file)).catch(() => void 0);
        const mime = FILE_TYPES[extname(spec.file).toLowerCase()];
        if (data === void 0 || mime === void 0) continue;
        const png = await page.evaluate(`(async ([url, size]) => {
          const image = new Image(); image.src = url; await image.decode()
          const canvas = document.createElement('canvas'); canvas.width = size; canvas.height = size
          const ar = (image.naturalWidth || size) / (image.naturalHeight || size)
          const w = ar >= 1 ? size : size * ar, h = ar >= 1 ? size / ar : size
          canvas.getContext('2d').drawImage(image, (size - w) / 2, (size - h) / 2, w, h)
          return canvas.toDataURL('image/png')
        })(${JSON.stringify([`data:${mime};base64,${data.toString("base64")}`, size])})`).catch(() => null);
        if (typeof png !== "string" || !png.startsWith("data:image/png;base64,")) continue;
        const file = join(runDir, `${slot}.png`);
        await writeFile(file, Buffer.from(png.slice(png.indexOf(",") + 1), "base64"));
        report.shots.push({ name: slot, file, mediaType: "image/png" });
        report.fileSlots.push(slot);
      }
      if (report.renders.length === 0 && report.fileSlots.length === 0) {
        throw new StudioError(
          report.errors.length > 0 ? `The game's window.__renderSlots failed: ${report.errors.at(-1)}` : "Could not draw any character close-up: window.__renderSlots returned nothing and no slot file could be shown.",
          "NO_RENDERS"
        );
      }
      report.finalPhase = "title";
      return report;
    }
    if (renders && Object.keys(renders).length > 0) {
      const sheet = await page.evaluate(`(async renders => {
        const slots = Object.keys(renders)
        const canvas = document.createElement('canvas')
        canvas.width = 256 * slots.length; canvas.height = 284
        const g = canvas.getContext('2d')
        g.fillStyle = '#2b2f3a'; g.fillRect(0, 0, canvas.width, canvas.height)
        for (let i = 0; i < slots.length; i++) {
          const image = new Image(); image.src = renders[slots[i]]; await image.decode()
          g.drawImage(image, i * 256, 0, 256, 256)
          g.fillStyle = '#e8ecf4'; g.font = '16px sans-serif'; g.textAlign = 'center'
          g.fillText(slots[i], i * 256 + 128, 276)
        }
        return canvas.toDataURL('image/png')
      })(${JSON.stringify(renders)})`);
      const file = join(runDir, "characters.png");
      await writeFile(file, Buffer.from(sheet.slice(sheet.indexOf(",") + 1), "base64"));
      report.shots.push({ name: "characters", file, mediaType: "image/png" });
    }
    if (viewport.touch) await page.touchscreen.tap(viewport.width / 2, viewport.height / 2);
    else await page.keyboard.press("Enter");
    await page.waitForTimeout(300);
    let state = await read();
    if (state.phase === "title") {
      await page.keyboard.press("Enter");
      await page.waitForTimeout(300);
      state = await read();
      if (state.phase === "title") report.notes.push(viewport.touch ? "A tap did not start the game; a key press was needed or nothing started it." : "Enter did not start the game.");
    }
    const selfPlay = await page.evaluate('typeof window.__autoplay === "function"').catch(() => false) === true;
    if (selfPlay) report.autoplay = "game";
    let selfPlayBroken = false;
    const held = /* @__PURE__ */ new Set();
    const fps = [];
    let last = state.hero;
    let still = 0;
    let midTaken = false;
    const roundDuration = Number(rules.duration ?? manifest.rules?.duration ?? NaN);
    const playStarted = Date.now();
    const deadline = playStarted + seconds * 1e3;
    while (Date.now() < deadline) {
      state = await read();
      if (state.phase !== "playing") break;
      if (typeof state.fps === "number" && Date.now() - started > 1500) fps.push(state.fps);
      if (selfPlay) {
        if (!selfPlayBroken) {
          await page.evaluate("window.__autoplay(window.__gameState())").catch((error) => {
            selfPlayBroken = true;
            report.errors.push(`window.__autoplay failed: ${error.message.slice(0, 200)}`);
          });
        }
      } else {
        const moved = last && state.hero ? Math.hypot(state.hero.x - last.x, state.hero.y - last.y) : 1;
        still = held.size > 0 && moved < 1e-3 * (state.world?.size ?? state.world?.w ?? 40) ? still + 1 : 0;
        last = state.hero;
        const want = steer(state, still >= 4);
        for (const key of held) if (!want.has(key)) {
          await page.keyboard.up(KEYS[key]);
          held.delete(key);
        }
        for (const key of want) if (!held.has(key)) {
          await page.keyboard.down(KEYS[key]);
          held.add(key);
        }
      }
      const elapsedMs = typeof state.time === "number" && Number.isFinite(roundDuration) && roundDuration > 0 ? (roundDuration - state.time) * 1e3 : Date.now() - playStarted;
      if (!midTaken && elapsedMs > seconds * 500) {
        if (report.uiAudit) {
          report.uiAudit.playing = await page.evaluate(inspectViewportUiInPage, { vw: viewport.width, vh: viewport.height, cap: capsuleRect }).catch(() => null);
        }
        await shot("mid");
        midTaken = true;
      }
      await page.waitForTimeout(100);
    }
    for (const key of held) await page.keyboard.up(KEYS[key]);
    if (!midTaken && report.phases.some((p) => p.phase === "playing")) report.notes.push("The round ended before the midpoint screenshot.");
    if (state.phase === "won" || state.phase === "lost") await page.waitForTimeout(700);
    state = await read();
    await shot("end");
    if (platform === "wechat") {
      const glContexts = await page.evaluate("Number(window.__wxWebglContexts || 0)").catch(() => 0);
      if (glContexts > 1) {
        report.notes.push(
          `WeChat Mini Game warning: the game created ${glContexts} active WebGL contexts; real iOS/Android WeChat supports only 1 WebGL context on screenCanvas.`
        );
      }
    }
    report.finalPhase = state.phase;
    if (typeof state.hearts === "number") report.hearts = state.hearts;
    if (fps.length > 0) report.fps = { min: Math.min(...fps), avg: Math.round(fps.reduce((a, b) => a + b, 0) / fps.length) };
    if (state.phase === "playing") report.notes.push(`Still playing after ${seconds}s; pass rules such as {"duration": 3} to reach the end screen quickly.`);
    if (report.uiAudit && !report.uiAudit.playing && report.phases.some((p) => p.phase === "playing")) {
      report.uiAudit.playing = await page.evaluate(inspectViewportUiInPage, { vw: viewport.width, vh: viewport.height, cap: capsuleRect }).catch(() => null);
    }
    const cover = report.shots.find((item) => item.name === "mid") ?? report.shots.find((item) => item.name === "title");
    if (cover) await copyFile(cover.file, paths.cover(dir)).catch(() => {
    });
    report.passed = !report.errors.length && !report.requests.length && report.phases.some((p) => p.phase === "playing");
    report.quality = await evaluateGameQuality({ dir, manifest, playtestReport: report });
    report.reportPath = join(runDir, "report.json");
    await writeJson(report.reportPath, report);
    return report;
  } catch (error) {
    if (options.signal?.aborted) throw new StudioError("Playtest was cancelled", "CANCELLED");
    throw error;
  } finally {
    options.signal?.removeEventListener("abort", onAbort);
    await browser.close().catch(() => {
    });
  }
}
const FILE_TYPES = { ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp" };
async function templateSlots(dir, manifest) {
  try {
    return Object.values((await loadLedger(dir)).assets).filter((record) => record?.source === "template" && manifest.slots[record.slot]?.transparent === true).map((record) => record.slot);
  } catch {
    return [];
  }
}
export {
  GAME_STATE_CONTRACT,
  PLAYTEST_PLATFORMS,
  RENDERS_CONTRACT,
  playtest
};
