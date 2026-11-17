import { open } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { imageSize } from "image-size";

/** Read only a path already reported by a native Codex image item; never accept client paths. */
export async function codexMedia(item: any): Promise<{ mimeType: string; data: string } | undefined> {
  const path = item.type === "imageView" ? item.path : item.type === "imageGeneration" && !item.result ? item.savedPath : undefined;
  if (typeof path !== "string" || !isAbsolute(path)) return;
  const handle = await open(path, "r");
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || !stat.size || stat.size > 12 * 1024 * 1024) return;
    const bytes = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) return;
      offset += bytesRead;
    }
    const size = imageSize(bytes);
    if (!["png", "jpg", "gif", "webp"].includes(size.type ?? "") || size.width * size.height > 100_000_000) return;
    return { mimeType: "image/" + (size.type === "jpg" ? "jpeg" : size.type), data: bytes.toString("base64") };
  } finally { await handle.close(); }
}
