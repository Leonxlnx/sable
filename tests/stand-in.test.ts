import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TimelineItem } from '@shared/protocol';
import { readFileSync } from 'node:fs';
import { addStandIn, dropStandIn, resetStandIns, RISE_WITHIN, scopeStandIn, standInRising, standInRose, standInRows, type StandIn } from '../src/features/timeline/stand-in';

const user = (id: string, text: string, ts: number) => ({ id, type: 'user', text, ts }) as TimelineItem;
const note = (id: string, ts: number) => ({ id, type: 'notice', text: 'Conversation compacted', ts }) as unknown as TimelineItem;

describe('a sent message stands at the end until its row is there (timeline/stand-in.ts)', () => {
  const s: StandIn = { id: 'standin:1', submitId: 'u', session: 'c1', text: 'okay  lass es mal\naufsetzen', wall: 10_000 };

  it('no row yet: lines added meanwhile (a move, a compaction) do not take its place', () => {
    const items = { a: user('a', 'earlier', 1_000), n1: note('n1', 10_500), n2: note('n2', 11_000) };
    expect(standInRows([s], 'c1', ['a', 'n1', 'n2'], items).size).toBe(0);
  });

  it('its row, seconds late and after those lines, takes it despite different whitespace', () => {
    const items = { a: user('a', 'earlier', 1_000), n1: note('n1', 10_500), u: user('u', 'okay lass es mal aufsetzen', 14_000) };
    expect(standInRows([s], 'c1', ['a', 'n1', 'u'], items).get('standin:1')).toBe('u');
  });

  it('an older message with the same words is history, never its row; another chat never is', () => {
    const old = { o: user('o', 'okay lass es mal aufsetzen', 7_999) };
    expect(standInRows([s], 'c1', ['o'], old).size).toBe(0);
    const items = { u: user('u', 'okay lass es mal aufsetzen', 12_000) };
    expect(standInRows([s], 'c2', ['u'], items).size).toBe(0);
  });

  it('two sends of the same words: each row takes one stand-in', () => {
    const t: StandIn = { ...s, id: 'standin:2', submitId: 'u2', wall: 10_100 };
    const items = { u1: user('u1', 'okay lass es mal aufsetzen', 12_000) };
    expect(standInRows([{ ...s, submitId: 'u1' }, t], 'c1', ['u1'], items).size).toBe(1);
    const both = { ...items, u2: user('u2', 'okay lass es mal aufsetzen', 12_500) };
    expect(standInRows([{ ...s, submitId: 'u1' }, t], 'c1', ['u1', 'u2'], both).size).toBe(2);
  });
});

describe('a pasted text file goes out after the words', () => {
  it('its submission still matches when the bridge row includes the pasted file', () => {
    const s: StandIn = { id: 'standin:9', submitId: 'u', session: 'c1', text: 'look at this', wall: 10_000 };
    const items = { u: user('u', 'look at this\n\n<file name="notes.txt">…</file>', 11_000) };
    expect(standInRows([s], 'c1', ['u'], items).get('standin:9')).toBe('u');
  });
});

it('another submission with a shared prefix cannot retire the stand-in; its queue receipt can', () => {
  const s = { id: 'stand', submitId: 'new', session: 'a', wall: 200, text: 'go on' };
  const items = { old: user('old','go',190) };
  expect(standInRows([s], 'a', ['old'], items).size).toBe(0);
  expect(standInRows([s], 'a', ['old'], items, [{ id: 'q', submitId: 'new', text: 'go on', createdAt: 200 }]).get('stand')).toBe('q');
});

it('a flight to a stand-in can land only on that submission', async () => {
  const { flightKey, claimable } = await import('../src/features/composer/flight');
  const flight = { ...flightKey('go on', 'timeline', 'c', 500), submitId: 'new' };
  expect(claimable(flight, 'timeline', 'go', { session: 'c', submitId: 'old' })).toBe(false);
  expect(claimable(flight, 'timeline', 'expanded command', { session: 'c', submitId: 'new' })).toBe(true);
});

