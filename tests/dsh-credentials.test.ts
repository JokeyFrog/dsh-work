import test from "node:test";
import assert from "node:assert/strict";
import { dshCredentialEntries, dshCredentialKey, unavailableCredentialEntry, type DshCredentialProvider } from "../src/dsh-credential-store.js";

test("native records keep passwords isolated by service and account, and use DSH's key grammar", async () => {
  const records = new Map<string, any>();
  const provider: DshCredentialProvider = {
    readRecord: async key => records.get(key),
    modifyRecord: async (key, mutate) => { const next = await mutate(records.get(key)); if (next) records.set(key, next); return records.get(key); },
    deleteRecord: async key => { records.delete(key); },
  };
  const entries = dshCredentialEntries(provider);
  const entry = entries("oa-service", "account-a");
  assert.match(dshCredentialKey("oa-service", "account-a"), /^[a-z][a-z-]*\/[a-z][a-z-]*$/);
  assert.equal(await entry.getPassword(), null);
  await entry.setPassword("synthetic-secret");
  assert.equal(await entry.getPassword(), "synthetic-secret");
  assert.equal(await entries("ssh-service", "account-a").getPassword(), null);
  assert.equal(await entries("oa-service", "account-b").getPassword(), null);
  await entry.setPassword("updated-secret");
  assert.equal(await entry.getPassword(), "updated-secret");
  assert.equal(await entry.deleteCredential(), true);
  assert.equal(await entry.deletePassword(), false);
});

test("malformed or foreign native records fail without overwriting or leaking their values", async () => {
  let deletes = 0;
  const bad = { kind: "grant" as const, payload: { version: 1, service: "foreign", account: "account", value: "secret-that-must-not-leak" } };
  const entry = dshCredentialEntries({ readRecord: async () => bad,
    modifyRecord: async (_key, mutate) => mutate(bad), deleteRecord: async () => { deletes++; } })("service", "account");
  for (const action of [() => entry.getPassword(), () => entry.setPassword("replacement"), () => entry.deleteCredential()])
    await assert.rejects(action, error => error instanceof Error && error.message === "DSH 凭据记录无效，请重新保存");
  assert.equal(deletes, 0);
  assert.throws(() => unavailableCredentialEntry("service", "account"), /DSH/);
});
