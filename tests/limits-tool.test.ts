import { describe, expect, it } from 'vitest';
import { LIMITS_TOOL, LIMITS_TOOL_ID, isLimitsTool, limitsText, windowLine, windowMs } from '../server/providers/limits-tool';

const HOUR = 3_600_000;
// A fixed local moment, so the clock words do not depend on when the test runs.
const now = new Date(2026, 10, 29, 12, 0, 0).getTime();

describe('usage_limits: what the agent is told', () => {
  it('names a window, its share used, its reset and where an even pace stands', () => {
    // One hour into a 5-hour window, 40% used: an even pace is 20%, and 60 points are left for 4 hours.
    const five = { id: 'five_hour', label: '5-hour limit', percent: 40, resetsAt: now + 4 * HOUR };
    expect(windowLine(five, now, true)).toBe('5-hour window: 40% used, resets in 4h (Sun 16:00). 20 points ahead of an even pace (20% by now); about 15 points an hour from here ends it exactly full at the reset');
    // Behind the pace, and on it.
    expect(windowLine({ ...five, percent: 5 }, now, true)).toContain('15 points behind an even pace (20% by now); about 24 points an hour from here');
    expect(windowLine({ ...five, percent: 21 }, now, true)).toContain('On an even pace; about 20 points an hour');
    // The last minutes: what is left simply fits.
    expect(windowLine({ ...five, percent: 90, resetsAt: now + 20 * 60_000 }, now, true)).toContain('the remaining 10 points fit before the reset');
    expect(windowLine({ ...five, percent: 100 }, now, true)).toBe('5-hour window: 100% used, resets in 4h (Sun 16:00). Full: nothing more until the reset');
  });

  it('says a lapsed window is empty and an unstarted one has not begun', () => {
    expect(windowLine({ id: 'seven_day', label: 'Weekly limit', percent: 100, resetsAt: now - 60_000 }, now, true)).toBe('Week (all models): 0% used (it has reset since the last reading)');
    expect(windowLine({ id: 'five_hour', label: '5-hour limit', percent: 0 }, now, true)).toBe('5-hour window: 0% used (not started: it begins with the next use)');
    expect(windowLine({ id: 'model_Fable', label: 'Weekly Fable', percent: 64, resetsAt: now + 100 * HOUR }, now, false)).toBe('Weekly Fable: 64% used, resets in 4d 4h (Thu 16:00)');
  });

  it('knows a window by what the agent said or by its id', () => {
    expect(windowMs({ id: 'five_hour', label: '', percent: 0 })).toBe(5 * HOUR);
    expect(windowMs({ id: 'seven_day', label: '', percent: 0 })).toBe(168 * HOUR);
    expect(windowMs({ id: 'model_Fable', label: '', percent: 0 })).toBe(168 * HOUR);
    expect(windowMs({ id: 'codex:primary', label: '', percent: 0, windowMins: 10_080 })).toBe(168 * HOUR);
    expect(windowMs({ id: 'something', label: '', percent: 0 })).toBeUndefined();
  });

  it('gives the account in use in full and the others in one line each', () => {
    const text = limitsText('Claude Code', [
      { name: 'Work', plan: 'Ultra', inUse: true, signedIn: true, readAt: now - 60_000, limits: [
        { id: 'five_hour', label: '5-hour limit', percent: 16, resetsAt: now + 4.8 * HOUR },
        { id: 'seven_day', label: 'Weekly limit', percent: 59, resetsAt: now + 104 * HOUR },
      ] },
      { name: 'Spare', plan: 'Max', signedIn: true, readAt: now - 2 * HOUR, limits: [{ id: 'seven_day', label: 'Weekly limit', percent: 100, resetsAt: now + 30 * HOUR }] },
      { name: 'Old', signedIn: false, limits: [] },
    ], now);
    const lines = text.split('\n');
    expect(lines[0]).toBe('Now: Sun 29 Nov, 12:00 local time. A percent is the share of a window already used.');
    expect(lines[2]).toBe('This chat runs on "Work" (Ultra), Claude Code; read just now.');
    expect(lines[3]).toContain('- 5-hour window: 16% used, resets in 4h 48m (Sun 16:48). 12 points ahead of an even pace (4% by now); about 18 points an hour');
    expect(lines[4]).toContain('- Week (all models): 59% used, resets in 4d 8h (Thu 20:00).');
    expect(lines[6]).toBe('Other Claude Code accounts (Sable moves a chat to one by itself when this one is full, if the person allows it):');
    expect(lines[7]).toBe('- "Spare" (Max): Week (all models): 100% used, resets in 1d 6h (Mon 18:00) (read 2h ago).');
    expect(lines[8]).toBe('- "Old": not signed in.');
    // Nothing of a sign-in ever reaches the agent through it.
    expect(text).not.toMatch(/@|token|key/i);
  });

  it('is matched by its exact names only', () => {
    expect(isLimitsTool(LIMITS_TOOL)).toBe(true);
    expect(isLimitsTool(LIMITS_TOOL_ID)).toBe(true);
    expect(isLimitsTool(`mcp__other__${LIMITS_TOOL}`)).toBe(false);
    expect(isLimitsTool(undefined)).toBe(false);
  });
});
