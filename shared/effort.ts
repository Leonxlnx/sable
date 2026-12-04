/**
 * The effort a chat runs at when nobody chose one (the owner, 4 Dec: "wieso alles auf default
 * thinking, sollte nicht passieren, wenn dann high"). A model with levels runs at High, or at the
 * highest level it offers below High; the agent's own default ("Default", Codex's medium) is never
 * what a new chat gets by itself. It is a default, not a forced value: the person's pick (in the
 * chat, on home, remembered per model, Settings › Models) always wins. One rule for the bridge, which
 * gives a chat its effort and tells the agent, and for the window, which shows it.
 */
import type { Effort, ModelInfo } from './protocol';

/** Every level, lowest first. */
const ORDER: readonly Effort[] = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'];

/** The level a chat starts at when nobody chose one. */
export const DEFAULT_LEVEL: Effort = 'high';

/** The default level among a model's levels: High, else the highest offered below it, else its lowest. None without levels. */
export function defaultLevel(efforts: readonly Effort[] | undefined): Effort | undefined {
  if (!efforts?.length) return undefined;
  if (efforts.includes(DEFAULT_LEVEL)) return DEFAULT_LEVEL;
  const top = ORDER.indexOf(DEFAULT_LEVEL);
  const below = efforts.filter((e) => ORDER.indexOf(e) >= 0 && ORDER.indexOf(e) < top).sort((a, b) => ORDER.indexOf(b) - ORDER.indexOf(a));
  return below[0] ?? efforts[0];
}

/** The effort a chat on `model` runs at: the chosen one where the model offers it, else its default level. None for a model without levels. */
export function levelFor(chosen: Effort | undefined, model: Pick<ModelInfo, 'efforts'> | undefined): Effort | undefined {
  if (!model?.efforts?.length) return undefined;
  return chosen && model.efforts.includes(chosen) ? chosen : defaultLevel(model.efforts);
}

/**
 * The listed model a chat's model id stands for, as the bridge knows it: the exact id, the model an
 * alias runs (`resolved`), and for no model or the agent's `default` the model it lists as default.
 */
export function listedModel(models: readonly ModelInfo[] | undefined, id: string | undefined): ModelInfo | undefined {
  if (!models?.length) return undefined;
  const want = id?.trim();
  if (want && want !== 'default') return models.find((m) => m.id === want) ?? models.find((m) => m.resolved === want);
  return models.find((m) => m.id === 'default') ?? models.find((m) => m.isDefault) ?? models[0];
}
