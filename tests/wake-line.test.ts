/**
 * The one quiet line that heads a turn Sable woke the agent for (owner, 6 Dec: a report woke Codex and
 * it answered again with nothing to explain it): shared/wake.ts's words, and a `NoticeItem.wake` as the
 * turn's `u` head, on the desktop and the phone alike.
 */
import { describe, expect, it } from 'vitest';
import type { NoticeItem, TextItem, TimelineItem, TurnItem, UserItem } from '@shared/protocol';
import { delegateFrom, wakeWords } from '@shared/wake';
import { groupTurns, shapeOf } from '@/features/timeline/turns';
import { groupTurns as phoneGroups, shapeOf as phoneShape } from '../mobile/src/lib/turns';

describe('the line that says why a turn began', () => {
  it('says whose report woke the agent, in the conversation\'s words', () => {
    expect(wakeWords({ kind: 'report', from: ['claude'] })).toBe('After a report from Claude Code');
    expect(wakeWords({ kind: 'report', from: ['codex', 'codex'] })).toBe('After 2 reports from Codex');
    expect(wakeWords({ kind: 'report', from: ['claude', 'codex'] })).toBe('After reports from Claude Code and Codex');
    expect(wakeWords({ kind: 'report', from: ['work'] })).toBe('After tracked work ended');
    expect(wakeWords({ kind: 'report', from: ['codex', 'work'] })).toBe('After reports from Codex and tracked work');
    expect(wakeWords({ kind: 'report', from: [] })).toBe("After a sub-agent's report");
    expect(wakeWords({ kind: 'lost' })).toBe('After background work was lost');
    expect(delegateFrom('mcp__sable__delegate_to_claude')).toBe('claude');
    expect(delegateFrom('delegate_to_codex')).toBe('codex');
    expect(delegateFrom('Agent')).toBeUndefined();
  });

  let n = 0;
  const id = () => `i${++n}`;
  const user = (text: string): UserItem => ({ type: 'user', id: id(), ts: 1, text, state: 'sent', authored: true });
  const say = (text: string): TextItem => ({ type: 'text', id: id(), ts: 1, text, streaming: false });
  const end = (): TurnItem => ({ type: 'turn', id: id(), ts: 1, durationMs: 10 });
  const wake = (): NoticeItem => ({ type: 'notice', id: id(), ts: 1, variant: 'info', text: 'After a report from Claude Code', wake: { kind: 'report', from: ['claude'] } });

  /** Both turn models, the desktop's and the phone's, over the same roots. */
  function both(items: TimelineItem[], busy = false) {
    const ids = items.map((i) => i.id);
    const map = new Map(items.map((i) => [i.id, i]));
    const desk = groupTurns(ids, ids.map((i) => shapeOf(map.get(i))).join(''), busy);
    const phone = phoneGroups(ids, ids.map((i) => phoneShape(map.get(i))).join(''), busy);
    return { desk, phone };
  }

  it('heads the turn it opens, on the desktop and the phone, and only then', () => {
    const items = [user('Ship it'), say('Shipped.'), end(), wake(), say('Claude Code is done: the build passes.'), end()];
    const { desk, phone } = both(items);
    for (const groups of [desk.groups, phone.groups]) {
      expect(groups).toHaveLength(2);
      const turn = groups[1] as { kind: string; segments: { lead: string | null }[] };
      expect(turn.kind).toBe('turn');
      expect(turn.segments[0].lead).toBe(items[3].id);
    }
  });

  it('a wake that brought no work shows nothing, and a line inside a running turn heads nothing', () => {
    const lone = both([user('Ship it'), say('Shipped.'), end(), wake()]);
    expect(lone.desk.groups).toHaveLength(1);
    expect(lone.phone.groups).toHaveLength(1);
    const inside = [user('Ship it'), say('Working on it.'), wake(), say('Done.'), end()];
    const { desk } = both(inside);
    expect(desk.groups).toHaveLength(1);
    expect((desk.groups[0] as { segments: unknown[] }).segments).toHaveLength(1);
  });
});
