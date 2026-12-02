/**
 * A chat waiting on a limit card is one state everywhere: waiting on the person (amber), "Waiting: 5-hour
 * limit reached" in words, counted by the taskbar, and still so after a restart (`SessionMeta.limitWait`,
 * kept by the bridge, cleared when the card is decided, removed or a turn begins).
 */
import { describe, expect, it } from 'vitest';
import type { BridgeEvent, NoticeItem, SessionMeta } from '../shared/protocol';
import { SessionRuntime } from '../server/core/runtime';
import { statusLabel, statusTone } from '../src/features/sidebar/status';
import { Attention } from '../src/lib/attention';

const meta = (extra: Partial<SessionMeta> = {}): SessionMeta =>
  ({ id: 's1', provider: 'demo', cwd: '/r', title: 't', titleSource: 'auto', model: 'm', mode: 'default', status: 'idle', createdAt: 1, updatedAt: 1, usage: { inputTokens: 0, outputTokens: 0, turns: 0 }, ...extra }) as SessionMeta;

function make() {
  const events: BridgeEvent[] = [];
  const rt = new SessionRuntime(meta(), (e) => events.push(structuredClone(e)), () => {});
  return { rt, events };
}

describe('the bridge keeps the wait', () => {
  it('is set when the card is decided and owed, and cleared when it is carried on', () => {
    const { rt } = make();
    rt.beginTurn();
    const card = rt.add<NoticeItem>({ type: 'notice', variant: 'error', text: 'You have reached your usage limit.', limit: { origin: 'user', window: '5-hour limit' } });
    // Not decided yet: no provider on it.
    expect(rt.meta.limitWait).toBeUndefined();
    rt.endTurn('You have reached your usage limit.');
    rt.patch<NoticeItem>(card.id, { limit: { ...card.limit, provider: 'demo' } });
    expect(rt.meta.limitWait).toEqual({ id: card.id, window: '5-hour limit' });
    // Its menu filled in later: still the same wait.
    rt.patch<NoticeItem>(card.id, { limit: { ...rt.get<NoticeItem>(card.id)!.limit, others: ['b'] } });
    expect(rt.meta.limitWait?.id).toBe(card.id);
    rt.patch<NoticeItem>(card.id, { limit: { ...rt.get<NoticeItem>(card.id)!.limit, continuedWith: 'b' } });
    expect(rt.meta.limitWait).toBeUndefined();
  });

  it('a move in flight is no wait, a failed move is one again; a new turn or the card removed ends it', () => {
    const { rt, events } = make();
    const card = rt.add<NoticeItem>({ type: 'notice', variant: 'error', text: 'limit', limit: { provider: 'demo', window: 'Weekly limit' } });
    expect(rt.meta.limitWait?.id).toBe(card.id);
    rt.patch<NoticeItem>(card.id, { limit: { ...card.limit, moving: true } });
    expect(rt.meta.limitWait).toBeUndefined();
    rt.patch<NoticeItem>(card.id, { limit: { ...rt.get<NoticeItem>(card.id)!.limit, moving: undefined } });
    expect(rt.meta.limitWait?.id).toBe(card.id);
    rt.beginTurn();
    expect(rt.meta.limitWait).toBeUndefined();
    // Cleared on the wire too (App.emit turns undefined into null).
    expect(events.some((e) => e.type === 'session.updated' && 'limitWait' in e.patch && e.patch.limitWait === undefined)).toBe(true);
    rt.endTurn();
    const again = rt.add<NoticeItem>({ type: 'notice', variant: 'error', text: 'limit', limit: { provider: 'demo' } });
    expect(rt.meta.limitWait).toEqual({ id: again.id });
    rt.remove(again.id);
    expect(rt.meta.limitWait).toBeUndefined();
  });
});

describe('every place reads it the same', () => {
  it('the row: amber and waiting words, never the error of the cut turn', () => {
    const s = meta({ status: 'error', lastError: 'You have reached your usage limit.', limitWait: { id: 'n', window: '5-hour limit' } });
    expect(statusTone(s)).toBe('awaiting');
    expect(statusLabel(s)).toBe('Waiting: 5-hour limit reached');
    // After a restart the status is plain idle and the chat unread: still waiting.
    expect(statusTone(meta({ unread: true, limitWait: { id: 'n' } }))).toBe('awaiting');
    expect(statusLabel(meta({ limitWait: { id: 'n' } }))).toBe('Waiting: limit reached');
    // A turn that runs is work, whatever the old card said.
    expect(statusTone(meta({ status: 'running', limitWait: { id: 'n' } }))).toBe('working');
  });

  it('the taskbar count: seeded at start-up from the saved field, cleared with it', () => {
    const a = new Attention();
    a.seed([meta({ limitWait: { id: 'n' } })]);
    expect(a.limitChats()).toEqual(['s1']);
    // The card arriving with the chat's snapshot is no second "waiting" signal.
    expect(a.feed({ type: 'item.added', sessionId: 's1', item: { id: 'n', type: 'notice', variant: 'error', text: 'limit', ts: 1, limit: { provider: 'demo' } } as NoticeItem })).toEqual([]);
    a.feed({ type: 'session.updated', id: 's1', patch: { limitWait: null as unknown as undefined } });
    expect(a.limitChats()).toEqual([]);
  });
});
