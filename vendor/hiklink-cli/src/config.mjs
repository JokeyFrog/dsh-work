import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export const NETWORKS = {
  blue: "https://hiklink-blue.hikvision.com/hiklinkcliapi",
  red: "https://hiklink-red.hikvision.com/hiklinkcliapi",
  "test-blue": "https://hiklink-test-blue.hikvision.com/hiklinkcliapi",
  "test-red": "https://hiklink-test-red.hikvision.com/hiklinkcliapi",
  moa: "https://moa.hikvision.com/hiklinkcliapi",
  "moa-test": "https://moa1-test.hikvision.com/hiklinkcliapi",
};

const configDir = () =>
  process.env.HIKLINK_CONFIG_DIR || path.join(os.homedir(), ".hiklink-cli");

export const configPath = () => path.join(configDir(), "config.json");

export async function loadConfig() {
  try {
    const parsed = JSON.parse(await readFile(configPath(), "utf8"));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (error) {
    if (error && error.code === "ENOENT") return {};
    throw error;
  }
}

export async function saveConfig(config) {
  const dir = configDir();
  await mkdir(dir, { recursive: true });
  const file = configPath();
  await writeFile(file, `${JSON.stringify(config, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  await chmod(file, 0o600).catch(() => {});
  return file;
}

export function resolveBaseUrl(config, flags) {
  if (flags["base-url"]) return String(flags["base-url"]);
  if (process.env.HIKLINKCLI_BASE_URL) return process.env.HIKLINKCLI_BASE_URL;
  const network = flags.network || config.network || "blue";
  const known = NETWORKS[network];
  if (!known) {
    throw new Error(
      `未知网络 ${network}。可选：${Object.keys(NETWORKS).join(", ")}，或传 --base-url`,
    );
  }
  return known;
}

export function resolveHikkeBaseUrl(config, flags) {
  return (
    flags["hikke-base-url"] ||
    config.hikkeBaseUrl ||
    process.env.HIKLINK_HIKKE_BASE_URL ||
    "https://hikke.hikvision.com.cn"
  );
}
