/**
 * A window against an even pace to its reset (brief N24): from the limits Sable already reads, in
 * the usage wording ("12 points ahead of an even pace"), in the account switcher's tooltip and on
 * Settings › Usage.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import type { RateLimit } from '../shared/protocol';
import { evenPace, evenPaceLine, evenPaceText, windowMinutes } from '../src/features/usage/even-pace';

const NOW = new Date(2026, 11, 4, 12, 0).getTime();
const H = 3_600_000;
const win = (id: string, percent: number, resetsIn?: number, windowMins?: number): RateLimit => ({ id, label: id, percent, resetsAt: resetsIn === undefined ? undefined : NOW + resetsIn * H, windowMins });

describe('an even pace', () => {
  it('is as many percent used as percent of the window has passed', () => {
    // Half of a 5-hour window gone: even is 50.
    expect(evenPace(win('five_hour', 62, 2.5, 300), NOW)).toMatchObject({ points: 12, side: 'ahead' });
    expect(evenPace(win('five_hour', 42, 2.5, 300), NOW)).toMatchObject({ points: 8, side: 'behind' });
    expect(evenPace(win('five_hour', 50.3, 2.5, 300), NOW)).toMatchObject({ points: 0, side: 'even' });
    // A week with two days left: five sevenths gone, 71.4.
    expect(evenPace(win('seven_day', 40, 48, 10_080), NOW)).toMatchObject({ points: 31, side: 'behind' });
  });

  it('is said in the usage wording', () => {
    expect(evenPaceLine(win('five_hour', 62, 2.5, 300), NOW)).toBe('12 points ahead of an even pace');
    expect(evenPaceLine(win('five_hour', 49, 2.5, 300), NOW)).toBe('1 point behind an even pace');
    expect(evenPaceLine(win('five_hour', 50, 2.5, 300), NOW)).toBe('On an even pace');
    expect(evenPaceText({ points: 3, side: 'ahead', even: 10 })).toBe('3 points ahead of an even pace');
  });

  it('knows the length of a window from its id when the agent gave none', () => {
    expect(windowMinutes(win('five_hour', 1))).toBe(300);
    expect(windowMinutes(win('seven_day', 1))).toBe(10_080);
    expect(windowMinutes(win('model_Fable', 1))).toBe(10_080);
    expect(windowMinutes(win('seven_day_opus', 1))).toBe(10_080);
    expect(windowMinutes(win('codex:primary', 1))).toBe(300);
    expect(windowMinutes(win('codex:secondary', 1))).toBe(10_080);
    expect(windowMinutes(win('codex:primary', 1, 1, 720))).toBe(720);
    expect(windowMinutes(win('something', 1))).toBeUndefined();
    expect(evenPaceLine(win('five_hour', 62, 2.5), NOW)).toBe('12 points ahead of an even pace');
  });

  it('says nothing where it cannot be told', () => {
    expect(evenPace(win('five_hour', 30, undefined, 300), NOW)).toBeUndefined(); // not begun
    expect(evenPace(win('five_hour', 30, -1, 300), NOW)).toBeUndefined(); // reset passed
    expect(evenPace(win('five_hour', 100, 2, 300), NOW)).toBeUndefined(); // used up: its line says so
    expect(evenPace(win('five_hour', 30, 9, 300), NOW)).toBeUndefined(); // a reset beyond the window
    expect(evenPace(win('odd', 30, 2), NOW)).toBeUndefined(); // length unknown
  });

  it('stands in the tooltip and on the Usage page, read from the limits alone', () => {
    const src = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
    expect(src('../src/features/accounts/Switcher.tsx')).toMatch(/acs-tip-pace[^\n]*\{even\}/);
    expect(src('../src/features/usage/Limits.tsx')).toMatch(/ulw-even/);
    // No request of its own: the model imports nothing that can ask the bridge.
    expect(src('../src/features/usage/even-pace.ts')).not.toMatch(/actions|bridge|useStore/);
  });
});
