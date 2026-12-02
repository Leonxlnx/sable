/**
 * A time of day as the computer's own clock style says it, one rule for every place the window
 * writes one (the conversation, Usage and limits, the Browser tab, Before / after).
 *
 * The 12 or 24 hour choice is the system locale's (`Intl` with its `hourCycle`). A 24-hour clock reads
 * "07:00"; a 12-hour one "7:00 AM", with the marker in lower case only where that is the platform's
 * own style ("7:00 am" for a locale that writes "am"). The marker is always the Latin one: the
 * interface is English, so a locale whose marker is a word of its own ("오전") still reads "AM".
 */

export interface ClockStyle {
  hour12: boolean;
  /** The platform writes the day period in lower case ("am", "a.m."). */
  lower: boolean;
}

/** The clock style of a formatter of the system's (or a given) locale. */
export function clockStyleOf(sys: Intl.DateTimeFormat): ClockStyle {
  const o = sys.resolvedOptions();
  const hour12 = o.hourCycle ? o.hourCycle === 'h11' || o.hourCycle === 'h12' : !!o.hour12;
  if (!hour12) return { hour12, lower: false };
  const period = sys.formatToParts(new Date(2000, 0, 1, 7, 0)).find((p) => p.type === 'dayPeriod')?.value ?? '';
  return { hour12, lower: /^[a-z][a-z.\s]*$/.test(period.trim()) };
}

const systemStyle = (): ClockStyle => {
  try {
    return clockStyleOf(new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }));
  } catch {
    return { hour12: false, lower: false };
  }
};

/** A formatter for one style: `seconds` adds them ("07:00:12", "7:00:12 AM"). */
export function makeClock(style: ClockStyle, seconds = false): (at: Date | number) => string {
  const f = style.hour12
    ? new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}), hour12: true })
    : new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}), hourCycle: 'h23' });
  // A narrow no-break space some engines put before AM/PM reads as a plain space.
  const fix = (s: string) => {
    const t = s.replace(/[  ]/g, ' ');
    return style.lower ? t.replace(/\b(AM|PM)\b/, (m) => m.toLowerCase()) : t;
  };
  return (at) => fix(f.format(typeof at === 'number' ? new Date(at) : at));
}

/** The computer's clock style, read once. */
export const CLOCK_STYLE = systemStyle();
/** "07:00" or "7:00 AM". */
export const clockTime = makeClock(CLOCK_STYLE);
/** "07:00:12" or "7:00:12 AM". */
export const clockTimeSeconds = makeClock(CLOCK_STYLE, true);
