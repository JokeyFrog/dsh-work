/* Adapted from MIT-licensed dsh-game-studio; see ../LICENSE and ../README.md. */
import { launchBrowser } from "./browser.mjs";
import { StudioError } from "./util.mjs";

async function withOfflinePage(signal, fn) {
  const browserHandle = await launchBrowser();
  const onAbort = () => {
    void browserHandle?.browser.close().catch(() => {});
  };
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    const page = await browserHandle.browser.newPage({ viewport: { width: 512, height: 512 } });
    await page.context().setOffline(true);
    await page.route("**/*", (route) => route.abort());
    await page.goto("about:blank");
    return await fn(page);
  } finally {
    signal?.removeEventListener("abort", onAbort);
    await browserHandle.browser.close().catch(() => {});
  }
}

async function rasterizeSvgsToPng(items, signal) {
  const pngs = /* @__PURE__ */ new Map();
  if (items.length === 0) return { pngs };
  try {
    return await withOfflinePage(signal, async (page) => {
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
    });
  } catch (err) {
    if (err instanceof StudioError && err.code === "CANCELLED") throw err;
    return { pngs, fallbackReason: err instanceof Error ? err.message : String(err) };
  }
}

async function rasterizeImageToPng(bytes, mime = "image/jpeg", signal) {
  const dataUrl = `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`;
  return withOfflinePage(signal, async (page) => {
    if (signal?.aborted) throw new StudioError("图片转码已取消。", "CANCELLED");
    const outUrl = await page.evaluate(async (src) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      const cv = document.createElement("canvas");
      cv.width = img.naturalWidth || 1024;
      cv.height = img.naturalHeight || 1024;
      const g = cv.getContext("2d");
      g.drawImage(img, 0, 0, cv.width, cv.height);
      return cv.toDataURL("image/png");
    }, dataUrl);
    if (typeof outUrl !== "string" || !outUrl.startsWith("data:image/png;base64,")) {
      throw new StudioError("浏览器未能将生成图片转换为 PNG。", "BAD_PNG");
    }
    return new Uint8Array(Buffer.from(outUrl.slice(outUrl.indexOf(",") + 1), "base64"));
  });
}

export {
  rasterizeImageToPng,
  rasterizeSvgsToPng
};
