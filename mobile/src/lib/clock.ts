// Relative, not `@desk`: this module is read by the phone's tests too, which resolve no `@desk` alias.
import { CLOCK_STYLE, clockStyleOf, makeClock, type ClockStyle } from '../../../src/lib/clock';

/**
 * A time of day as the phone's own clock says it (2.25, as the desktop's `src/lib/clock.ts`): "07:00"
 * with a 24-hour clock, "7:00 AM" with a 12-hour one. The choice is the phone's own setting (Android's
 * Settings › Date and time, which the WebView's locale does not carry: SystemPlugin `clock`, read at
 * start and whenever the app comes back on screen, lib/native.ts `watchClock`); until it is known, and
 * in a browser, the locale's hour cycle, as the desktop reads it. Day and month names stay English.
 */

let style: ClockStyle = CLOCK_STYLE;
let time = makeClock(style);
const listeners = new Set<() => void>();

/** The style for the phone's choice: 24 hours, or 12 with the marker in lower case only where the locale writes it so. */
export function styleFor(h24: boolean, locale?: string): ClockStyle {
  if (h24) return { hour12: false, lower: false };
  try {
    return { hour12: true, lower: clockStyleOf(new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', hourCycle: 'h12' })).lower };
  } catch {
    return { hour12: true, lower: false };
  }
}

/** The phone said its choice (or a test sets one). */
export function setClock(h24: boolean, locale?: string) {
  const next = styleFor(h24, locale);
  if (next.hour12 === style.hour12 && next.lower === style.lower) return;
  style = next;
  time = makeClock(next);
  listeners.forEach((l) => l());
}

/** Told when the phone's clock style changes (a screen showing times draws again). */
export function onClock(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export const clockStyle = (): ClockStyle => style;

/** "07:00" or "7:00 AM". */
export const clockTime = (at: Date | number): string => time(at);

const DAY = new Intl.DateTimeFormat('en-GB', { month: 'short', day: 'numeric' });
const DAY_YEAR = new Intl.DateTimeFormat('en-GB', { year: 'numeric', month: 'short', day: 'numeric' });

/** A moment as its day ('' today, "17 Nov", "17 Nov 2025") and its time by the phone's clock. */
export function stampParts(ts: number, now = Date.now()): { day: string; time: string } {
  const d = new Date(ts);
  const n = new Date(now);
  const t = clockTime(d);
  if (d.toDateString() === n.toDateString()) return { day: '', time: t };
  return { day: (d.getFullYear() === n.getFullYear() ? DAY : DAY_YEAR).format(d), time: t };
}
