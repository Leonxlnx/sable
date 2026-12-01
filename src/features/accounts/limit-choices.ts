import type { ModelInfo, RateLimit } from '@shared/protocol';
import { windowForModel, windowModel } from '@shared/limit-windows';

/**
 * The limit card's "Continue with <model>": when the full window is one model's own week and the
 * account's other windows have room, the agent's other models that no full window holds, on the
 * same account, with no move. Pure; the card lists them after the accounts.
 *
 * `window` is the card's window (its label, or the window's id), `limits` the account's windows as
 * known, `models` the agent's models as the model menu lists them, `current` the chat's model.
 */
export function heldModelChoices(limits: readonly RateLimit[] | undefined, window: string | undefined, models: readonly ModelInfo[] | undefined, current: string | undefined, now: number): ModelInfo[] {
  if (!window || !models?.length) return [];
  const list = limits ?? [];
  const live = list.filter((l) => !(l.resetsAt && l.resetsAt <= now));
  const row = list.find((l) => l.label === window || l.id === window);
  // The card names a window of every model (the 5-hour one, the week of all models): another model does not help.
  const named = row ? windowModel(row) : /^weekly\s*·\s*(.+)$/i.exec(window)?.[1]?.trim().toLowerCase();
  if (!named || named === 'all models') return [];
  // Every window that holds every model needs room, or nothing runs on this account.
  if (live.some((l) => !windowModel(l) && l.percent >= 100)) return [];
  const held = (m: ModelInfo) => live.some((l) => !!windowModel(l) && l.percent >= 100 && windowForModel(l, m)) || (!!named && windowForModel({ id: `model_${named}`, label: '', percent: 100 }, m));
  return models.filter((m) => m.id !== current && m.id !== 'default' && !held(m));
}

/**
 * A chat big enough that a move decides what happens to its context (`bigContext` in
 * server/core/move-context.ts: 150k tokens, or 40% of a smaller window).
 */
export function bigChat(tokens: number | undefined, window: number | undefined): boolean {
  const at = window && window > 0 ? Math.min(150_000, Math.round(window * 0.4)) : 150_000;
  return !!tokens && tokens >= at;
}
