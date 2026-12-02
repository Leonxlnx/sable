/** A time of day in the computer's own clock style (`src/lib/clock.ts`): never "07:00 am". */
import { describe, expect, it } from 'vitest';
import { clockStyleOf, makeClock } from '../src/lib/clock';

const sys = (locale: string, extra: Intl.DateTimeFormatOptions = {}) => new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', ...extra });
const seven = new Date(2026, 11, 2, 7, 0, 12);
const evening = new Date(2026, 11, 2, 19, 5, 0);

describe('the clock style', () => {
  it('is the locale\'s hour cycle, the marker as the platform writes it', () => {
    expect(clockStyleOf(sys('en-US'))).toEqual({ hour12: true, lower: false });
    expect(clockStyleOf(sys('de-DE'))).toEqual({ hour12: false, lower: false });
    expect(clockStyleOf(sys('en-GB'))).toEqual({ hour12: false, lower: false });
    expect(clockStyleOf(sys('en-GB', { hourCycle: 'h12' }))).toEqual({ hour12: true, lower: true });
    expect(clockStyleOf(sys('ko-KR'))).toEqual({ hour12: true, lower: false });
  });

  it('writes 24 hours padded, 12 hours unpadded with AM or PM, never "07:00 am"', () => {
    const h24 = makeClock({ hour12: false, lower: false });
    const h12 = makeClock({ hour12: true, lower: false });
    const low = makeClock({ hour12: true, lower: true });
    expect(h24(seven)).toBe('07:00');
    expect(h24(evening)).toBe('19:05');
    expect(h12(seven)).toBe('7:00 AM');
    expect(h12(evening)).toBe('7:05 PM');
    expect(low(seven)).toBe('7:00 am');
    expect(makeClock({ hour12: false, lower: false }, true)(seven)).toBe('07:00:12');
    expect(makeClock({ hour12: true, lower: false }, true)(seven.getTime())).toBe('7:00:12 AM');
  });
});
