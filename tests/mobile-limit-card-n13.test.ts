/**
 * Phone 2.27, from the emulator smoke of 2.26 (2 Dec):
 *  1. A turn the agent began by itself while a limit card was owed took the waiting notification's place
 *     with its live card and ended as "Done" with its own last words: nothing said the chat still waited
 *     on the person. Now the chat's notification goes back to the card's words, posted silent.
 *  2. A limit card kept its amber mark whatever was decided, and "Continue at reset" chosen on the desktop
 *     showed nowhere on the phone. Now the mark is amber only while the card is owed, and a reset wait
 *     chosen for it says "Continues at 14:05".
 *  3. A move picked "after this turn" on the desktop showed nowhere: the move sheet is reached only from
 *     the Accounts screen's Move, which a working chat's row did not offer. Now the row says "After this
 *     turn" and opens the sheet read-only.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { NoticeItem, SessionMeta } from '@shared/protocol';
import { endNote, waitChange } from '../mobile/src/lib/notes';
import { limitCardState, moveOffer, moveReadOnly } from '../mobile/src/lib/chat-rules';
import { NotePoster, type ChatNote } from '../mobile/src/lib/note-post';
import { NoteBook } from '../mobile/src/lib/note-book';

const read = (file: string) => readFileSync(path.join(__dirname, '..', file), 'utf8').replace(/\r\n/g, '\n');
const meta = (p: Partial<SessionMeta> = {}) => ({ id: 's1', title: 'Chat', provider: 'demo', status: 'idle', updatedAt: 0, cwd: 'D:/x', ...p }) as SessionMeta;

describe('a wake while a limit card is owed', () => {
  const owed = { id: 'card', window: '5-hour limit' };
  it('ends with the card\'s wait, not with "Done", and starts no second wait', () => {
    const wake = meta({ status: 'running', limitWait: owed });
    const after = meta({ status: 'idle', limitWait: owed });
    expect(waitChange(wake, after, 'card').starts).toBe(false);
    expect(endNote(after)).toBe('waiting');
    expect(endNote(meta({ status: 'error', lastError: 'x', limitWait: owed }))).toBe('waiting');
    // With no card owed a turn's end reads as ever.
    expect(endNote(meta({ status: 'idle' }))).toBe('done');
    expect(endNote(meta({ status: 'error' }))).toBe('failed');
    // Running is never a limit wait.
    expect(endNote(meta({ status: 'running', limitWait: owed }))).toBe('done');
  });

  it('the app posts it silent through the poster and Notes.java', async () => {
    const app = read('mobile/src/App.tsx');
    expect(app).toMatch(/endNote\(s\) === 'waiting'\) \{[^}]*notify\(s\.title, waitText\(s, getState\(\)\.pending\)\.text, id, 'waiting', undefined, true\)/);
    const posts: ChatNote[] = [];
    let store: string | null = null;
    const book = new NoteBook({ get: () => store, set: (v) => (store = v) }, () => 10);
    const poster = new NotePoster(
      { allowed: async () => true, prepare: async () => {}, delivered: async () => [], cancel: async () => {}, post: async (n) => void posts.push(n), clearAll: async () => {} },
      book,
      () => 10,
    );
    await poster.notify('Chat', 'Waiting: 5-hour limit reached', 's1', 'waiting');
    await poster.notify('Chat', 'Waiting: 5-hour limit reached', 's1', 'waiting', undefined, true);
    expect(posts[0].quiet).toBeUndefined();
    expect(posts[1].quiet).toBe(true);
    // The same words are one line, not two.
    expect(posts[1].lines).toEqual(['Waiting: 5-hour limit reached']);
    expect(read('mobile/src/lib/native.ts')).toContain("...(n.quiet ? { quiet: true } : {})");
    const java = read('mobile/android/app/src/main/java/io/github/leonxlnx/sable/mobile/Notes.java');
    expect(java).toContain('if (spec.optBoolean("quiet", false)) b.setSilent(true);');
  });
});

describe('a limit card on the phone', () => {
  const card = (limit: Partial<NonNullable<NoticeItem['limit']>> = {}) => ({ id: 'card', limit: { window: '5-hour limit', resetsAt: 5000, provider: 'demo', ...limit } }) as Pick<NoticeItem, 'id' | 'limit'>;
  it('is amber only while it owes a decision', () => {
    expect(limitCardState(card(), undefined)).toEqual({ owed: true });
    expect(limitCardState(card({ continuedWith: 'b' }), undefined).owed).toBe(false);
    expect(limitCardState(card({ continuedWith: 'default', atReset: true }), undefined).owed).toBe(false);
    expect(limitCardState(card({ moving: true } as never), undefined).owed).toBe(false);
  });
  it('says when it continues once "Continue at reset" was chosen for it, on the desktop or here', () => {
    const spare = { reason: 'reset', since: 1, at: 5000, refusalId: 'card', accountId: 'default' } as SessionMeta['spare'];
    expect(limitCardState(card(), spare)).toEqual({ owed: false, waits: true, waitsAt: 5000 });
    // A wait for another card, or Spare's own wait, leaves this one owed.
    expect(limitCardState(card(), { ...spare!, refusalId: 'other' }).owed).toBe(true);
    expect(limitCardState(card(), { ...spare!, reason: 'spare' } as never).owed).toBe(true);
  });
  it('the card draws its mark and line from that state', () => {
    const tl = read('mobile/src/screens/Timeline.tsx');
    expect(tl).toContain('<span className="limit-card-mark">{card.owed && <StatusMark tone="awaiting" size={12} />}</span>');
    expect(tl).toContain('`Continues at ${clock(card.waitsAt, now)}`');
  });
});

describe('a move waiting "after this turn"', () => {
  const due = { kind: 'account', accountId: 'b' } as const;
  it('shows on the chat row on the Accounts screen and opens the sheet read-only while the chat works', () => {
    expect(moveOffer(meta({ status: 'idle' }))).toBe('move');
    expect(moveOffer(meta({ status: 'running' }))).toBe(null);
    expect(moveOffer(meta({ status: 'running', switchDue: due }))).toBe('due');
    expect(moveOffer(meta({ status: 'awaiting', switchDue: due }))).toBe('due');
    expect(moveReadOnly(meta({ status: 'awaiting' }))).toBe(true);
    expect(moveReadOnly(meta({ status: 'idle', moving: true } as never))).toBe(true);
    expect(moveReadOnly(meta({ status: 'idle' }))).toBe(false);
    // Another agent's model picked after this turn is no account move: the row offers what it did.
    expect(moveOffer(meta({ status: 'running', switchDue: { kind: 'agent', provider: 'codex' } }))).toBe(null);
    const src = read('mobile/src/screens/Accounts.tsx');
    // (cook r12: a move that waits says when, in the desktop's words: "At 04:14" for a held one, else "After this turn")
    expect(src).toContain("{due ? due.row : moveOffer(s) === 'due' ? 'After this turn' : 'Move'}");
    expect(src).toContain('if (here || busy || !s || still) return;');
    expect(src).toContain('aria-disabled={(still && !here) || undefined}');
  });
});
