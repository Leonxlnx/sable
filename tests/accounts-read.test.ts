/**
 * Accounts that are easy to read: the switcher's two columns (the 5-hour window and the tightest week
 * for the model in use, then when the week ends), the Settings › Usage table's cells, the
 * line that says what Sable does at a limit, and what a pick in a chat does (move it now, or after
 * its turn, once).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RateLimit, SessionMeta } from '@shared/protocol';
import { accountColumns, modelWeekColumns, tableCells } from '../src/features/usage/columns';
import { shortReset } from '../src/features/accounts/Figures';
import { atLimitLine } from '../src/features/usage/at-limit';
import { readingAge } from '../src/features/usage/LimitsTable';
import { chatBusy, pendingMove, pickAct, pickForChat, rowAct } from '../src/features/accounts/move-pick';
import { useStore } from '../src/state/store';

const calls = vi.hoisted(() => ({ list: [] as [string, unknown][] }));
vi.mock('@/lib/bridge', () => ({ bridge: { call: vi.fn(async (method: string, params: unknown) => { calls.list.push([method, params]); return { ok: true, carried: 'conversation' }; }), on: vi.fn(), onStatus: vi.fn() } }));

const now = 1_800_000_000_000;
const H = 3_600_000;
const five = (percent: number, resetsAt?: number): RateLimit => ({ id: 'five_hour', label: '5-hour limit', percent, windowMins: 300, ...(resetsAt ? { resetsAt } : {}) });
const week = (percent: number, resetsAt = now + 3 * 24 * H): RateLimit => ({ id: 'seven_day', label: 'Weekly · all models', percent, windowMins: 10_080, resetsAt });
const opus = (percent: number, resetsAt = now + 2 * 24 * H): RateLimit => ({ id: 'seven_day_opus', label: 'Weekly · Opus', percent, windowMins: 10_080, resetsAt });

describe('the switcher’s columns', () => {
  it('reads a window never read as no cell (a dash), one not started or reset as empty', () => {
    expect(accountColumns(undefined, undefined, now)).toEqual({});
    expect(accountColumns([], { id: 'opus' }, now)).toEqual({});
    // Only the week was read: the 5-hour column is a dash, never 0%.
    const onlyWeek = accountColumns([week(40)], undefined, now);
    expect(onlyWeek.five).toBeUndefined();
    expect(onlyWeek.week?.pct).toBe(40);
    // Not started (no reset time, nothing used) and reset (its reset passed): both empty.
    expect(accountColumns([five(0), week(10)], undefined, now).five?.pct).toBe(0);
    expect(accountColumns([five(88, now - 60_000), week(10)], undefined, now).five).toMatchObject({ pct: 0 });
    expect(accountColumns([five(88, now - 60_000), week(10)], undefined, now).five?.resetsAt).toBeUndefined();
  });

  it('takes the tightest week for the model in use, and another model’s week never', () => {
    const limits = [five(20, now + H), week(40), opus(90)];
    expect(accountColumns(limits, { id: 'claude-opus-5-5', name: 'Opus 5.5' }, now).week?.limit.id).toBe('seven_day_opus');
    expect(accountColumns(limits, { id: 'claude-sonnet-5', name: 'Sonnet 5' }, now).week?.limit.id).toBe('seven_day');
    expect(accountColumns(limits, undefined, now).week?.limit.id).toBe('seven_day');
  });

  it('says when the week ends, never the 5-hour reset (account-one-figure.test.ts)', () => {
    expect(accountColumns([five(96, now + 2 * H), week(40)], undefined, now).ends).toBe(week(40).resetsAt);
    expect(accountColumns([five(10, now + 2 * H), week(40)], undefined, now).ends).toBe(week(40).resetsAt);
    expect(accountColumns([five(0), week(0)], undefined, now).ends).toBe(week(0).resetsAt);
    expect(accountColumns([five(96, now + 2 * H)], undefined, now).ends).toBeUndefined();
    expect(shortReset(2 * H + 10 * 60_000)).toBe('2h 10m');
    expect(shortReset(3 * 24 * H + 2 * H)).toBe('3d');
    expect(shortReset(45 * 60_000)).toBe('45m');
  });
});

describe('the Settings table', () => {
  it('has a column per model week the plans have, a cell where the plan has it, and when the week of all models ends', () => {
    const a = [five(20, now + H), week(40), opus(70)];
    const b = [five(5, now + 4 * H), week(10)];
    const cols = modelWeekColumns([a, b, undefined]);
    expect(cols).toEqual([{ id: 'seven_day_opus', name: 'Opus' }]);
    const ca = tableCells(a, cols.map((c) => c.id), now);
    expect([ca.five?.pct, ca.week?.pct, ca.models[0]?.pct]).toEqual([20, 40, 70]);
    expect(ca.ends).toBe(week(40).resetsAt);
    const cb = tableCells(b, cols.map((c) => c.id), now);
    expect(cb.models).toEqual([undefined]);
    expect(tableCells(undefined, ['seven_day_opus'], now)).toEqual({ five: undefined, week: undefined, models: [undefined] });
  });

  it('says a reading’s age only past ten minutes', () => {
    expect(readingAge(undefined, now)).toBeUndefined();
    expect(readingAge(now - 9 * 60_000, now)).toBeUndefined();
    expect(readingAge(now - 12 * 60_000, now)).toBe('12m');
    expect(readingAge(now - 3 * H, now)).toBe('3h');
    expect(readingAge(now - 72 * H, now)).toBe('3d');
  });

  it('says in plain words what Sable does at a limit with the settings as they are', () => {
    expect(atLimitLine({}, { severalAccounts: true })).toBe('At a limit the chat stops and its card offers another account, another model or the reset. A big chat that cannot compact first goes on from a summary when it moves.');
    expect(atLimitLine({ continueAtLimit: true }, { severalAccounts: true })).toContain('moves by itself to the next account with room for its model, the one whose week ends soonest first.');
    expect(atLimitLine({ continueAtLimit: true, accountsBy: 'manual', moveContext: 'whole' }, { severalAccounts: true })).toContain('in your order. A big chat brings its whole conversation when it moves.');
    expect(atLimitLine({ continueAtReset: true }, { severalAccounts: false })).toBe('At a limit the chat waits for the reset and then carries on by itself.');
    expect(atLimitLine({ continueAtLimit: true }, { creditsOn: ['Max2'], severalAccounts: true })).toMatch(/^At a limit Max2 goes on with credits first\. Otherwise the chat moves by itself/);
  });
});

describe('a pick in a chat', () => {
  const meta = (patch: Partial<SessionMeta>) => ({ id: 's1', provider: 'claude', accountId: 'a', status: 'idle', ...patch }) as SessionMeta;
  afterEach(() => {
    calls.list.length = 0;
  });

  it('is busy while a turn, a start, a question, sub-agents or a move run; commands do not hold it', () => {
    expect(chatBusy(meta({ status: 'running' }))).toBe(true);
    expect(chatBusy(meta({ status: 'awaiting' }))).toBe(true);
    expect(chatBusy(meta({ background: 2 }))).toBe(true);
    expect(chatBusy(meta({ moving: true }))).toBe(true);
    expect(chatBusy(meta({ commands: 1 } as Partial<SessionMeta>))).toBe(false);
    expect(pickAct(meta({}), 'a', 'a')).toBe('none');
    expect(pickAct(meta({}), 'b', 'a')).toBe('now');
    expect(pickAct(meta({ status: 'running' }), 'b', 'a')).toBe('later');
  });

  it('says on the row what it will do', () => {
    const chat = { id: 's1', provider: 'claude' as const, accountId: 'a', busy: false };
    expect(rowAct(chat, 'claude', 'a')).toBeUndefined();
    expect(rowAct(chat, 'codex', 'b')).toBeUndefined();
    expect(rowAct(chat, 'claude', 'b')).toEqual({ words: 'Move this chat', pending: false });
    expect(rowAct({ ...chat, busy: true }, 'claude', 'b')).toEqual({ words: 'After this turn', pending: false });
    expect(rowAct({ ...chat, busy: true, pending: 'b' }, 'claude', 'b')).toEqual({ words: 'After this turn', pending: true });
  });

  it('moves at once at rest; while it works the bridge keeps the wait, another pick replaces it, its own account drops it', async () => {
    useStore.setState({ sessions: { s1: meta({ status: 'running' }) } });
    expect(pickForChat('s1', 'b', 'a')).toBe('later');
    await Promise.resolve();
    expect(calls.list).toEqual([['session.setSwitchDue', { sessionId: 's1', due: { kind: 'account', accountId: 'b' } }]]);
    // What the row reads comes from the chat's own meta (the bridge's answer), in every window.
    useStore.setState({ sessions: { s1: meta({ status: 'running', switchDue: { kind: 'account', accountId: 'b' } }) } });
    expect(pendingMove(useStore.getState().sessions.s1)).toBe('b');
    pickForChat('s1', 'c', 'a');
    await Promise.resolve();
    expect(calls.list.at(-1)).toEqual(['session.setSwitchDue', { sessionId: 's1', due: { kind: 'account', accountId: 'c' } }]);
    pickForChat('s1', 'a', 'a');
    await Promise.resolve();
    expect(calls.list.at(-1)).toEqual(['session.setSwitchDue', { sessionId: 's1', due: null }]);
    // The window never moves it by itself when the chat rests: the bridge does.
    calls.list.length = 0;
    useStore.setState({ sessions: { s1: meta({ status: 'idle', switchDue: { kind: 'account', accountId: 'c' } }) } });
    await Promise.resolve();
    expect(calls.list).toEqual([]);
    // At rest a pick moves at once (and drops a wait left over).
    pickForChat('s1', 'b', 'a');
    await Promise.resolve();
    expect(calls.list).toEqual([
      ['session.setSwitchDue', { sessionId: 's1', due: null }],
      ['session.switchAccount', { sessionId: 's1', accountId: 'b', retry: false, refusalId: undefined }],
    ]);
  });
});
