/* Adapted from MIT-licensed dsh-game-studio; see ../LICENSE and ../README.md. */
import { launchBrowser } from "./browser.mjs";
import { StudioError } from "./util.mjs";
async function rasterizeSvgsToPng(items, signal) {
  const pngs = /* @__PURE__ */ new Map();
  if (items.length === 0) return { pngs };
  let browserHandle;
  try {
    browserHandle = await launchBrowser();
  } catch (err) {
    return { pngs, fallbackReason: err instanceof Error ? err.message : String(err) };
  }
  const onAbort = () => {
    void browserHandle?.browser.close().catch(() => {
    });
  };
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    const page = await browserHandle.browser.newPage({ viewport: { width: 512, height: 512 } });
    await page.context().setOffline(true);
    await page.route("**/*", (route) => route.abort());
    await page.goto("about:blank");
    for (const item of items) {
      if (signal?.aborted) throw new StudioError("WeChat export cancelled", "CANCELLED");
      const dataUrl = `data:image/svg+xml;base64,${item.svgData.toString("base64")}`;
      const outUrl = await page.evaluate(async ([src, w, h]) => {
        const img = new Image();
        img.src = src;
        await img.decode();
        const cv = document.createElement("canvas");
        cv.width = w;
        cv.height = h;
        const g = cv.getContext("2d");
        const iw = img.naturalWidth || w;
        const ih = img.naturalHeight || h;
        const scale = Math.min(w / iw, h / ih);
        const dw = iw * scale;
        const dh = ih * scale;
        g.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
        return cv.toDataURL("image/png");
      }, [dataUrl, item.size[0], item.size[1]]);
      if (typeof outUrl === "string" && outUrl.startsWith("data:image/png;base64,")) {
        pngs.set(item.slot, Buffer.from(outUrl.slice(outUrl.indexOf(",") + 1), "base64"));
      }
    }
    return { pngs };
  } finally {
    signal?.removeEventListener("abort", onAbort);
    await browserHandle.browser.close().catch(() => {
    });
  }
}
export {
  rasterizeSvgsToPng
};
