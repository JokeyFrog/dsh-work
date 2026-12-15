// Check the installed app-server against the union of supported Codex event names.
import {execFileSync} from "node:child_process";
import {readFileSync, mkdtempSync, rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";

const table = readFileSync(new URL("../src/codex-protocol.generated.ts", import.meta.url), "utf8");
const binaries = process.argv.slice(2);
if (!binaries.length) binaries.push(process.env.AMR_CODEX_BIN || "codex");
for (const cli of binaries) {
  const version = execFileSync(cli, ["--version"], {encoding:"utf8",timeout:10_000}).trim();
  const dir = mkdtempSync(join(tmpdir(),"dsh-work-protocol-"));
  try {
    execFileSync(cli,["app-server","generate-ts","--experimental","--out",dir],{timeout:60_000});
    for (const name of ["ServerRequest","ServerNotification"]) {
      const generated = readFileSync(join(dir, name+".ts"), "utf8");
      const methods = new Set([...generated.matchAll(/"method":\s*"([^"]+)"/g)].map(match=>match[1]));
      const known = table.split("export type " + name + "Method =")[1]?.split(";")[0];
      if (!methods.size || !known) throw Error("Cannot read " + name + " methods");
      const missing = [...methods].filter(m=>!known.includes(JSON.stringify(m)));
      if (missing.length) throw Error(version + " unhandled " + name + " methods " + missing.join(", "));
      console.log(version, name, methods.size);
    }
  } finally { rmSync(dir, {force:true, recursive:true}); }
}