describe('the line under a stand-in goes at once when its row already has its outcome', () => {
  it('a row with something after it (the turn ended in the same update, a limit card) or a row in the queue is settled', async () => {
    const { standInSettled } = await import('../src/features/timeline/stand-in');
    // The row is the conversation's end: its turn is still to come, the line stays for the handover.
    expect(standInSettled('u', ['a', 'u'])).toBe(false);
    // A limit card and the turn's end came with it: nothing works, "Thinking" must not stand under them.
    expect(standInSettled('u', ['a', 'u', 'limit', 'turn'])).toBe(true);
    // The message waits in the queue (a move runs, a hold): the tray has it.
    expect(standInSettled('q1', ['a'], [{ id: 'q1', text: 'go on', createdAt: 1 }])).toBe(true);
    expect(standInSettled('gone', ['a'])).toBe(false);
  });
  it('is what the cards read at rest', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync('src/features/timeline/StandIn.tsx', 'utf8');
    expect(src).toContain('if (busy || settled) {');
    expect(src).toContain('const lineShown = !(taken?.has(last.id) && (busy || settled));');
  });
});

describe('the conversation makes room for a sent message by a glide (stand-in.ts, Timeline.tsx)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('window', { setTimeout: (f: () => void, ms: number) => setTimeout(f, ms), clearTimeout: (id: number) => clearTimeout(id) });
    vi.stubGlobal('requestAnimationFrame', (f: () => void) => setTimeout(f, 0));
    resetStandIns();
  });
  afterEach(() => {
    resetStandIns();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  /** A stand-in handed to the conversation (its render's moment marked), and when. */
  const handed = (session: string | null, submitId: string) => {
    const s = addStandIn('go on', session, submitId)!;
    vi.advanceTimersByTime(1);
    return s;
  };

  it('the growth right after a stand-in was handed over is the card: asked without taking, taken once', () => {
    expect(standInRising('c1')).toBe(false);
    handed('c1', 'u1');
    const t = performance.now();
    expect(standInRising('c1', t)).toBe(true);
    // Asking does not take it: a frame whose observer ran before the card was laid out leaves it.
    expect(standInRising('c1', t + 40)).toBe(true);
    standInRose();
    expect(standInRising('c1', t + 41)).toBe(false);
  });

  it('growth long after it is not the card (a render that never came)', () => {
    handed('c1', 'u1');
    const t = performance.now();
    expect(standInRising('c1', t + RISE_WITHIN - 5)).toBe(true);
    expect(standInRising('c1', t + RISE_WITHIN + 2)).toBe(false);
  });

  it("only that card's own chat takes it (another conversation in the page never does), from home once its chat exists", () => {
    handed('c1', 'u1');
    expect(standInRising('c2')).toBe(false);
    expect(standInRising('c1')).toBe(true);
    standInRose();
    const home = handed(null, 'u2');
    expect(standInRising('c3')).toBe(false);
    scopeStandIn(home, 'c3');
    expect(standInRising('c3')).toBe(true);
  });

  it('a card dropped before it was drawn (a refused send) is no growth to glide for', () => {
    const s = handed('c1', 'u1');
    dropStandIn(s);
    expect(standInRising('c1')).toBe(false);
  });

  it('the view keeps its end in that frame and draws the conversation where it stood (never a step, never a scroll written per frame)', () => {
    const src = readFileSync('src/features/timeline/Timeline.tsx', 'utf8');
    const at = src.indexOf('standInRising(chat.current) && live.current');
    expect(at).toBeGreaterThan(0);
    // The branch ends where the dock's own glide begins (r03: the anchor named a branch that no longer existed, so the slice ran to the file's end).
    const end = src.indexOf('} else if (docked) {', at);
    expect(end).toBeGreaterThan(at);
    const branch = src.slice(at, end);
    // The end first, then the glide by what the view moved, on the compositor (stack-glide.ts `glideY`).
    expect(branch.split(/\s+/).join(' ')).toContain('pin(); const moved = el.scrollTop - top;');
    expect(branch).toContain('standInRose();');
    expect(branch).toContain('glideY(inner, moved, undefined, { ms: ');
    // Reduced motion and a travel already under way keep the plain end; only this chat's card, only growth below the newest words.
    expect(src.slice(at, at + 160)).toContain('!glide.current.raf && !reducedMotion() && standInBelow(inner, prevWords)');
    const below = src.slice(src.indexOf('function standInBelow('));
    expect(below.slice(0, 400)).toContain("inner.querySelector(':scope > .tg[data-standin]')");
    expect(below.slice(0, 400)).toContain('Math.abs(layoutTop(mark.el, inner) - mark.at) <= 2');
  });
});
