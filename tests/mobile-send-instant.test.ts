/**
 * Phone 2.23: sending is instant, as on the desktop since 0.2.48 (`tests/send-instant.test.ts`). From the
 * press a message this phone sends at rest stands in the conversation with "Starting" under it until the
 * desktop's row is there (lib/stand-in.ts, screens/Timeline.tsx `StandIn`); a message at rest the agent
 * has not taken yet heads its running turn already (lib/turns.ts `startingTurn`, the desktop's mirrored);
 * a first send from home asks the desktop to answer at once (`session.create` `early`, passed by the
 * phone's narrowing).
 */
import { describe, expect, it, vi } from 'vitest';
import type { TimelineItem } from '@shared/protocol';
import { phoneCreate } from '../server/services/phone';

vi.mock('@desk/features/timeline/lead-in', async () => await import('../src/features/timeline/lead-in'));

const { standingEntry, rowCame } = await import('../mobile/src/lib/stand-in');
const { groupTurns, startingTurn, shapeOf } = await import('../mobile/src/lib/turns');
const desk = await import('../src/features/timeline/turns');

type Entry = Parameters<typeof standingEntry>[0][number];
const entry = (p: Partial<Entry['packet']> = {}, state: Entry['state'] = 'sending'): Entry =>
  ({ packet: { sessionId: 's', submitId: 'x1', text: 'Look at the orders query again', steer: false, ...p }, source: 's', revision: 1, returnRevision: 2, state }) as Entry;

describe('the stand-in', () => {
  it('stands for a send on its way at rest, never for a steer, another chat, a refused send, or while a turn runs', () => {
    expect(standingEntry([entry()], 's', 'idle')?.packet.submitId).toBe('x1');
    expect(standingEntry([entry()], 's', 'starting')).toBeDefined();
    expect(standingEntry([entry()], 's', undefined)).toBeDefined();
    expect(standingEntry([entry({ steer: true })], 's', 'idle')).toBeUndefined();
    expect(standingEntry([entry({ sessionId: 'other' })], 's', 'idle')).toBeUndefined();
    expect(standingEntry([entry({}, 'refused')], 's', 'idle')).toBeUndefined();
    expect(standingEntry([entry({}, 'unsure')], 's', 'idle')).toBeUndefined();
    // While a turn runs a send is queued: it lands in the tray, not in the conversation.
    expect(standingEntry([entry()], 's', 'running')).toBeUndefined();
    expect(standingEntry([entry()], 's', 'awaiting')).toBeUndefined();
  });

  it('goes when the desktop’s row with its words is there, after the root the send first saw', () => {
    const items: Record<string, TimelineItem> = {
      a: { id: 'a', ts: 1, type: 'user', text: 'Look at the orders query again', state: 'sent' } as TimelineItem,
      b: { id: 'b', ts: 2, type: 'text', text: 'Done.' } as TimelineItem,
      c: { id: 'c', ts: 3, type: 'user', text: '  Look at the orders query again ', state: 'queued' } as TimelineItem,
      p: { id: 'p', ts: 4, type: 'user', text: '', state: 'queued', attachments: [{ id: 'f', kind: 'image', name: 'a.png' }] } as TimelineItem,
    };
    // The same words earlier in the chat are not this send's row.
    expect(rowCame(entry(), ['a', 'b'], items, 'b')).toBe(false);
    expect(rowCame(entry(), ['a', 'b', 'c'], items, 'b')).toBe(true);
    // A chat that had nothing yet (a first send from home).
    expect(rowCame(entry(), ['c'], items, null)).toBe(true);
    // A message of pictures only: any later message with attachments.
    expect(rowCame(entry({ text: '' }), ['a', 'b', 'p'], items, 'b')).toBe(true);
    expect(rowCame(entry({ text: '' }), ['a', 'b'], items, 'b')).toBe(false);
  });
});

describe('a message at rest heads the turn it starts', () => {
  const items = (list: TimelineItem[]) => Object.fromEntries(list.map((it) => [it.id, it]));
  const sent = { id: 'u1', ts: 1, type: 'user', text: 'hi', state: 'sent' } as TimelineItem;
  const said = { id: 't1', ts: 2, type: 'text', text: 'Hello.' } as TimelineItem;
  const end = { id: 'e1', ts: 3, type: 'turn' } as TimelineItem;
  const waiting = { id: 'u2', ts: 4, type: 'user', text: 'Look again', state: 'queued' } as TimelineItem;
  const list = [sent, said, end, waiting];
  const ids = list.map((it) => it.id);

  it('while the chat works (or its send is on the way), as the desktop’s startingTurn does', () => {
    const map = items(list);
    const shape = ids.map((id) => shapeOf(map[id])).join('');
    expect(shape.endsWith('Q')).toBe(true);
    const loose = groupTurns(ids, shape, true);
    expect(loose.queued).toEqual(['u2']);
    const phone = startingTurn(loose, ids, shape, true);
    expect(phone.queued).toEqual([]);
    const last = phone.groups.at(-1)!;
    expect(last.kind === 'turn' && last.state).toBe('running');
    expect(last.key).toBe(desk.startingTurn(desk.groupTurns(ids, shape, true), ids, shape, true).groups.at(-1)!.key);
    // At rest with nothing on its way it stays a loose row.
    expect(startingTurn(loose, ids, shape, false)).toBe(loose);
  });
});

describe('a first send from home', () => {
  it('asks the desktop to answer at once; nothing else of the kind gets through', () => {
    expect(phoneCreate({ provider: 'demo', cwd: 'C:/w', early: true })).toMatchObject({ early: true });
    expect(phoneCreate({ provider: 'demo', cwd: 'C:/w', early: 'yes' })).not.toHaveProperty('early');
    expect(phoneCreate({ provider: 'demo', cwd: 'C:/w' })).not.toHaveProperty('early');
  });
});
