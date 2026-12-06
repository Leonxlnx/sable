import { useMemo } from 'react';
import { DEFAULT_ACCOUNT, type ProviderId, type RateLimit } from '@shared/protocol';
import { windowForModel } from '@shared/limit-windows';
import { modelNameById } from '@/lib/models';
import { useNow } from '@/lib/useNow';
import type { LimitLevel } from '@/state/hooks';
import { accountKey, useStore } from '@/state/store';
import { limitTitle } from './limit-title';
import { resetsText, windowState } from './words';

export { limitTitle };

export { windowModel } from '@shared/limit-windows';

/**
 * Which windows limit which model. A plan has windows for every model (the 5-hour one, the week of
 * all models, Codex's primary and secondary) and windows of one model (Claude's week of Opus or of
 * Fable, a Codex model's own limit). A session is held back only by the first kind and by the
 * window of its own model: another model's window at its cap stops sub-agents on that model, not
 * the chat.
 */

/** Whether a window holds back a model (by its id or its name); a window of every model always does. The bridge's rule (shared/limit-windows.ts). */
export function appliesTo(l: RateLimit, model: { id?: string; name?: string }): boolean {
  return windowForModel(l, model);
}

export interface ModelLimits {
  /** At or near its cap and holding back this model, tightest first. */
  own: RateLimit[];
  /** At or near its cap but another model's: shown, never as this session's level. */
  other: RateLimit[];
  /** This model's level: the windows of every model and its own. */
  level: LimitLevel;
  /** Another model's window is used up. */
  otherCap: boolean;
}

const NEAR = 80;
const live = (l: RateLimit, now: number) => !(l.resetsAt && l.resetsAt <= now);

export function modelLimits(limits: RateLimit[] | undefined, model: { id?: string; name?: string }, now = Date.now()): ModelLimits {
  const own: RateLimit[] = [];
  const other: RateLimit[] = [];
  for (const l of limits ?? []) {
    if (!live(l, now) || l.percent < NEAR) continue;
    (appliesTo(l, model) ? own : other).push(l);
  }
  const tight = (a: RateLimit, b: RateLimit) => b.percent - a.percent;
  own.sort(tight);
  other.sort(tight);
  const level: LimitLevel = own.some((l) => l.percent >= 100) ? 'cap' : own.length ? 'near' : undefined;
  return { own, other, level, otherCap: other.some((l) => l.percent >= 100) };
}

/** "Fable weekly limit used up · resets Sat 00:00", "5-hour limit 86% used · resets in 2h 10m". */
export function limitLine(l: Pick<RateLimit, 'id' | 'label' | 'percent' | 'resetsAt'>, now = Date.now()): string {
  const reset = resetsText(l.resetsAt, now);
  return `${limitTitle(l.label)} ${windowState(l as RateLimit, now)}${reset ? ` · ${reset}` : ''}`;
}

const NO_LIMITS: RateLimit[] = [];

/**
 * One session's account and model with the limits that matter to it. Re-renders only when they change.
 * `inUse`: the model as the account's figures resolve it (accounts/Figures.tsx `useModelInUse`: the chat's own,
 * else the agent's default), so the session header's account menu reads the figure the footer and the switcher
 * read for a chat whose model field is empty (0.3.3 review #5); without it, the chat's own model field.
 */
export function useSessionLimits(
  sessionId: string | undefined,
  inUse?: { id?: string; name?: string },
): (ModelLimits & { provider?: ProviderId; accountId: string; model?: string; modelId?: string; now: number }) | undefined {
  const now = useNow();
  const provider = useStore((s) => (sessionId ? s.sessions[sessionId]?.provider : undefined));
  const accountId = useStore((s) => (sessionId ? s.sessions[sessionId]?.accountId : undefined)) ?? DEFAULT_ACCOUNT;
  const own = useStore((s) => (sessionId ? s.sessions[sessionId]?.model : undefined));
  const modelId = inUse ? inUse.id : own;
  const models = useStore((s) => (sessionId ? s.data[sessionId]?.caps?.models : undefined));
  const limits = useStore((s) => {
    if (!provider) return NO_LIMITS;
    const key = accountKey(provider, accountId);
    const known = s.limitReports[key]?.limits;
    return known?.length ? known : (s.limits[key] ?? NO_LIMITS);
  });
  const inUseName = inUse?.name;
  return useMemo(() => {
    if (!provider) return undefined;
    const name = inUseName ?? modelNameById(modelId, models);
    return { ...modelLimits(limits, { id: modelId, name }, now), provider, accountId, model: name, modelId, now };
  }, [provider, accountId, modelId, inUseName, models, limits, now]);
}
