import { describe, expect, it } from 'vitest';
import type { BridgeEvent, NoticeItem, SessionMeta, TimelineItem } from '../shared/protocol';
import { Attention, type Signal, wordsFor } from '../src/lib/attention';
import { statusLabel } from '../src/features/sidebar/status';
import { limitReached, limitTitle } from '../src/features/usage/limit-title';

const meta = (id: string, more: Partial<SessionMeta> = {}): SessionMeta =>
  ({ id, provider: 'demo', cwd: '/w', title: 'Fix the login', titleSource: 'user', model: 'm', mode: 'default', status: 'idle', createdAt: 0, updatedAt: 0, usage: { inputTokens: 0, outputTokens: 0, turns: 0 }, ...more }) as SessionMeta;
const status = (id: string, s: SessionMeta['status'], more: Partial<SessionMeta> = {}): BridgeEvent => ({ type: 'session.updated', id, patch: { status: s, ...more } });
const user = (id: string, n: number): BridgeEvent => ({ type: 'item.added', sessionId: id, item: { id: `u${n}`, type: 'user', text: 'go', ts: n } as TimelineItem });
const card = (id: string, nid: string, limit: NoticeItem['limit'], more: Partial<NoticeItem> = {}): BridgeEvent => ({ type: 'item.added', sessionId: id, item: { id: nid, type: 'notice', variant: 'error', text: 'You have reached your usage limit.', limit, ts: 9, ...more } as TimelineItem });
const decided = (id: string, nid: string, limit: NoticeItem['limit']): BridgeEvent => ({ type: 'item.patch', sessionId: id, id: nid, patch: { limit } as Partial<TimelineItem> });
const run = (a: Attention, events: BridgeEvent[]): Signal[] => events.flatMap((e) => a.feed(e));
const fresh = () => {
  const a = new Attention();
  a.seed([meta('c')]);
  return a;
};

/**
 * 2 Dec, the packaged 0.2.58, a chat on an account at its 5-hour limit while the person was on
 * home: two notifications for one event, "Failed" and three seconds later "Limit reached". The
 * turn's end at a plan limit is the card's news (the bridge decides a moment later), never a failure;
 * and the notification names the window as the card and the sidebar do.
 */
describe('a turn refused at a plan limit is said once, as the limit', () => {
  it('the turn’s error end is quiet; the decided card is the one signal', () => {
    const a = fresh();
    const before = run(a, [user('c', 1), status('c', 'running'), card('c', 'n', { window: '5-hour limit' }), status('c', 'error', { lastError: 'You have reached your usage limit.' })]);
    expect(before).toEqual([]);
    const after = run(a, [decided('c', 'n', { window: '5-hour limit', provider: 'demo', accountId: 'night' })]);
    expect(after).toEqual([{ kind: 'waiting', chat: 'c', need: { kind: 'limit', id: 'n', text: '5-hour limit reached' }, first: true }]);
    expect(wordsFor(after[0], 'Fix the login')).toEqual({ title: 'Fix the login', body: '5-hour limit reached' });
  });

  it('a chat that moves on by itself says nothing about the limit, and its next end is news again', () => {
    const a = fresh();
    run(a, [user('c', 1), status('c', 'running'), card('c', 'n', { window: '5-hour limit' }), status('c', 'error')]);
    expect(run(a, [decided('c', 'n', { window: '5-hour limit', provider: 'demo', next: 'work', moving: true })])).toEqual([]);
    expect(run(a, [status('c', 'running'), status('c', 'idle')])).toMatchObject([{ kind: 'finished' }]);
  });

  it('a failure with no limit card is still "Failed"; so is the turn after a limit', () => {
    const a = fresh();
    expect(run(a, [user('c', 1), status('c', 'running'), status('c', 'error', { lastError: 'Exit 1' })])).toEqual([{ kind: 'failed', chat: 'c', error: 'Exit 1' }]);
    run(a, [user('c', 2), status('c', 'running'), card('c', 'n', { window: '5-hour limit' }), status('c', 'error')]);
    expect(run(a, [user('c', 3), status('c', 'running'), status('c', 'error', { lastError: 'Exit 2' })])).toEqual([{ kind: 'failed', chat: 'c', error: 'Exit 2' }]);
  });

  it('a sub-agent’s limit (a card under a step) does not quiet its parent turn’s failure', () => {
    const a = fresh();
    const out = run(a, [user('c', 1), status('c', 'running'), card('c', 'n', { window: 'Weekly · Fable' }, { parentId: 'step' }), status('c', 'error', { lastError: 'Exit 1' })]);
    expect(out).toEqual([{ kind: 'failed', chat: 'c', error: 'Exit 1' }]);
  });
});

describe('one wording for a limit: the card, the sidebar, the notification', () => {
  it('a model’s week reads as the card says it, never "Weekly · Fable reached"', () => {
    expect(limitTitle('Weekly · Fable')).toBe('Fable weekly limit');
    expect(limitReached('Weekly · Fable')).toBe('Fable weekly limit reached');
    expect(limitReached('Weekly · all models')).toBe('Weekly limit reached');
    expect(limitReached('5-hour limit')).toBe('5-hour limit reached');
    expect(limitReached(undefined)).toBe('Limit reached');
    expect(limitReached('  ', 'limit reached')).toBe('limit reached');
  });

  it('the sidebar and the notification say the same words', () => {
    const s = meta('c', { status: 'error', limitWait: { id: 'n', window: 'Weekly · Fable' } });
    expect(statusLabel(s)).toBe('Waiting: Fable weekly limit reached');
    const a = fresh();
    const [sig] = run(a, [card('c', 'n', { window: 'Weekly · Fable', provider: 'claude' })]);
    expect(wordsFor(sig, 'Chat').body).toBe('Fable weekly limit reached');
    expect(statusLabel(meta('c', { limitWait: { id: 'n' } }))).toBe('Waiting: limit reached');
  });
});
