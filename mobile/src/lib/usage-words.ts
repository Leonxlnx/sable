import type { LimitPace, RateLimit } from '@shared/protocol';
import { resetIn } from '@desk/lib/format';
import { clockTime } from './clock';

/**
 * How a plan limit is said on the phone, as the desktop says it (src/features/usage/words.ts and
 * format.ts; that module reaches into the desktop's own aliases, so its rules are kept here, the same):
 * always the share USED of a window ("62% used"), a meter that fills as it is used, a reset as
 * "resets in 3h 20m" within a day and "resets Tue 14:00" further out, one reading and one rounding.
 */

// The time of day by the phone's own 12 or 24 hour setting (lib/clock.ts), as the desktop follows the computer's.
const timeOf = (ts: number) => clockTime(ts);
const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString();

/** "03:40" today, "Tue 03:40" on another day this week, "17 Nov, 09:00" later ("3:40 AM" on a 12-hour phone). */
export function clock(ts: number, now = Date.now()): string {
  const time = timeOf(ts);
  if (sameDay(ts, now)) return time;
  if (Math.abs(ts - now) < 6 * 86_400_000) return `${new Date(ts).toLocaleDateString('en-GB', { weekday: 'short' })} ${time}`;
  return `${new Date(ts).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, ${time}`;
}

/** The share of a window used, 0 to 100, rounded once: a window whose reset has passed reads 0. */
export const usedPercent = (l: RateLimit, now: number) => Math.round(l.resetsAt && l.resetsAt <= now ? 0 : Math.max(0, Math.min(100, l.percent)));

/** "62% used", "used up" at the cap. */
export const usedWords = (pct: number) => (pct >= 100 ? 'used up' : `${pct}% used`);

/** "resets in 3h 20m" within a day, "resets Tue 14:00" further out; undefined when no reset is ahead. */
export function resetsText(resetsAt: number | undefined, now: number): string | undefined {
  if (!resetsAt || resetsAt <= now) return undefined;
  // (cook r13: a zero part is left out, "resets in 2h", never "2h 0m": critic r20 wide P06b)
  return resetsAt - now < 86_400_000 ? `resets in ${resetIn(resetsAt, now).replace(/ 0[mh]$/, '')}` : `resets ${clock(resetsAt, now)}`;
}

/** Amber near a cap, red at it: the only colours a limit uses, and only on its meter. */
export function windowLevel(l: RateLimit, now: number): 'amber' | 'red' | undefined {
  if (l.resetsAt && l.resetsAt <= now) return undefined;
  if (l.percent >= 100) return 'red';
  if (l.percent >= 80) return 'amber';
  return undefined;
}

/** "at 17:44" today, "Tue 03:40" or "17 Nov, 09:00" on another day: a moment inside a line (the desktop's `atClock`). */
const atClock = (ts: number, now: number) => (sameDay(ts, now) ? `at ${timeOf(ts)}` : clock(ts, now));

/**
 * cook r13, the desktop's rule of 0.3.7 (src/features/usage/format.ts `windowLine`): the one line a window may carry,
 * only what its meter, figure and reset do not say. A window on pace to run out before its reset says when (`warn`: the
 * amber mark); a window used up says when it is free again. Nothing otherwise: where a calm pace leads, or an even
 * pace's place on the meter, restates the meter (the phone's "on pace for 66%" and its tick are gone).
 */
export function windowLine(l: RateLimit, p: LimitPace | undefined, now: number): { text: string; warn: boolean } | undefined {
  // A reset that has passed reads 0% on the meter until the agent reports the new window.
  if (l.resetsAt && l.resetsAt <= now) return undefined;
  if (l.percent >= 100) return l.resetsAt ? { text: `Free again ${atClock(l.resetsAt, now)}`, warn: false } : undefined;
  if (p?.fullAt && p.fullAt > now && (!l.resetsAt || p.fullAt < l.resetsAt)) return { text: `On pace to run out ${atClock(p.fullAt, now)}`, warn: true };
  return undefined;
}

/** The window an account is nearest its limit in (the one used most; among equals the later reset). */
export function tightestUse(limits: RateLimit[], now: number): number {
  let top = -1;
  for (const l of limits) top = Math.max(top, usedPercent(l, now));
  return top;
}
