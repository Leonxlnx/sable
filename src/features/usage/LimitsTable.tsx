import { memo, useMemo, useState, type CSSProperties } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { ProviderId } from '@shared/protocol';
import { ProviderMark, PROVIDER_NAME } from '@/art/Logo';
import { Icon } from '@/icons';
import { useNow } from '@/lib/useNow';
import { accountName } from '@/state/hooks';
import { accountKey, useStore } from '@/state/store';
import { planBeside } from '@/features/connect/plan';
import { shortUntil, useAccountOrder } from '@/features/accounts/order';
import { atLimitLine } from './at-limit';
import { modelWeekColumns, tableCells, type Cell } from './columns';
import { exactTime, isApiKey, windowLevel, windowLine } from './format';
import { AccountLimits, type AccountRef } from './Limits';
import { planMix, planShort, poolTotals, poolWeeksText, type PoolPart } from './plans';
import { useRoomInputs } from './Overview';
import { usedText } from './words';
import { Tip } from '@/ui';

/** A reading older than this says its age beside the account's name. */
export const AGE_FROM_MS = 10 * 60_000;

/** "12m", "3h", "2d": how old a reading is, short. */
export function readingAge(readAt: number | undefined, now: number): string | undefined {
  if (!readAt || now - readAt <= AGE_FROM_MS) return undefined;
  const m = Math.round((now - readAt) / 60_000);
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h}h` : `${Math.round(h / 24)}d`;
}

/** The least the account's name column takes, in px: "Backup" and its plan's first letters, whatever the columns. */
export const ULX_NAME = 84;
/** The least a window's cell takes, in px: a short meter and "100%". */
export const ULX_CELL_MIN = 56;

/** The table's columns with `models` model weeks: mark, name, 5-hour, week, the model weeks, week ends, the caret. */
export function ulxColumns(models: number): string {
  return `16px minmax(${ULX_NAME}px, 1fr) repeat(${2 + models}, minmax(${ULX_CELL_MIN}px, var(--ulx-cell))) 64px 12px`;
}

/**
 * Settings › Usage: every account in one table, by agent, in the order every list uses. The columns
 * are the switcher's and more: the 5-hour window, the week of all models, each model week the plans
 * have ("Opus"), when the week of all models ends (the switcher's column, the use-first order's key). An agent with several accounts heads its group
 * with what is used across them. A row opens that account's windows in full (pace, resets, credits).
 * Under the table one line says what Sable does at a limit with the settings as they are.
 */
export function LimitsTable({ refs, pending }: { refs: AccountRef[]; pending: ReadonlySet<string> }) {
  const inputs = useRoomInputs(refs);
  const now = useNow();
  const settings = useStore((s) => s.settings);
  const providers = useStore((s) => s.providers);
  const [open, setOpen] = useState<string | null>(null);
  const agents = useMemo(() => [...new Set(refs.map((r) => r.provider))], [refs]);
  const models = useMemo(() => modelWeekColumns(inputs.map((i) => i.limits)), [inputs]);
  const totals = useMemo(() => new Map(poolTotals(inputs, now).map((t) => [t.provider, t])), [inputs, now]);
  const cols = models.length;
  // The name keeps its room (ULX_NAME): with three model weeks the cells took it and "Backup" read "Bac..."; the
  // cells give instead, down to ULX_CELL_MIN (a short meter and its figure), and grow back to --ulx-cell.
  const style = { '--ulx-cols': ulxColumns(cols) } as CSSProperties;
  const creditsOn = refs.filter((r) => r.account.auth.loggedIn && settings.creditsAtLimit?.[`${r.provider}:${r.account.id}`]).map((r) => ((r.info?.accounts?.length ?? 0) > 1 ? accountName(r.account) : PROVIDER_NAME[r.provider]));
  const several = agents.some((p) => (providers[p]?.accounts?.length ?? 0) > 1);

  return (
    <div className="ulx card" data-spot style={style} data-models={cols}>
      <div className="ulx-row ulx-cols" aria-hidden>
        <span />
        <span />
        <span className="ulx-col">5-hour</span>
        <span className="ulx-col">Week</span>
        {models.map((m) => (
          <Tip key={m.id} label={`Weekly · ${m.name}`} side="top">
            <span className="ulx-col truncate">{m.name}</span>
          </Tip>
        ))}
        <span className="ulx-col ulx-col-end">Week ends</span>
        <span />
      </div>
      {agents.map((p) => {
        const mine = refs.filter((r) => r.provider === p);
        return <AgentGroup key={p} provider={p} refs={mine} multi={mine.length > 1} models={models.map((m) => m.id)} total={totals.get(p)} pending={pending} open={open} onToggle={(k) => setOpen((o) => (o === k ? null : k))} now={now} />;
      })}
      <p className="ulx-policy">{atLimitLine(settings, { creditsOn, severalAccounts: several })}</p>
    </div>
  );
}

function AgentGroup({ provider, refs, multi, models, total, pending, open, onToggle, now }: { provider: ProviderId; refs: AccountRef[]; multi: boolean; models: string[]; total: ReturnType<typeof poolTotals>[number] | undefined; pending: ReadonlySet<string>; open: string | null; onToggle: (key: string) => void; now: number }) {
  const accounts = useMemo(() => refs.map((r) => r.account), [refs]);
  const { list } = useAccountOrder(provider, accounts);
  const byId = new Map(refs.map((r) => [r.account.id, r]));
  const ordered = list.map((a) => byId.get(a.id)!).filter(Boolean);
  return (
    <div className="ulx-group" role="list" aria-label={PROVIDER_NAME[provider]}>
      {multi && (
        <div className="ulx-row ulx-agent" data-bare={!total?.short || undefined} role="presentation" aria-label={total ? `${PROVIDER_NAME[provider]}: ${poolWeeksText(total)}` : PROVIDER_NAME[provider]}>
          <ProviderMark provider={provider} size={14} className="ulx-mark" />
          <span className="ulx-who">
            <span className="ulx-name truncate">{PROVIDER_NAME[provider]}</span>
            {total && <span className="ulx-plan truncate">{planMix(total.plans)}</span>}
          </span>
          {total?.short ? <PoolMeter part={total.short} label="5-hour, across accounts" /> : <span />}
          {total ? <PoolMeter part={total.week} label="Week, across accounts" /> : <span />}
          {models.map((m) => (
            <span key={m} />
          ))}
          <span />
          <span />
        </div>
      )}
      {ordered.map((r) => {
        const key = accountKey(r.provider, r.account.id);
        return <AccountRow key={key} refs={r} multi={multi} models={models} pending={pending.has(key)} open={open === key} onToggle={() => onToggle(key)} now={now} />;
      })}
    </div>
  );
}

function PoolMeter({ part, label }: { part: PoolPart; label: string }) {
  const pct = Math.min(100, Math.round(part.used));
  return <Meter pct={pct} level={pct >= 100 ? 'red' : pct >= 80 ? 'amber' : undefined} label={label} />;
}

function Meter({ pct, level, label }: { pct: number; level?: 'amber' | 'red'; label: string }) {
  return (
    <span className="ulx-cell">
      <span className="meter ulx-meter" data-level={level} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-valuetext={usedText(pct)}>
        <span className="meter-fill" style={{ '--p': Math.max(pct, pct > 0 ? 3 : 0) / 100 } as CSSProperties} />
      </span>
      <span className="ulx-pct num">{pct}%</span>
    </span>
  );
}

/** A window's cell: its meter, a dash when it was never read, nothing where the plan has no such window. */
function WindowCell({ cell, label, read, now }: { cell: Cell | undefined; label: string; read: boolean; now: number }) {
  if (cell) return <Meter pct={cell.pct} level={windowLevel(cell.limit, now)} label={cell.limit.label} />;
  if (!read)
    return (
      <span className="ulx-cell" aria-label={`${label}: not read yet`}>
        <span className="ulx-dash">–</span>
      </span>
    );
  return <span />;
}

const AccountRow = memo(function AccountRow({ refs, multi, models, pending, open, onToggle, now }: { refs: AccountRef; multi: boolean; models: string[]; pending: boolean; open: boolean; onToggle: () => void; now: number }) {
  const { provider, info, account } = refs;
  const key = accountKey(provider, account.id);
  const report = useStore((s) => s.limitReports[key]);
  const live = useStore((s) => s.limits[key]);
  const limits = report?.limits.length ? report.limits : live;
  const name = multi && info?.installed ? accountName(account) : PROVIDER_NAME[provider];
  const plan = planBeside(name, planShort(account.auth));
  const cells = useMemo(() => tableCells(limits, models, now), [limits, models, now]);
  const age = readingAge(report?.readAt, now);
  const on = !!info?.installed && account.auth.loggedIn;
  const unmetered = report?.planLimits === false || isApiKey(account.auth);
  const read = !!limits?.length;
  // The one pace that warns (the window on course to run out before its reset), as a quiet second line.
  const warn = useMemo(() => {
    for (const l of limits ?? []) {
      const t = windowLine(l, report?.pace[l.id], now);
      if (t?.warn) return `${l.label}: ${t.text.charAt(0).toLowerCase()}${t.text.slice(1)}`;
    }
    return undefined;
  }, [limits, report, now]);
  const word = !info?.installed ? 'Not installed' : !account.auth.loggedIn ? (account.auth.checking ? 'Checking sign-in' : 'Not signed in') : unmetered ? 'No plan limits' : !read ? (pending ? 'Reading' : 'No figures yet') : undefined;
  return (
    <div className="ulx-item" role="listitem" data-open={open || undefined} data-off={!on || undefined}>
      <button type="button" className="ulx-row ulx-account" aria-expanded={open} aria-label={`${PROVIDER_NAME[provider]}, ${name}${plan ? `, ${plan}` : ''}${word ? `, ${word.toLowerCase()}` : ''}${age ? `, read ${age} ago` : ''}`} onClick={onToggle}>
        {multi ? <span /> : <ProviderMark provider={provider} size={14} className="ulx-mark" />}
        <span className="ulx-who" style={word ? { gridColumn: `2 / span ${2 + models.length}` } : undefined}>
          <span className="ulx-name truncate">{name}</span>
          {plan && <span className="ulx-plan truncate">{plan}</span>}
          {age &&
            (report?.readAt ? (
              <Tip label={`Read ${exactTime(report.readAt)}`}>
                <span className="ulx-age num">{age} ago</span>
              </Tip>
            ) : (
              <span className="ulx-age num">{age} ago</span>
            ))}
        </span>
        {word ? (
          <span className="ulx-word">{word}</span>
        ) : (
          <>
            <WindowCell cell={cells.five} label="5-hour" read={false} now={now} />
            <WindowCell cell={cells.week} label="Week" read={false} now={now} />
            {cells.models.map((c, i) => (
              <WindowCell key={models[i]} cell={c} label={models[i]} read now={now} />
            ))}
          </>
        )}
        {!word &&
          (cells.ends ? (
            <Tip label={`Week ends ${exactTime(cells.ends)}`}>
              <span className="ulx-reset num">{shortUntil(cells.ends, now)}</span>
            </Tip>
          ) : (
            <span className="ulx-reset num" />
          ))}
        <Icon name="caret-down" size={12} className="ulx-caret" />
        {warn && (
          <span className="ulx-pace">
            <span className="ul-pace-mark" aria-hidden />
            {warn}
          </span>
        )}
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div className="ulx-detail" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ type: 'spring', stiffness: 460, damping: 40 }}>
            <AccountLimits refs={refs} pending={pending} inline />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
});
