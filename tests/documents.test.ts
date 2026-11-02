import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listDocuments, documentSpaces } from "../src/documents.js";
import { BotClient } from "../src/bots.js";
import { Cloud } from "../src/cloud.js";
import { IntegrationError } from "../src/hiklink.js";

test("space pagination keeps both independent streams and shortcut target IDs", async () => {
  const calls: string[][] = [],
    registered: any[] = [];
  const w: any = {
    s: { account: { username: "owner" } },
    cli: {},
    bots: {
      documentCommand: async (owner: string, _cli: any, args: string[]) => {
        assert.equal(owner, "owner");
        calls.push(args);
        return {
          data: {
            nodes: args[1]!.endsWith("folders")
              ? [
                  {
                    type: "FOLDER",
                    token: "shortcut",
                    nodeToken: "real-folder",
                    name: "目录",
                  },
                ]
              : Array.from({ length: 30 }, (_, i) => ({
                  type: "WORD",
                  token: "file" + i,
                  name: "文档",
                })),
          },
        };
      },
    },
    files: {
      register: (owner: string, item: any) => registered.push({ owner, item }),
    },
  };
  const result = await listDocuments(w, {
    space: "received",
    folder: "",
    query: "",
    page: 2,
  });
  assert.equal(result.hasMore, true);
  assert.equal(result.items.length, 31);
  assert.equal(result.items[0].folderToken, "real-folder");
  assert.equal(registered.length, 30);
  assert.deepEqual(
    calls.map((x) => x[1]),
    ["received-folders", "received-files"],
  );
  assert(calls.every((x) => x.includes("2")));
});

test("all spaces use verified commands; trash does not enable file downloads", async () => {
  const calls: string[] = [],
    registered: any[] = [];
  const w: any = {
    s: { account: { username: "owner" } },
    cli: {},
    bots: {
      documentCommand: async (_owner: string, _cli: any, args: string[]) => {
        calls.push(args[1]!);
        return {
          data: { nodes: [{ type: "PDF", token: "doc", name: "a.pdf" }] },
        };
      },
    },
    files: { register: (_owner: string, item: any) => registered.push(item) },
  };
  for (const space of documentSpaces) {
    const r = await listDocuments(w, { space, folder: "", query: "", page: 1 });
    assert.equal(r.hasMore, false);
    if (space === "trash") assert.equal(r.items[0].attachment, undefined);
  }
  assert.deepEqual(calls, [
    "my-folders",
    "my-files",
    "shared-folders",
    "shared-files",
    "received-folders",
    "received-files",
    "favorites",
    "trash",
  ]);
  assert.equal(registered.length, 7);
});

test("MOA document calls keep credentials off arguments and reject another owner", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "amr-doc-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(
    join(root, "moa-credential.json"),
    JSON.stringify({ username: "owner", token: "private-test-token" }),
  );
  const bots = new BotClient(root, root, new Cloud(root));
  await bots.load();
  let fail = false;
  const cli: any = {
    call: async (args: string[], env: Record<string, string>) => {
      assert(!args.join(" ").includes("private-test-token"));
      assert.equal(env.HIKLINK_TOKEN, "private-test-token");
      assert.equal(env.HIKLINK_AUTH_SCOPE, "moa");
      assert.equal(env.HIKLINK_MOA_USER, "owner");
      assert.equal(args.at(-1), "https://moa.hikvision.com/moarestapi");
      if (fail) throw new IntegrationError("expired", "auth");
      return { data: { nodes: [] } };
    },
  };
  await assert.rejects(
    bots.documentCommand("another", cli, ["doc", "my-files"]),
  );
  await bots.documentCommand("owner", cli, ["doc", "my-files"]);
  fail = true;
  await assert.rejects(bots.documentCommand("owner", cli, ["doc", "my-files"]));
  assert.equal(bots.authenticated("owner"), false);
});
