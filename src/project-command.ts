import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import { commandLaunch } from "./host-platform.js";

const exec = promisify(execFile);

export async function readProjectCommand(cwd: string, cmd: string, args: string[], timeout: number, signal?: AbortSignal) {
  const directories = (process.env.PATH ?? process.env.Path ?? "").split(delimiter)
    .map(dir => dir.replace(/^"(.*)"$/, "$1")).filter(isAbsolute);
  if (process.platform !== "win32") directories.push("/opt/homebrew/bin", "/usr/local/bin", join(homedir(), ".local/bin"));
  const env = { ...process.env, PATH: directories.join(delimiter), GIT_TERMINAL_PROMPT: "0", GH_PROMPT_DISABLED: "1", CI: "1" };
  const launch = await commandLaunch(cmd, { env, cwd });
  const { stdout } = await exec(launch.command, [...launch.args, ...args], {
    cwd, env: launch.env, signal, timeout, maxBuffer: 1024 * 1024, windowsHide: true,
  });
  return stdout;
}
