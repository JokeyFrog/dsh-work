import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import template from "../vendor/codex/model-template.json" with { type: "json" };
import type { CodexModel, DshCatalogModel } from "./dsh-codex-model.js";

export function codexContextWindow(model: DshCatalogModel) {
  // pi-ai defaults custom DSH models to one million tokens.
  const window = model.contextWindow ?? 1_000_000;
  if (!Number.isSafeInteger(window) || window <= 0) throw Error("DSH 模型的上下文窗口必须是正整数");
  return window;
}

function modelFields(model: DshCatalogModel) {
  const window = codexContextWindow(model);
  return {
    slug: model.model, display_name: model.name ?? model.model,
    context_window: window, max_context_window: window,
    input_modalities: model.inputModalities?.filter(v => v === "text" || v === "image"),
  };
}

export async function writeCodexModelCatalog(selected: CodexModel) {
  const entries = new Map<string, ReturnType<typeof modelFields>>();
  for (const model of await selected.catalogPeers?.() ?? []) entries.set(model.model, modelFields(model));
  const current = modelFields(selected);
  entries.set(current.slug, current);
  const models = Array.from(entries.values(), fields => ({ ...template, ...fields }));
  const dir = await mkdtemp(join(tmpdir(), "dsh-codex-models-"));
  const path = join(dir, "models.json");
  const remove = () => rm(dir, { recursive: true, force: true });
  try {
    await writeFile(path, JSON.stringify({ models }), { mode: 0o600 });
    return {
      path, remove,
      supports: (next: CodexModel) => JSON.stringify(entries.get(next.model)) === JSON.stringify(modelFields(next)),
    };
  } catch (error) {
    await remove();
    throw error;
  }
}
