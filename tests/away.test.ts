/**
 * "While you were away" (brief N24): after at least half an hour with no sign of presence, what
 * happened per chat since the person left, from what the window already knows. The rule is pure
 * (`shared/away.ts`), one for the desktop's home and the phone's.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { BridgeEvent, SessionMeta } from '../shared/protocol';
import { AWAY_CHATS, AWAY_MS, awayFact, awayFor, awayLine, awayRows, awayState, awayWords, count, emptyLedger, marksOf, openedChat, readLedger, touch, type AwayLedger } from '../shared/away';

const T0 = 1_800_000_000_000;
const MIN = 60_000;
type Chat = Parameters<typeof marksOf>[0] extends Iterable<infer C> ? C : never;
const chat = (id: string, more: Partial<SessionMeta> & { turns?: number } = {}): Chat => {
  const { turns = 0, ...rest } = more;
  return { id, status: 'idle', updatedAt: T0, usage: { inputTokens: 0, outputTokens: 0, turns }, ...rest } as Chat;
};
const byId = (list: Chat[]) => Object.fromEntries(list.map((c) => [c.id, c]));

/** The person leaves at T0 with `before`, and comes back `mins` later to `after`. */
function night(before: Chat[], after: Chat[], mins = 8 * 60, facts: Parameters<typeof count>[1][] = []) {
  let ledger: AwayLedger = touch(emptyLedger(T0 - MIN), before, T0);
  for (const f of facts) ledger = count(ledger, f);
  ledger = touch(ledger, after, T0 + mins * MIN);
  return { ledger, rows: ledger.report ? awayRows(ledger.report, byId(after)) : [] };
}

describe('being away', () => {
  it('makes no report before half an hour, and one after', () => {
    const before = [chat('a')];
    const after = [chat('a', { turns: 2 })];
    expect(night(before, after, 29).ledger.report).toBeUndefined();
    const { ledger, rows } = night(before, after, 30);
    expect(ledger.report).toMatchObject({ from: T0, to: T0 + AWAY_MS });
    expect(rows).toHaveLength(1);
  });

  it('makes no report when nothing happened, however long', () => {
    const same = [chat('a', { turns: 3 }), chat('b', { status: 'error' })];
    expect(night(same, same, 24 * 60).ledger.report).toBeUndefined();
  });

  it('starts over with every sign of presence: what they saw happen is not news', () => {
    let ledger = touch(emptyLedger(T0), [chat('a')], T0);
    ledger = count(ledger, { chat: 'a', kind: 'limit', id: 'n1' });
    // Still here ten minutes later, the turn done: the ledger starts from here.
    ledger = touch(ledger, [chat('a', { turns: 1 })], T0 + 10 * MIN);
    expect(ledger.counts).toEqual({});
    ledger = touch(ledger, [chat('a', { turns: 1 })], T0 + 10 * MIN + AWAY_MS);
    expect(ledger.report).toBeUndefined();
  });

  it('a clock set back reports nothing', () => {
    const ledger = touch(touch(emptyLedger(T0), [chat('a')], T0), [chat('a', { turns: 9 })], T0 - 5 * 3_600_000);
    expect(ledger.report).toBeUndefined();
    expect(ledger.lastTouch).toBe(T0 - 5 * 3_600_000);
  });
});

