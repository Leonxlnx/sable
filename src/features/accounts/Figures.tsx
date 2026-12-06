import { useMemo, type CSSProperties } from 'react';
import type { ModelInfo, ProviderId, RateLimit } from '@shared/protocol';
import { accountColumns, type Cell } from '@/features/usage/columns';
import { duration } from '@/features/usage/format';
import { resetsText, usedText } from '@/features/usage/words';
import { shortUntil } from './order';
import { windowLevel } from '@/features/usage/format';
import { modelInUse } from './model';
import { accountKey, useStore } from '@/state/store';

/**
 * The switcher's columns for one account: the 5-hour window and the tightest week for the model in
 * use, each a short meter with its figure, then when the week ends. All three come from
 * `accountColumns` (usage/columns.ts), the one place an account's figures are decided: the footer's
 * meter is its `lead`. A window never read is a dash; one not started or reset reads as empty. The
 * level is the meter's alone.
 */

/** "2h 10m" within a day, "3d" further out. */
export function shortReset(ms: number): string {
  if (ms < 86_400_000) return duration(ms);
  return `${Math.round(ms / 86_400_000)}d`;
}

const NONE: RateLimit[] = [];

/** One account's windows as known: the bridge's record first, the last event otherwise. */
export function useWindows(provider: ProviderId, accountId: string): RateLimit[] {
  return useStore((s) => {
    const key = accountKey(provider, accountId);
    const known = s.limitReports[key]?.limits;
    return known?.length ? known : (s.limits[key] ?? NONE);
  });
}

/**
 * The model whose week counts for an agent's rows: the open chat's own when it is this agent's,
 * else the agent's default model for new chats. Undefined when neither is known (then only the week
 * of every model counts). `sessionId` names the chat (the session header's account menu, which must
 * read the figure the footer and the switcher read: 0.3.3 review #5); without it, the open chat.
 */
export function useModelInUse(provider: ProviderId | undefined, sessionId?: string): { id?: string; name?: string } | undefined {
  const active = useStore((s) => s.ui.activeSessionId);
  const sid = sessionId ?? active;
  const chatModel = useStore((s) => (provider && sid && s.sessions[sid]?.provider === provider ? s.sessions[sid]?.model || undefined : undefined));
  const defaultModel = useStore((s) => (provider ? s.settings.defaultModels?.[provider] : undefined));
  const sessionModels = useStore((s) => (sid ? s.data[sid]?.caps?.models : undefined));
  const caps = useStore((s) => s.providerCaps);
  return useMemo(() => {
    if (!provider) return undefined;
    let models: ModelInfo[] | undefined = chatModel ? sessionModels : undefined;
    if (!models) for (const [key, c] of Object.entries(caps)) if (key.startsWith(`${provider}`) && c?.models?.length) { models = c.models; break; }
    return modelInUse(chatModel, defaultModel, models);
  }, [chatModel, defaultModel, sessionModels, caps, provider]);
}

/** A cell's meter and figure; its tooltip names the window, its use and its reset (the 5-hour reset lives here, not in the week's column). */
export function Meter({ cell, label, now }: { cell: Cell | undefined; label: string; now: number }) {
  if (!cell)
    return (
      <span className="acs-used" aria-hidden title={`${label}: not read yet`}>
        <span className="acs-dash">–</span>
      </span>
    );
  const level = windowLevel(cell.limit, now);
  const reset = resetsText(cell.resetsAt, now);
  return (
    <span className="acs-used" aria-hidden title={`${cell.limit.label}: ${usedText(cell.pct)}${reset ? `, ${reset}` : ''}`}>
      <span className="meter acs-meter" data-level={level}>
        <span className="meter-fill" style={{ '--p': Math.max(cell.pct, cell.pct > 0 ? 3 : 0) / 100 } as CSSProperties} />
      </span>
      <span className="acs-pct num">{cell.pct}%</span>
    </span>
  );
}

/** When the week ends, in the fewest characters ("15h", "3d"); empty while it is not known. */
export function EndsCell({ ends, now }: { ends: number | undefined; now: number }) {
  const text = shortUntil(ends, now);
  return (
    <span className="acs-reset num" aria-hidden title={text ? `Week ends in ${text}; what is unused then is gone` : undefined}>
      {text}
    </span>
  );
}

/** The figures of one row: two meters and the week's end, in fixed columns. */
export function Figures({ provider, accountId, model, now, unmetered }: { provider: ProviderId; accountId: string; model: { id?: string; name?: string } | undefined; now: number; unmetered?: boolean }) {
  const limits = useWindows(provider, accountId);
  const cols = useMemo(() => accountColumns(limits, model, now), [limits, model, now]);
  // Billed per token (an API key): no windows to show, one word in their place.
  if (unmetered) return <span className="acs-figs acs-none">No plan limits</span>;
  return (
    <span className="acs-figs">
      <Meter cell={cols.five} label="5-hour" now={now} />
      <Meter cell={cols.week} label="Week" now={now} />
      <EndsCell ends={cols.ends} now={now} />
    </span>
  );
}

/** The same figures in words, for a row's accessible name. */
export function figuresWords(limits: RateLimit[], model: { id?: string; name?: string } | undefined, now: number): string {
  const cols = accountColumns(limits, model, now);
  const part = (name: string, c: Cell | undefined) => (c ? `${name} ${usedText(c.pct)}` : `${name} not read yet`);
  const ends = shortUntil(cols.ends, now);
  return [part('5-hour', cols.five), part('week', cols.week), ends ? `week ends in ${ends}` : ''].filter(Boolean).join(', ');
}

/**
 * The columns named once, directly over the figures they name: the same cells as a row (the name's
 * room, two meter cells, the week's end, the check's column), so every head stands on its column's
 * edge. In the long list it is the list's first row, inside the scroller, so a scrollbar narrows the
 * head with the rows.
 */
export function FiguresHead() {
  return (
    <div className="acs-head" aria-hidden>
      <span className="acs-head-name" />
      <span className="acs-figs">
        <span className="acs-used acs-col">5-hour</span>
        <span className="acs-used acs-col">Week</span>
        <span className="acs-reset acs-col">Week ends</span>
      </span>
      <span className="acs-end" />
    </div>
  );
}
