import { writeFile } from "node:fs/promises";
import { join } from "node:path";

/** Windows cannot spawn extensionless Unix shebang fixtures; use a real Node entry. */
export async function writeNodeCli(directory: string, name: string, source: string) {
  const file = join(directory, name + (process.platform === "win32" ? ".cjs" : ""));
  await writeFile(file, "#!/usr/bin/env node\n" + source.replace(/^#![^\n]*\n/, ""), { mode: 0o700 });
  return file;
}
