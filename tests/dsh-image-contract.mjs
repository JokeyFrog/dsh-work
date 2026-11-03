// Run with the installed DSH Electron binary in Node mode; no live profile or model requests.
import assert from "node:assert/strict";
import { readFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { createRequire } from "node:module";

const sdk = process.argv[2] ?? "/Applications/DeepSeek Harness.app/Contents/Resources/app.asar/dsh/node_modules";
// Electron Node mode extracts packed .node files to a temporary directory, away
// from their sibling dylibs. Use the application's existing unpacked binary for
// this isolated contract harness; never modify the installation or live profile.
if (process.env.DSH_TEST_UNPACKED_NATIVE === "1") {
  const require = createRequire(import.meta.url);
  const relative = "@img/sharp-darwin-arm64/lib/sharp-darwin-arm64-0.35.5.node";
  const logical = join(sdk, relative);
  const native = join(sdk.replace("app.asar/", "app.asar.unpacked/"), relative);
  require.cache[logical] = { exports: require(native) };
}
const load = name => import(pathToFileURL(join(sdk, name, "lib/index.js")));
const { Context } = await load("@deepseek-ai/cordis");
const { LocalAttachmentStore } = await load("@deepseek-ai/dsh-attachment-local");
const { contentHasImage, projectImagesForTextModel } = await load("@deepseek-ai/dsh-llm");
await mkdir(".runtime", { recursive: true });
const root = await mkdtemp(resolve(".runtime/controller-image-contract-"));
try {
  const outfile = join(root, "host.mjs");
  await build({ entryPoints: ["src/dsh.ts"], outfile, bundle: true, platform: "node", format: "esm", packages: "external" });
  const { DshHost } = await import(pathToFileURL(outfile));
  const attachments = new LocalAttachmentStore(new Context(), { dshHome: root });
  const bytes = await readFile("assets/bot-avatars/2.png");
  let submitted = false;
  const host = new DshHost({ on: () => {}, attachments, llm: {
    resolveModelInfo: async () => ({ inputModalities: ["text", "image"] }),
    stream: async function* (input) {
      submitted = true;
      const content = input.messages[0].content;
      assert.ok(contentHasImage(content));
      assert.deepEqual(input.tools, []);
      const ref = content[1].attachment;
      assert.match(ref.attachmentId, /^sha256:/);
      const stored = await attachments.readImage(ref, input.signal);
      assert.ok(stored.data.byteLength > 0);
      const request = await attachments.readImageRequest(ref, { width: ref.width, height: ref.height, maxBytes: ref.bytes }, input.signal);
      assert.ok(request.data.byteLength > 0);
      assert.ok(request.mediaType.startsWith("image/"));
      assert.equal(contentHasImage(projectImagesForTextModel(input.messages)[0].content), false);
      yield { type: "text-delta", text: '{"state":"read","detail":"synthetic provider receipt"}' };
      yield { type: "finish", reason: { kind: "stop" } };
    },
  } }, root, resolve("."));
  const assistant = { provider: "fixture", model: "vision", name: "fixture", workspaceId: "fixture", path: root };
  assert.equal((await host.readImage(assistant, { bytes, mime: "image/png", name: "fixture.png" }, "same-chat context", new AbortController().signal)).state, "read");
  assert.ok(submitted);
  await assert.rejects(host.readImage(assistant, { bytes: Buffer.from("corrupt"), mime: "image/png", name: "bad.png" }, "{}", new AbortController().signal));
  console.log("PASS: installed DSH image admission, decoding, normalized reference, request bytes, corrupt image rejection; model stream mocked");
} finally {
  await rm(root, { recursive: true, force: true });
}