describe('what a report lists', () => {
  it('per chat: turns finished, reports, files changed, limits and a move, and whether it still works', () => {
    const { rows } = night(
      [chat('a', { turns: 4, review: 1, accountId: 'one' })],
      [chat('a', { turns: 9, review: 6, accountId: 'two', background: 2, updatedAt: T0 + 5 })],
      8 * 60,
      [
        { chat: 'a', kind: 'report', id: 'r1' },
        { chat: 'a', kind: 'report', id: 'r2' },
        { chat: 'a', kind: 'report', id: 'r1' },
        { chat: 'a', kind: 'limit', id: 'n1' },
      ],
    );
    expect(rows).toEqual([{ chat: 'a', tone: 'calm', turns: 5, reports: 2, files: 6, limits: 1, movedTo: 'two', working: true, at: T0 + 5 }]);
    expect(awayWords(rows[0], 'Ultra4')).toEqual({ parts: ['5 turns finished', '2 reports', '6 files changed', '1 limit reached', 'moved to Ultra4', 'still working'] });
    expect(awayWords(rows[0], null).parts).toContain('moved to another account');
  });

  it('chats that wait on the person first, then those that failed, then the rest by latest activity', () => {
    const { rows } = night(
      [chat('calm1'), chat('calm2'), chat('fail', { status: 'running' }), chat('ask', { status: 'running' }), chat('limit', { status: 'running' }), chat('quiet')],
      [
        chat('calm1', { turns: 1, updatedAt: T0 + 10 }),
        chat('calm2', { turns: 2, updatedAt: T0 + 20 }),
        chat('fail', { status: 'error', updatedAt: T0 + 5 }),
        chat('ask', { status: 'awaiting', updatedAt: T0 + 1 }),
        chat('limit', { status: 'error', limitWait: { id: 'n9' }, updatedAt: T0 + 2 }),
        chat('quiet'),
      ],
    );
    expect(rows.map((r) => [r.chat, r.tone])).toEqual([
      ['limit', 'waiting'],
      ['ask', 'waiting'],
      ['fail', 'failed'],
      ['calm2', 'calm'],
      ['calm1', 'calm'],
    ]);
    expect(awayWords(rows[0])).toEqual({ lead: 'Waiting for you', parts: [] });
    expect(awayWords(rows[2])).toEqual({ lead: 'Failed', parts: [] });
    expect(awayLine(rows[3])).toBe('2 turns finished');
  });

  it('a chat that waited or had failed before they left is not news unless more happened', () => {
    const before = [chat('ask', { status: 'awaiting' }), chat('fail', { status: 'error', turns: 2 }), chat('again', { status: 'error', turns: 2 })];
    const after = [chat('ask', { status: 'awaiting' }), chat('fail', { status: 'error', turns: 2 }), chat('again', { status: 'error', turns: 3 })];
    expect(night(before, after).rows.map((r) => [r.chat, r.tone, r.turns])).toEqual([['again', 'failed', 1]]);
  });

  it('a chat that began while they were away counts from nothing', () => {
    const { rows } = night([chat('a')], [chat('a'), chat('new', { turns: 3 })]);
    expect(rows).toMatchObject([{ chat: 'new', turns: 3 }]);
  });

  it('files changed is what waits to be looked at, only when it grew', () => {
    expect(night([chat('a', { review: 4 })], [chat('a', { review: 4, turns: 1 })]).rows[0].files).toBe(0);
    expect(night([chat('a', { review: 4 })], [chat('a', { review: 2, turns: 1 })]).rows[0].files).toBe(0);
    expect(night([chat('a')], [chat('a', { review: 3 })]).rows[0].files).toBe(3);
  });

  it('reads a row as it stands now: answered since, it no longer waits; gone or archived, it is not listed', () => {
    const before = [chat('ask', { status: 'running' }), chat('gone'), chat('old')];
    const after = [chat('ask', { status: 'awaiting', turns: 1 }), chat('gone', { turns: 1 }), chat('old', { turns: 1 })];
    const { ledger } = night(before, after);
    const live = byId([chat('ask', { status: 'running', turns: 1 }), chat('old', { turns: 1, archived: true })]);
    expect(awayRows(ledger.report!, live)).toMatchObject([{ chat: 'ask', tone: 'calm', turns: 1, working: true }]);
  });

  it('is bounded, and the states are the lists own', () => {
    const many = Array.from({ length: AWAY_CHATS + 60 }, (_, i) => chat(`c${i}`, { updatedAt: T0 + i }));
    const marks = marksOf(many);
    expect(Object.keys(marks)).toHaveLength(AWAY_CHATS);
    expect(marks.c0).toBeUndefined();
    expect(awayState(chat('a', { status: 'idle', commands: 1 }))).toBe('working');
    expect(awayState(chat('a', { status: 'idle', serving: 1 }))).toBe('rest');
    expect(awayState(chat('a', { status: 'error', limitWait: { id: 'x' } }))).toBe('waiting');
    expect(marksOf([chat('arch', { archived: true })])).toEqual({});
  });
});

describe('the card goes', () => {
  it('row by row as chats are opened, and whole with the last', () => {
    const after = [chat('a', { turns: 1 }), chat('b', { turns: 1 })];
    const { ledger } = night([chat('a'), chat('b')], after);
    const live = byId(after);
    const one = openedChat(ledger.report!, 'a', live)!;
    expect(awayRows(one, live).map((r) => r.chat)).toEqual(['b']);
    // A chat the report does not list changes nothing.
    expect(openedChat(one, 'zzz', live)).toBe(one);
    expect(openedChat(one, 'b', live)).toBeUndefined();
  });

  it('a second absence while a report is open adds to it and lists its chats again', () => {
    let ledger = night([chat('a'), chat('b')], [chat('a', { turns: 1 }), chat('b', { turns: 1 })]).ledger;
    const first = ledger.report!;
    ledger = { ...ledger, report: openedChat(first, 'a', undefined)! };
    ledger = count(ledger, { chat: 'b', kind: 'report', id: 'r1' });
    ledger = touch(ledger, [chat('a', { turns: 3 }), chat('b', { turns: 1 })], ledger.lastTouch + 2 * AWAY_MS);
    expect(ledger.report!.from).toBe(first.from);
    expect(awayRows(ledger.report!, undefined).map((r) => [r.chat, r.turns, r.reports])).toEqual([
      ['a', 3, 0],
      ['b', 1, 1],
    ]);
  });
});

