import test from "node:test";
import assert from "node:assert/strict";
import { WonderCastDriver } from "../src/wondercast.js";
import { join } from "node:path";
import { existsSync } from "node:fs";

test("WonderCastDriver detects OS executable and can import package", async () => {
  const packageRoot = join(import.meta.dirname, "..");
  const cast = new WonderCastDriver(packageRoot);
  assert.equal(cast.isConnected, false);

  const detected = cast.detectExecutable();
  console.log("Detected executable for current platform:", detected);
  assert.ok(detected !== null, "Should detect current platform wondercast binary");

  cast.stop();
});

test("WonderCastDriver handles missing package error cleanly", async () => {
  const emptyRoot = join(import.meta.dirname, "fixtures", "nonexistent");
  const cast = new WonderCastDriver(emptyRoot);
  await assert.rejects(
    async () => {
      await cast.ensureStarted({ userName: "tester", shortName: "tester" });
    },
    /MISSING_PACKAGE/
  );
  cast.stop();
});
