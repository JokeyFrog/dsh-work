import { z } from "zod";
import { codexAdvisory } from "./codex-projection-key.js";

const seq = z.number().int().nonnegative().nullable();
const schema = z.object({ skills: seq, compaction: seq });
type FirstOccurrence = z.infer<typeof schema>;

/** Remember the first sequence across the entire conversation, including records outside the loaded page. */
export const codexAdvisoriesProjection = {
  key: "amrCodexAdvisories", stateVersion: 1, stateSchema: schema,
  init: (): FirstOccurrence => ({ skills: null, compaction: null }),
  apply(state: FirstOccurrence, event: any) {
    if (event.type !== "plugin:amr-codex/item" || !event.data.itemId?.startsWith("turn-warning:")) return state;
    for (const entry of event.data.events) {
      if (entry.method !== "amr/warning") continue;
      const kind = codexAdvisory(entry.params);
      if (kind && state[kind] === null) state = { ...state, [kind]: event.seq };
    }
    return state;
  },
  wire: { viewSchema: schema, view: (s: FirstOccurrence) => s, summary: false },
};
