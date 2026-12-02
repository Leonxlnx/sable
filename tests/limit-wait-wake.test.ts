/**
 * A turn the agent begins by itself (a wake, a task notification: `beginTurn` with `keepHold`) does not
 * decide an owed limit card: the chat keeps `limitWait`, and once that turn ends it waits on the person
 * again in the taskbar count. The person's own turn still leaves the card behind.
 */
import { describe, expect, it } from 'vitest';
import type { NoticeItem, SessionMeta } from '../shared/protocol';
import { SessionRuntime } from '../server/core/runtime';
import { Attention } from '../src/lib/attention';

const meta = (extra: Partial<SessionMeta> = {}): SessionMeta =>
  ({ id: 's1', provider: 'demo', cwd: '/r', title: 't', titleSource: 'auto', model: 'm', mode: 'default', status: 'idle', createdAt: 1, updatedAt: 1, usage: { inputTokens: 0, outputTokens: 0, turns: 0 }, ...extra }) as SessionMeta;

describe('a wake while a limit card is owed', () => {
  it('keeps the wait through the agent\'s own turn; the person\'s turn ends it', () => {
    const rt = new SessionRuntime(meta(), () => {}, () => {});
    const card = rt.add<NoticeItem>({ type: 'notice', variant: 'error', text: 'limit', limit: { provider: 'demo', window: '5-hour limit' } });
    expect(rt.meta.limitWait?.id).toBe(card.id);
    rt.beginTurn('Thinking', { keepHold: true });
    expect(rt.meta.limitWait?.id).toBe(card.id);
    rt.endTurn();
    expect(rt.meta.limitWait?.id).toBe(card.id);
    rt.beginTurn();
    expect(rt.meta.limitWait).toBeUndefined();
  });

  it('counts the chat as waiting again once the wake ends', () => {
    const a = new Attention();
    const m = meta({ limitWait: { id: 'n' } });
    a.seed([m]);
    expect(a.limitChats()).toEqual(['s1']);
    a.feed({ type: 'session.updated', id: 's1', patch: { status: 'running' } }, m);
    a.feed({ type: 'session.updated', id: 's1', patch: { status: 'idle' } }, { ...m, status: 'running' });
    expect(a.limitChats()).toEqual(['s1']);
  });
});
