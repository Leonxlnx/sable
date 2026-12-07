/** What each window line of the limits says, wherever it is shown (Usage page, the pane beside the account menu, the footer's tooltip, side panel). */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { LimitPace, RateLimit } from '@shared/protocol';
import { clock, duration, orderWindows, timeOf, windowLevel, windowLine } from '../src/features/usage/format';

const NOW = new Date(2026, 10, 18, 12, 0).getTime();
const H = 3_600_000;
const win = (id: string, percent: number, resetsIn?: number, windowMins = 300, label = id): RateLimit => ({ id, label, percent, resetsAt: resetsIn === undefined ? undefined : NOW + resetsIn * H, windowMins });
const pace = (p: Partial<LimitPace>): LimitPace => ({ perHour: 2, ...p }) as LimitPace;

describe('window lines', () => {
  it('order the 5-hour window first, then the whole week, then each model week', () => {
    const rows = [win('model_Fable', 96, 80, 10_080), win('seven_day', 56, 80, 10_080), win('five_hour', 10, 2)];
    expect(orderWindows(rows).map((l) => l.id)).toEqual(['five_hour', 'seven_day', 'model_Fable']);
  });

  // 0.3.7, the owner: few words, no sentence that restates what a figure says. A window carries at
  // most ONE line, and only where it tells what its meter, figure and reset do not.
  it('carry one line when the window runs out before its reset: when, with the amber mark', () => {
    expect(windowLine(win('w', 40, 3), pace({ fullAt: NOW + 2 * H }), NOW)).toEqual({ text: `On pace to run out at ${timeOf(NOW + 2 * H)}`, warn: true });
    // On another day the day is named and the "at" goes: "On pace to run out Thu 02:00".
    const late = NOW + 14 * H;
    expect(windowLine(win('w', 10, 30, 10_080), pace({ fullAt: late }), NOW)?.text).toBe(`On pace to run out ${clock(late, NOW)}`);
    expect(windowLine(win('w', 10, 30, 10_080), pace({ fullAt: late }), NOW)?.text).not.toMatch(/ at /);
  });

  it('carry one line when the window is used up: when it is free again, no mark (its meter is red)', () => {
    expect(windowLine(win('w', 100, 1), pace({ fullAt: NOW }), NOW)).toEqual({ text: `Free again at ${timeOf(NOW + H)}`, warn: false });
    expect(windowLine(win('w', 100, 30, 10_080), undefined, NOW)).toEqual({ text: `Free again ${clock(NOW + 30 * H, NOW)}`, warn: false });
    // Used up with no reset known: nothing to say that the red meter does not.
    expect(windowLine(win('w', 100), undefined, NOW)).toBeUndefined();
  });

  it('carry nothing otherwise: no projected share, no "steady", no even pace, no passed reset, no window not begun', () => {
    expect(windowLine(win('w', 40, 3), pace({ atReset: 66 }), NOW)).toBeUndefined();
    expect(windowLine(win('w', 40, 3), pace({ perHour: 0 }), NOW)).toBeUndefined();
    expect(windowLine(win('w', 40, 3), undefined, NOW)).toBeUndefined();
    expect(windowLine(win('w', 70, -1), pace({ atReset: 90, fullAt: NOW + H }), NOW)).toBeUndefined();
    expect(windowLine(win('w', 0), undefined, NOW)).toBeUndefined();
    // A run-out time that has passed or lies beyond the reset says nothing.
    expect(windowLine(win('w', 90, 3), pace({ fullAt: NOW - 60_000 }), NOW)).toBeUndefined();
    expect(windowLine(win('w', 90, 3), pace({ fullAt: NOW + 4 * H }), NOW)).toBeUndefined();
    expect(windowLevel(win('w', 100, -1), NOW)).toBeUndefined();
  });

  it('is one function for every place a window is shown, and the old pace words are gone', () => {
    const src = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
    // The pane beside the account menu and Settings › Usage (WindowLine), the footer's tooltip, the Usage table.
    expect(src('../src/features/usage/Limits.tsx')).toMatch(/const note = windowLine\(limit, pace, now\)/);
    expect(src('../src/features/accounts/Switcher.tsx')).toMatch(/const line = windowLine\(l, report\?\.pace\[l\.id\], now\)/);
    expect(src('../src/features/usage/LimitsTable.tsx')).toMatch(/windowLine\(l, report\?\.pace\[l\.id\], now\)/);
    for (const p of ['Limits.tsx', 'LimitsTable.tsx', 'Glance.tsx', 'format.ts', 'words.ts']) {
      const s = src(`../src/features/usage/${p}`);
      expect(s, p).not.toMatch(/points (ahead|behind)|even pace|On pace for|Steady until|Starts with your next message|evenPace|paceText|windowNote/);
    }
    expect(src('../src/features/accounts/Switcher.tsx')).not.toMatch(/even-pace|evenPace|points (ahead|behind)/);
  });

  it('use the tokens levels: amber from 80%, red at the cap', () => {
    expect(windowLevel(win('w', 79, 1), NOW)).toBeUndefined();
    expect(windowLevel(win('w', 80, 1), NOW)).toBe('amber');
    expect(windowLevel(win('w', 100, 1), NOW)).toBe('red');
  });

  it('fit the reset column', () => {
    expect(duration(20_000)).toBe('<1m');
    expect(duration(38 * 60_000)).toBe('38m');
    expect(duration(82 * 60_000)).toBe('1h 22m');
    expect(duration((4 * 24 + 16) * H)).toBe('4d 16h');
  });
});
