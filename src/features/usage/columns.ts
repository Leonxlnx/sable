import type { RateLimit } from '@shared/protocol';
import { isAllModelsWeekly, isSessionWindow, windowForModel, windowModel } from '@shared/limit-windows';
import { livePercent } from './room';
import { usedPercent } from './words';

/**
 * The two windows that decide whether an account can take work now, as columns: the 5-hour window
 * and the tightest week for the model in use (the week of all models, or that model's own week when
 * it is used more). Pure: the switcher's rows and the Settings › Usage table read accounts by it.
 *
 * A window that has not started or whose reset has passed reads as empty (0, `usedPercent`); a
 * window never read is no cell at all (the row draws a dash there, never 0%).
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
  /** When the tighter of the two resets ("2h 10m", "3d"): undefined while both are empty or no reset is ahead. */
  reset?: number;
}

/** A week (not the 5-hour window): seven days or more, or a week by its id when the agent gave no length. */
export function isWeekWindow(l: RateLimit): boolean {
  if (l.windowMins !== undefined) return l.windowMins >= 1440;
  return isAllModelsWeekly(l) || /^(?:seven_day|model_)/.test(l.id);
}

/** A week that belongs to one model ("Weekly · Opus"). */
export const isModelWeek = (l: RateLimit) => isWeekWindow(l) && !!windowModel(l);

const cell = (l: RateLimit, now: number): Cell => ({ limit: l, pct: usedPercent(l, now), ...(l.resetsAt && l.resetsAt > now ? { resetsAt: l.resetsAt } : {}) });

/** The window used most; among equals the one that resets later (it holds longer). */
function most(list: RateLimit[], now: number): RateLimit | undefined {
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

/**
 * An account's two columns for `model` (its id or name; undefined: the weeks of every model only).
 * Undefined cells were never read.
 */
export function accountColumns(limits: readonly RateLimit[] | undefined, model: { id?: string; name?: string } | string | undefined, now: number): Columns {
  const list = limits ?? [];
  const five = list.find(isSessionWindow);
  const week = most(list.filter((l) => isWeekWindow(l) && windowForModel(l, model)), now);
  const out: Columns = {};
  if (five) out.five = cell(five, now);
  if (week) out.week = cell(week, now);
  // The tighter one decides when the account is free again: the higher share, among equals the later reset.
  const pair = [out.five, out.week].filter((c): c is Cell => !!c && c.pct > 0);
  const tight = pair.sort((a, b) => b.pct - a.pct || (b.resetsAt ?? 0) - (a.resetsAt ?? 0))[0];
  if (tight?.resetsAt) out.reset = tight.resetsAt;
  return out;
}

export interface TableCells {
  /** The 5-hour window; undefined: never read. */
  five?: Cell;
  /** The week of every model; undefined: never read. */
  week?: Cell;
  /** Each model week the table has a column for: a cell, or undefined where this account's plan has none. */
  models: (Cell | undefined)[];
  /** When the most used window shown resets. */
  reset?: number;
}

/** One account's cells in the Settings table: the 5-hour window, the week of all models, then the model weeks named by `modelWeeks`. */
export function tableCells(limits: readonly RateLimit[] | undefined, modelWeeks: readonly string[], now: number): TableCells {
  const list = limits ?? [];
  const at = (l: RateLimit | undefined) => (l ? cell(l, now) : undefined);
  const out: TableCells = {
    five: at(list.find(isSessionWindow)),
    week: at(list.find(isAllModelsWeekly) ?? list.find((l) => isWeekWindow(l) && !windowModel(l))),
    models: modelWeeks.map((id) => at(list.find((l) => l.id === id))),
  };
  const shown = [out.five, out.week, ...out.models].filter((c): c is Cell => !!c && c.pct > 0);
  const tight = shown.sort((a, b) => b.pct - a.pct || (b.resetsAt ?? 0) - (a.resetsAt ?? 0))[0];
  if (tight?.resetsAt) out.reset = tight.resetsAt;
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
