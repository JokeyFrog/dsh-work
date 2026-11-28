import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { generateStudioWithCodex } from "../src/codex-studio-generation.js";
import type { CodexHarnessInput } from "../src/codex-harness.js";

const assistant = { name: "fixture", path: "/fixture", provider: "responses", model: "image-model" };
const ctx = {
  llm: {
    listConfigurableProviders: () => [{ provider: "responses", settingsNs: "models", settingsPath: ["responses"] }],
    resolveCallConfig: async (value: unknown) => value,
    resolveModelInfo: async () => ({ context: { contextWindow: 950000 }, inputModalities: ["text", "image"] }),
  },
  settings: { describe: () => [{ ns: "models", value: { responses: { api: "openai-responses", baseURL: "https://example.test/v1", apiKeyEnv: "TEST_KEY" } } }] },
  credentials: { resolve: async () => ({ value: "fixture-secret" }) },
};

test("studio images use the DSH model through the shared native runner and a restricted work directory", async t => {
  const root = await mkdtemp(join(tmpdir(), "codex-studio-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const image = Buffer.from("image fixture");
  let request!: CodexHarnessInput;
  const runner = { async start(value: CodexHarnessInput) {
    request = value;
    await writeFile(join(root, "image.png"), image);
    await value.finished({ state: "done" });
    return Object.assign(() => {}, { threadId: "fixture", settled: Promise.resolve(), steer: async () => {} });
  } };
  const result = await generateStudioWithCodex(ctx, runner, root, assistant, { workDir: root, prompt: "a sprite", transparent: true, referenceFile: "reference.png" });
  assert.deepEqual(Buffer.from(result.image), image);
  assert.equal(request.model.baseURL, "https://example.test/v1");
  assert.equal(request.model.headers.Authorization, "Bearer fixture-secret");
  assert.deepEqual(request.policy, { sandbox: "workspace-write", approvalPolicy: "never", writableRoots: [root] });
  assert.match(request.prompt, /reference\.png/);
  assert.equal(request.cwd, root);
});

test("studio images reject failed turns and symbolic-link output", async t => {
  const root = await mkdtemp(join(tmpdir(), "codex-studio-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, "outside.png"), "fixture");
  await symlink(join(root, "outside.png"), join(root, "image.png"));
  const runner = (state: "done" | "failed") => ({ async start(value: CodexHarnessInput) {
    await value.finished({ state, ...(state === "failed" ? { error: "model failed" } : {}) });
    return Object.assign(() => {}, { threadId: "fixture", settled: Promise.resolve(), steer: async () => {} });
  } });
  const input = { workDir: root, prompt: "sprite", transparent: true };
  await assert.rejects(generateStudioWithCodex(ctx, runner("failed"), root, assistant, input), /model failed/);
  await assert.rejects(generateStudioWithCodex(ctx, runner("done"), root, assistant, input), /image\.png/);
});
