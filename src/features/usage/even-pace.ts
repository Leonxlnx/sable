import type { RateLimit } from '@shared/protocol';
import { isAllModelsWeekly, isSessionWindow } from '@shared/limit-windows';
import { livePercent } from './room';

/**
 * A window against an even pace: used evenly from its start, a window is as many percent used as
 * percent of its time has passed. "Ahead" is more used than that (it runs out before the reset if it
 * goes on so), "behind" is less (quota that expires unused). Read from the limits Sable already has:
 * the share used, the reset and the window's length; nothing is asked of an agent for it.
 */
export interface EvenPace {
  /** Whole percentage points between the share used and the even share; 0 when on it. */
  points: number;
  side: 'ahead' | 'behind' | 'even';
  /** The share an even pace would have used by now, 0 to 100. */
  even: number;
}

const WEEK_MINS = 10_080;

/** A window's length in minutes: as the agent gave it, else by what its id says it is. */
export function windowMinutes(l: RateLimit): number | undefined {
  if (l.windowMins && l.windowMins > 0) return l.windowMins;
  if (isSessionWindow(l) || /^five_hour/.test(l.id)) return 300;
  if (isAllModelsWeekly(l) || /^seven_day|^model_/.test(l.id)) return WEEK_MINS;
  return undefined;
}

/**
 * Where `l` stands against an even pace at `now`. Nothing when it cannot be told: no reset ahead (the
 * window has not begun, or its reset passed and the new one is not reported), a length that is not
 * known, a reset further away than the window is long, or a window that is used up (its line says so).
 */
export function evenPace(l: RateLimit, now: number): EvenPace | undefined {
  if (!l.resetsAt || l.resetsAt <= now) return undefined;
  const mins = windowMinutes(l);
  if (!mins) return undefined;
  const length = mins * 60_000;
  const left = l.resetsAt - now;
  if (left > length) return undefined;
  const used = livePercent(l, now);
  if (used >= 100) return undefined;
  const even = ((length - left) / length) * 100;
  const points = Math.round(Math.abs(used - even));
  return { points, side: points === 0 ? 'even' : used > even ? 'ahead' : 'behind', even };
}

/** "12 points ahead of an even pace", "1 point behind an even pace", "On an even pace". */
export function evenPaceText(p: EvenPace): string {
  if (p.side === 'even') return 'On an even pace';
  return `${p.points} ${p.points === 1 ? 'point' : 'points'} ${p.side === 'ahead' ? 'ahead of' : 'behind'} an even pace`;
}

/** The line for a window, or nothing. */
export function evenPaceLine(l: RateLimit, now: number): string | undefined {
  const p = evenPace(l, now);
  return p && evenPaceText(p);
}
