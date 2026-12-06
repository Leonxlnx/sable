import type { RateLimit } from '@shared/protocol';
import { isAllModelsWeekly, isSessionWindow, windowForModel, windowModel } from '@shared/limit-windows';
import { livePercent } from './room';
import { usedPercent } from './words';

/**
 * An account's figures for the model in use, decided in ONE place: the footer's meter and figure,
 * the first line of its tooltip, the account's row in the switcher (both lists) and the words a
 * screen reader hears all read `accountColumns`, so one account shows one figure everywhere in one
 * context. (They used to be two functions: the footer counted every window when the model was not
 * known, the row only the windows of every model, so one account read 40% in the footer and 35% in
 * its row.) Pure; Settings › Usage reads accounts by the same windows.
 *
 * - `five`: the tightest short window that holds back the model (the 5-hour window, or a model's own
 *   5-hour limit when it is used more).
 * - `week`: the tightest week that holds back the model (the week of all models, or the model's own
 *   week when it is used more).
 * - `lead`: the one figure, the more used of the two (among equals the one that resets later).
 * - `ends`: when the week of all models ends, what is unused then is gone: the time the use-first
 *   order ranks accounts that take work now by (`shared/use-first.ts`, `expiresAt`). The reset of
 *   the 5-hour window is never in this column: it is the 5-hour cell's own, said in its tooltip and
 *   in the limits beside the menu.
 *
 * A window that holds back no model in use counts nowhere here: with no model known, only the windows
 * of every model count (`windowForModel`), as in the use-first order. A window that has not started or
 * whose reset has passed reads as empty (0, `usedPercent`); a window never read is no cell at all (the
 * row draws a dash there, never 0%).
 */

export interface Cell {
  limit: RateLimit;
  /** Share used, 0 to 100, rounded once (`usedPercent`). */
  pct: number;
  /** Its reset, when one is still ahead. */
  resetsAt?: number;
}

export interface Columns {
  five?: Cell;
  week?: Cell;
  /** The account's one figure: the more used of `five` and `week`. */
  lead?: Cell;
  /** When the week of all models ends ("3d", "27h"); undefined while it is not known or not begun. */
  ends?: number;
}

/**
 * A window longer than a week (OpenCode Go's month, `go-monthly`): two weeks or more by the length the agent gave,
 * else by its id. It is no week: never the Week cell, never when the week ends (with 15% of the week and 45% of the
 * month used, the row read 45% under Week and the week's reset beside it), and no 5-hour cell either.
 */
export function isBeyondWeek(l: RateLimit): boolean {
  return l.windowMins !== undefined ? l.windowMins >= 20_160 : l.id === 'go-monthly';
}

/** A week (not the 5-hour window, not a month): a day to under two weeks, or a week by its id when the agent gave no length. */
export function isWeekWindow(l: RateLimit): boolean {
  if (isBeyondWeek(l)) return false;
  if (l.windowMins !== undefined) return l.windowMins >= 1440;
  return isAllModelsWeekly(l) || /^(?:seven_day|model_)/.test(l.id);
}

/** A week that belongs to one model ("Weekly · Opus"). */
export const isModelWeek = (l: RateLimit) => isWeekWindow(l) && !!windowModel(l);

const cell = (l: RateLimit, now: number): Cell => ({ limit: l, pct: usedPercent(l, now), ...(l.resetsAt && l.resetsAt > now ? { resetsAt: l.resetsAt } : {}) });

/** The window used most; among equals the one that resets later (it holds longer). */
function most(list: readonly RateLimit[], now: number): RateLimit | undefined {
  let best: RateLimit | undefined;
  for (const l of list) {
    if (!best) best = l;
    else {
      const a = livePercent(l, now);
      const b = livePercent(best, now);
      if (a > b || (a === b && (l.resetsAt ?? 0) > (best.resetsAt ?? 0))) best = l;
    }
  }
  return best;
}

/** The model as `windowForModel` takes it; an empty one is no model. */
type ModelRef = { id?: string; name?: string } | string | undefined;

/**
 * An account's figures for `model` (its id or name; undefined: only the windows of every model).
 * Undefined cells were never read.
 */
