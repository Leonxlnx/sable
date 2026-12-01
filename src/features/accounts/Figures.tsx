import { useMemo, type CSSProperties } from 'react';
import type { ModelInfo, ProviderId, RateLimit } from '@shared/protocol';
import { accountColumns, type Cell } from '@/features/usage/columns';
import { duration } from '@/features/usage/format';
import { usedText } from '@/features/usage/words';
import { windowLevel } from '@/features/usage/format';
import { modelNameById } from '@/lib/models';
import { accountKey, useStore } from '@/state/store';

/**
 * The switcher's columns for one account: the 5-hour window and the tightest week for the model in
 * use, each a short meter with its figure, then when the tighter one resets. A window never read is
 * a dash; one not started or reset reads as empty. The level is the meter's alone.
 */

/** "2h 10m" within a day, "3d" further out: short enough for the reset column. */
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
 * of every model counts).
 */
export function useModelInUse(provider: ProviderId): { id?: string; name?: string } | undefined {
  const sid = useStore((s) => s.ui.activeSessionId);
  const chatModel = useStore((s) => (sid && s.sessions[sid]?.provider === provider ? s.sessions[sid]?.model || undefined : undefined));
  const defaultModel = useStore((s) => s.settings.defaultModels?.[provider]);
  const sessionModels = useStore((s) => (sid ? s.data[sid]?.caps?.models : undefined));
  const caps = useStore((s) => s.providerCaps);
  return useMemo(() => {
    let models: ModelInfo[] | undefined = chatModel ? sessionModels : undefined;
    if (!models) for (const [key, c] of Object.entries(caps)) if (key.startsWith(`${provider}`) && c?.models?.length) { models = c.models; break; }
    // With no chat of this agent open and no default chosen: the model the agent itself starts with.
    const id = chatModel ?? defaultModel ?? models?.find((m) => m.isDefault)?.id;
    if (!id) return undefined;
    return { id, name: modelNameById(id, models) };
  }, [chatModel, defaultModel, sessionModels, caps, provider]);
}

function Meter({ cell, label }: { cell: Cell | undefined; label: string }) {
  if (!cell)
    return (
      <span className="acs-used" aria-hidden title={`${label}: not read yet`}>
        <span className="acs-dash">–</span>
      </span>
    );
  const level = windowLevel(cell.limit, Date.now());
  return (
    <span className="acs-used" aria-hidden title={`${cell.limit.label}: ${usedText(cell.pct)}`}>
      <span className="meter acs-meter" data-level={level}>
        <span className="meter-fill" style={{ '--p': Math.max(cell.pct, cell.pct > 0 ? 3 : 0) / 100 } as CSSProperties} />
      </span>
      <span className="acs-pct num">{cell.pct}%</span>
    </span>
  );
}

/** The figures of one row: two meters and the reset, in fixed columns. */
export function Figures({ provider, accountId, model, now, unmetered }: { provider: ProviderId; accountId: string; model: { id?: string; name?: string } | undefined; now: number; unmetered?: boolean }) {
  const limits = useWindows(provider, accountId);
  const cols = useMemo(() => accountColumns(limits, model, now), [limits, model, now]);
  // Billed per token (an API key): no windows to show, one word in their place.
  if (unmetered) return <span className="acs-figs acs-none">No plan limits</span>;
  return (
    <span className="acs-figs">
      <Meter cell={cols.five} label="5-hour" />
      <Meter cell={cols.week} label="Week" />
      <span className="acs-reset num" aria-hidden>
        {cols.reset ? shortReset(cols.reset - now) : ''}
      </span>
    </span>
  );
}

/** The same figures in words, for a row's accessible name. */
export function figuresWords(limits: RateLimit[], model: { id?: string; name?: string } | undefined, now: number): string {
  const cols = accountColumns(limits, model, now);
  const part = (name: string, c: Cell | undefined) => (c ? `${name} ${usedText(c.pct)}` : `${name} not read yet`);
  return [part('5-hour', cols.five), part('week', cols.week), cols.reset ? `resets in ${shortReset(cols.reset - now)}` : ''].filter(Boolean).join(', ');
}

/** The menu's head: the columns named once. */
export function FiguresHead() {
  return (
    <div className="acs-head" aria-hidden>
      <span className="acs-head-name" />
      <span className="acs-figs">
        <span className="acs-used acs-col">5-hour</span>
        <span className="acs-used acs-col">Week</span>
        <span className="acs-reset acs-col">Resets</span>
      </span>
      <span className="acs-end" />
    </div>
  );
}