describe('signs of presence and counted facts, from the events the window gets anyway', () => {
  const added = (item: Record<string, unknown>): BridgeEvent => ({ type: 'item.added', sessionId: 's', item: { id: 'i', ts: T0, ...item } } as unknown as BridgeEvent);
  it("a message the person wrote on any device, and a chat read, say they are here", () => {
    expect(awayFact(added({ type: 'user', text: 'go on', authored: true }))).toEqual({ kind: 'present' });
    expect(awayFact(added({ type: 'user', text: 'from the phone', remote: true }))).toEqual({ kind: 'present' });
    expect(awayFact({ type: 'session.updated', id: 's', patch: { unread: false } } as BridgeEvent, { unread: true })).toEqual({ kind: 'present' });
    // Sable's own messages (a wake, a report, an /until failure) and a chat that was not unread are no sign.
    expect(awayFact(added({ type: 'user', text: 'hidden note' }))).toBeUndefined();
    expect(awayFact(added({ type: 'user', text: 'check failed', authored: true, until: { round: 1 } }))).toBeUndefined();
    expect(awayFact({ type: 'session.updated', id: 's', patch: { unread: false } } as BridgeEvent, { unread: false })).toBeUndefined();
    expect(awayFact({ type: 'session.updated', id: 's', patch: { status: 'idle' } } as BridgeEvent, { unread: true })).toBeUndefined();
  });

  it('a limit card and a report that came in are counted once', () => {
    expect(awayFact(added({ type: 'notice', variant: 'error', text: 'x', limit: { provider: 'demo' } }))).toEqual({ chat: 's', kind: 'limit', id: 'i' });
    expect(awayFact(added({ type: 'notice', variant: 'info', text: 'x' }))).toBeUndefined();
    expect(awayFact({ type: 'item.patch', sessionId: 's', id: 't', patch: { delegateReport: 'pending' } } as unknown as BridgeEvent)).toEqual({ chat: 's', kind: 'report', id: 't' });
    expect(awayFact({ type: 'item.patch', sessionId: 's', id: 't', patch: { result: { agent: { background: 'done' } } } } as unknown as BridgeEvent)).toEqual({ chat: 's', kind: 'report', id: 't' });
    expect(awayFact({ type: 'item.patch', sessionId: 's', id: 't', patch: { delegateReport: 'working' } } as unknown as BridgeEvent)).toBeUndefined();
    const once = count(emptyLedger(T0), { chat: 's', kind: 'report', id: 't' });
    expect(count(once, { chat: 's', kind: 'report', id: 't' })).toBe(once);
  });
});

describe('words and storage', () => {
  it('says how long', () => {
    expect(awayFor(31 * MIN)).toBe('31m');
    expect(awayFor(60 * MIN)).toBe('1h');
    expect(awayFor(440 * MIN)).toBe('7h 20m');
    expect(awayFor(51 * 60 * MIN)).toBe('2d 3h');
    expect(awayWords({ chat: 'a', tone: 'calm', turns: 1, reports: 1, files: 1, limits: 2, working: false, at: 0 }).parts).toEqual(['1 turn finished', '1 report', '1 file changed', '2 limits reached']);
  });

  it('survives a reload, and starts over from anything malformed', () => {
    const { ledger } = night([chat('a')], [chat('a', { turns: 2 })], 600, [{ chat: 'a', kind: 'limit', id: 'n1' }]);
    const back = readLedger(JSON.stringify(ledger), ledger.lastTouch + 1);
    expect(awayRows(back.report!, undefined)).toEqual(awayRows(ledger.report!, undefined));
    expect(readLedger('{', T0)).toEqual(emptyLedger(T0));
    expect(readLedger(null, T0)).toEqual(emptyLedger(T0));
    expect(readLedger(JSON.stringify({ lastTouch: T0 + 3_600_000, base: {} }), T0)).toEqual(emptyLedger(T0));
    expect(readLedger(JSON.stringify({ lastTouch: T0, base: { a: { state: 'odd' }, b: { state: 'rest', turns: 'x' } }, counts: { a: { limits: [1, 'n'], reports: 'no' } } }), T0)).toEqual({
      lastTouch: T0,
      base: { b: { turns: 0, review: 0, account: 'default', state: 'rest', at: 0 } },
      counts: { a: { limits: ['n'], reports: [] } },
    });
  });
});

describe('where it stands', () => {
  const src = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  it('on home under the composer, taking no room, and nothing asks the bridge for it', () => {
    expect(src('../src/features/home/Home.tsx')).toMatch(/<AwayCard \/>/);
    const css = src('../src/features/away/away.css');
    expect(css).toMatch(/\.away-slot \{[^}]*height: 0;/);
    expect(css).toMatch(/\.away \{[^}]*position: absolute;/);
    const store = src('../src/features/away/away-store.ts');
    expect(store).not.toMatch(/bridge\.call|setInterval|setTimeout/);
    // No new colours: tokens only.
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(/i);
  });
});