export function accountColumns(limits: readonly RateLimit[] | undefined, model: ModelRef, now: number): Columns {
  const list = (limits ?? []).filter((l) => windowForModel(l, model) && !isBeyondWeek(l));
  const weeks = list.filter(isWeekWindow);
  const shorts = list.filter((l) => !isWeekWindow(l));
  // The 5-hour window of every model leads its column; a model's own short limit only when used more.
  const session = shorts.find(isSessionWindow);
  const five = most(session ? [session, ...shorts.filter((l) => l !== session)] : shorts, now);
  const week = most(weeks, now);
  const out: Columns = {};
  if (five) out.five = cell(five, now);
  if (week) out.week = cell(week, now);
  const lead = most([five, week].filter((l): l is RateLimit => !!l), now);
  if (lead) out.lead = lead === five ? out.five : out.week;
  const all = (limits ?? []).find(isAllModelsWeekly) ?? (limits ?? []).find((l) => isWeekWindow(l) && !windowModel(l));
  if (all?.resetsAt && all.resetsAt > now) out.ends = all.resetsAt;
  return out;
}

/** The account's one figure for `model` (the footer's meter and figure): `accountColumns`' lead. */
export function accountFigure(limits: readonly RateLimit[] | undefined, model: ModelRef, now: number): Cell | undefined {
  return accountColumns(limits, model, now).lead;
}

export interface TableCells {
  /** The 5-hour window; undefined: never read. */
  five?: Cell;
  /** The week of every model; undefined: never read. */
  week?: Cell;
  /** Each model week the table has a column for: a cell, or undefined where this account's plan has none. */
  models: (Cell | undefined)[];
  /** When the week of all models ends (what is unused then is gone): the column's one meaning, as in the switcher (`Columns.ends`). */
  ends?: number;
}

/** One account's cells in the Settings table: the 5-hour window, the week of all models, then the model weeks named by `modelWeeks`, and when the week of all models ends. */
export function tableCells(limits: readonly RateLimit[] | undefined, modelWeeks: readonly string[], now: number): TableCells {
  const list = limits ?? [];
  const at = (l: RateLimit | undefined) => (l ? cell(l, now) : undefined);
  const out: TableCells = {
    five: at(list.find(isSessionWindow)),
    week: at(list.find(isAllModelsWeekly) ?? list.find((l) => isWeekWindow(l) && !windowModel(l))),
    models: modelWeeks.map((id) => at(list.find((l) => l.id === id))),
  };
  // One meaning for the column, as the switcher's: when the week of all models ends. The 5-hour window's reset is its own
  // cell's (and the row's detail); a column that mixed the two read "2h 57m" on one row and "6d" on the next.
  if (out.week?.resetsAt) out.ends = out.week.resetsAt;
  return out;
}

/**
 * The model weeks an agent's plans have, across its accounts, in the order first met: one column
 * each in the Settings table ("Opus"). Keyed by the window's id; the label's model name for the head.
 */
export function modelWeekColumns(accounts: readonly (readonly RateLimit[] | undefined)[]): { id: string; name: string }[] {
  const seen = new Map<string, string>();
  for (const limits of accounts)
    for (const l of limits ?? [])
      if (isModelWeek(l) && !seen.has(l.id)) seen.set(l.id, l.label.split('·').pop()!.trim() || windowModel(l)!);
  return [...seen].map(([id, name]) => ({ id, name }));
}

/** One window of an account's tooltip: its figure, whether it is the account's one figure, whether it holds back the model in use. */
export interface TipRow {
  limit: RateLimit;
  pct: number;
  /** The window the footer's figure is (`accountFigure`): the tooltip's lead, in full ink. */
  lead: boolean;
  /** It holds back the model in use; another model's week is listed, quieter, and never leads. */
  counts: boolean;
}

/** The tooltip's windows, in the order given: each with its figure, the lead marked (the footer's figure), another model's week marked as not counting. */
export function tipRows(windows: readonly RateLimit[], model: ModelRef, now: number): TipRow[] {
  const lead = accountFigure(windows, model, now)?.limit;
  return windows.map((l) => ({ limit: l, pct: usedPercent(l, now), lead: l === lead, counts: windowForModel(l, model) }));
}
