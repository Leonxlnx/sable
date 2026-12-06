import { describe, expect, it } from 'vitest';
import { isAllModelsWeekly, isSessionWindow } from '../shared/limit-windows';
import { mapGoLimits } from '../server/providers/opencode-map';
import { accountColumns, isBeyondWeek, isWeekWindow, tableCells } from '../src/features/usage/columns';

/**
 * OpenCode Go's windows (0.3.3 review #3): a rolling five hours, a week and a month (`mapGoLimits`). The week is the
 * account's week and the rolling window its 5-hour one; the month is neither: with 15% of the week and 45% of the
 * month used, the switcher read 45% under Week with the week's reset beside it, and Settings left the 5-hour cell
 * blank.
 */
const now = Date.UTC(2026, 11, 6, 12);
const H = 3_600_000;
const go = (parts: Record<string, { percent: number; resetsAt?: number; limited?: boolean }>) => mapGoLimits({ data: { go: parts } }).limits;
const all = go({
  rolling: { percent: 10, resetsAt: now + 2 * H },
  weekly: { percent: 15, resetsAt: now + 50 * H },
  monthly: { percent: 45, resetsAt: now + 400 * H },
});
const byId = (id: string) => all.find((l) => l.id === id)!;

describe('the shared classifiers know OpenCode Go', () => {
  it('the rolling window is the 5-hour one, the week is the week of all models, the month is neither', () => {
    expect(isSessionWindow(byId('go-rolling'))).toBe(true);
    expect(isAllModelsWeekly(byId('go-weekly'))).toBe(true);
    expect(isSessionWindow(byId('go-monthly'))).toBe(false);
    expect(isAllModelsWeekly(byId('go-monthly'))).toBe(false);
  });

  it('a month is no week, by its length or, without one, by its id', () => {
    expect(isBeyondWeek(byId('go-monthly'))).toBe(true);
    expect(isWeekWindow(byId('go-monthly'))).toBe(false);
    expect(isWeekWindow(byId('go-weekly'))).toBe(true);
    expect(isBeyondWeek({ id: 'go-monthly', label: 'Monthly', percent: 1 })).toBe(true);
    // Claude's and Codex's weeks stay weeks
    expect(isWeekWindow({ id: 'seven_day', label: 'Weekly', percent: 1 })).toBe(true);
    expect(isWeekWindow({ id: 'codex:secondary', label: 'Weekly', percent: 1, windowMins: 10_080 })).toBe(true);
  });
});

describe('the account’s row and Settings › Usage', () => {
  it('Week shows the week, never the month, and Week ends is the week’s reset', () => {
    const c = accountColumns(all, undefined, now);
    expect(c.week?.limit.id).toBe('go-weekly');
    expect(c.week?.pct).toBe(15);
    expect(c.five?.limit.id).toBe('go-rolling');
    expect(c.ends).toBe(now + 50 * H);
    expect(c.lead?.limit.id).toBe('go-weekly');
  });

  it('with only the month read, neither Week nor Week ends borrows it', () => {
    const month = go({ monthly: { percent: 45, resetsAt: now + 400 * H } });
    const c = accountColumns(month, undefined, now);
    expect(c.week).toBeUndefined();
    expect(c.five).toBeUndefined();
    expect(c.ends).toBeUndefined();
    const t = tableCells(month, [], now);
    expect(t.week).toBeUndefined();
    expect(t.five).toBeUndefined();
    expect(t.ends).toBeUndefined();
  });

  it('Settings has the 5-hour cell, the week and the week’s end', () => {
    const t = tableCells(all, [], now);
    expect(t.five?.limit.id).toBe('go-rolling');
    expect(t.five?.pct).toBe(10);
    expect(t.week?.limit.id).toBe('go-weekly');
    expect(t.ends).toBe(now + 50 * H);
  });
});
