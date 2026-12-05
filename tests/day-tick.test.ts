import { afterEach, describe, expect, it, vi } from 'vitest';

// A time written without its day ("23:50" under an answer of today) is written again when the day
// changes (src/lib/day.ts): one timer at local midnight for every reader, so a window left open over
// night never shows yesterday's answers as today's.

afterEach(() => {
  vi.useRealTimers();
  vi.resetModules();
});

describe('the local day', () => {
  it('tells every reader once at local midnight, and the answer under it carries its day then', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 4, 23, 50));
    const { watchDay, today, dayOf } = await import('../src/lib/day');
    const { endedParts } = await import('../src/features/timeline/util');
    const ended = new Date(2026, 11, 4, 23, 45).getTime();
    const seen: string[] = [];
    const a = vi.fn(() => seen.push(endedParts(ended).day));
    const b = vi.fn();
    const offA = watchDay(a);
    const offB = watchDay(b);
    expect(endedParts(ended).day).toBe('');
    // Nine minutes on: still the same day, nothing to write again.
    vi.advanceTimersByTime(9 * 60_000);
    expect(a).not.toHaveBeenCalled();
    // Past midnight: each reader once, and what it writes then says the day.
    vi.advanceTimersByTime(2 * 60_000);
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
    expect(seen).toEqual(['Yesterday']);
    expect(today()).toBe(dayOf(new Date(2026, 11, 5, 0, 1).getTime()));
    // And again the next night, with no timer left behind once nobody reads.
    vi.advanceTimersByTime(24 * 60 * 60_000);
    expect(a).toHaveBeenCalledTimes(2);
    offA();
    offB();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a day that changed while nobody read is known to the next reader at once', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 4, 12, 0));
    const { watchDay, today, dayOf } = await import('../src/lib/day');
    const off = watchDay(() => {});
    off();
    vi.setSystemTime(new Date(2026, 11, 6, 9, 0));
    const off2 = watchDay(() => {});
    expect(today()).toBe(dayOf(Date.now()));
    off2();
  });
});
