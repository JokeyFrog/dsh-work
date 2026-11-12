import { useEffect, useState } from "react";
import type { Assistant, Model } from "../src/types.js";

type Choice = Pick<Assistant, "provider" | "model" | "reasoningEffort">;
const key = (provider: string, model: string) => JSON.stringify([provider, model]);

export function useModelChoice(models: Model[], initial?: Choice, label = "模型", reasoningLabel = "思考等级") {
  const [draft, setDraft] = useState<Choice>();
  useEffect(() => { setDraft(undefined); }, [initial?.provider, initial?.model, initial?.reasoningEffort]);
  const choice = draft ?? initial;
  const selectedKey = choice ? key(choice.provider, choice.model) : "";
  const model = models.find(m => key(m.provider, m.id) === selectedKey);
  const reasoning = model?.reasoning;
  const effort = reasoning?.efforts.find(e => e.id === choice?.reasoningEffort);
  const defaultLevel = reasoning?.efforts.find(e => e.id === reasoning.defaultEffort);
  const fields = <>
    <label>{label}
      <select aria-label={label} required value={selectedKey} onChange={e => {
        const next = models.find(m => key(m.provider, m.id) === e.target.value);
        if (next) setDraft({ provider: next.provider, model: next.id });
      }}>
        <option value="" disabled>请选择 DSH 已配置模型</option>
        {choice && !model && <option value={selectedKey} disabled>{choice.model}（暂不可用）</option>}
        {models.map(m => <option key={key(m.provider, m.id)} value={key(m.provider, m.id)}>{m.name} · {m.provider}</option>)}
      </select>
    </label>
    {model && reasoning && reasoning.efforts.length > 0 && <label>{reasoningLabel}
      <select aria-label={reasoningLabel} value={effort?.id ?? ""} onChange={e => setDraft({
        provider: model.provider, model: model.id, reasoningEffort: e.target.value || undefined,
      })}>
        <option value="">跟随 DSH 默认{defaultLevel ? `（${defaultLevel.name}）` : ""}</option>
        {reasoning.efforts.map(level => <option key={level.id} value={level.id}>{level.name}</option>)}
      </select>
    </label>}
  </>;
  return { fields, selection: model && { provider: model.provider, model: model.id, reasoningEffort: effort?.id } };
}
