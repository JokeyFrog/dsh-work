/* Adapted from MIT-licensed dsh-game-studio; see ../LICENSE and ../README.md. */
import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
class StudioError extends Error {
  code;
  constructor(message, code = "STUDIO_ERROR") {
    super(message);
    this.name = "StudioError";
    this.code = code;
  }
}
async function readJson(path) {
  let raw;
  try {
    raw = await readFile(path, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") throw new StudioError(`File not found: ${path}`, "NOT_FOUND");
    throw error;
  }
  try {
    return JSON.parse(raw);
  } catch {
    throw new StudioError(`Invalid JSON in ${path}`, "BAD_JSON");
  }
}
async function writeFileAtomic(path, data) {
  await mkdir(dirname(path), { recursive: true });
  const temp = `${path}.${randomBytes(4).toString("hex")}.tmp`;
  await writeFile(temp, data);
  await rename(temp, path);
}
async function writeJson(path, value) {
  await writeFileAtomic(path, `${JSON.stringify(value, void 0, 2)}
`);
}
function sha256(data) {
  return createHash("sha256").update(data).digest("hex");
}
function mimeOf(path) {
  const lower = path.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".svg")) return "image/svg+xml";
  throw new StudioError(`Unsupported asset type: ${path} (use png, jpg, webp or svg)`, "BAD_ASSET");
}
export {
  StudioError,
  mimeOf,
  readJson,
  sha256,
  writeFileAtomic,
  writeJson
};
