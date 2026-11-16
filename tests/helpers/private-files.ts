import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";

// Observe the real creation calls, including atomic publication. Windows stat's
// synthetic POSIX bits cannot establish an NTFS ACL; never claim that they do.
export function privateFiles(t: any) {
  const modes = new Map<string, number>();
  const writeFile = fs.writeFile, rename = fs.rename;
  t.mock.method(fs, "writeFile", async (...args: Parameters<typeof writeFile>) => {
    await writeFile(...args);
    const [path, , options] = args;
    if (options && typeof options === "object" && typeof options.mode === "number")
      modes.set(String(path), options.mode);
  });
  t.mock.method(fs, "rename", async (...args: Parameters<typeof rename>) => {
    await rename(...args);
    const [from, to] = args.map(String);
    const mode = modes.get(from!);
    if (mode !== undefined) modes.set(to!, mode);
    modes.delete(from!);
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  return async (path: string) => {
    assert.equal(modes.get(path), 0o600, "the published file was created with private mode");
    const metadata = await fs.stat(path);
    assert.ok(metadata.isFile());
    if (process.platform !== "win32") assert.equal(metadata.mode & 0o777, 0o600);
  };
}
