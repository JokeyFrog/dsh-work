import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { privateFiles } from "./helpers/private-files.js";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store, emptyState, migrateState } from "../src/store.js";
import { chatDisplayName } from "../src/chat-display.js";
import type { Chat, Message, InboxItem } from "../src/types.js";

test("v1 migration partitions rules by project, keeps the original backup, and is idempotent", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "project-migrate-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const old = {
    ...emptyState(),
    version: 1,
    assistant: { name: "旧助理" },
    projects: [
      { id: "a", botMessages: [] },
      { id: "b", botMessages: [] },
    ],
    bindings: [
      { projectId: "a", chatId: "one" },
      { projectId: "b", chatId: "two" },
    ],
    policies: [
      {
        id: "rule",
        chatIds: ["one", "two", "orphan"],
        enabled: true,
        autoReply: false,
      },
    ],
  };
  await writeFile(join(root, "state.json"), JSON.stringify(old));
  const privateFile = privateFiles(t), store = new Store(root);
  await store.load();
  assert.equal(store.state.version, 2);
  assert.equal("assistant" in store.state, false);
  assert.equal("policies" in store.state, false);
  assert.deepEqual(
    store.state.projects.map((p) => p.policies[0]!.chatIds),
    [["one"], ["two"]],
  );
  assert.deepEqual(
    JSON.parse(await readFile(join(root, "state-v1-backup.json"), "utf8")),
    old,
  );
  await privateFile(join(root, "state-v1-backup.json"));
  const once = JSON.stringify(store.state);
  await store.load();
  assert.equal(JSON.stringify(store.state), once);
  assert.equal(migrateState(JSON.parse(once)).version, 2);
});
test("private conversation labels show the peer, independent of participant order", () => {
  const chat: Chat = {
    id: "c",
    name: "当前用户,来源用户",
    kind: "direct",
    lastTime: 0,
    latestSeq: 0,
    preview: "",
    unread: 0,
  };
  const inbox: InboxItem[] = [
    {
      chatId: "c",
      messageId: "m",
      seq: 1,
      time: 1,
      senderName: "来源用户",
      preview: "",
      kind: "direct",
    },
  ];
  assert.equal(chatDisplayName(chat, inbox, []), "来源用户");
  assert.equal(
    chatDisplayName({ ...chat, name: "来源用户,当前用户" }, inbox, []),
    "来源用户",
  );
  const own: Message = {
    id: "own",
    chatId: "c",
    seq: 2,
    senderId: "me",
    senderName: "当前用户",
    text: "",
    time: 1,
    own: true,
  };
  assert.equal(chatDisplayName(chat, [], [own]), "来源用户");
  assert.equal(
    chatDisplayName({ ...chat, kind: "group" }, inbox, []),
    chat.name,
  );
});

test("assistant name migration updates only generated names and is idempotent", () => {
  const value = {...emptyState(), projects:[
    {id:"default", name:"旧项目", assistant:{name:"旧项目助理"}},
    {id:"custom", name:"定制项目", assistant:{name:"质量顾问"}},
    {id:"controller", name:"主控 Agent", controller:{}, assistant:{name:"主控 Agent"}},
  ]};
  const state=migrateState(value);
  assert.equal(state.projects[0]!.assistant.name,"旧项目 · 助理");
  assert.equal(state.projects[0]!.assistant.followProjectName,true);
  assert.equal(state.projects[1]!.assistant.name,"质量顾问");
  assert.equal(state.projects[1]!.assistant.followProjectName,false);
  assert.equal(state.projects[2]!.assistant.name,"主控 Agent");
  const before=JSON.stringify(state);
  assert.equal(JSON.stringify(migrateState(state)),before);
});
