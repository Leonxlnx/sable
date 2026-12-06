/**
 * The desktop findings of the review of 0.2.77 (cook/compare/codex-ui-0277.md) that are not the
 * conversation's motion: Find on text whose lowercase is longer (3), Find pulling the reader back
 * (4), Find blind to words streamed into an answer already shown (8), the navigator landing a jump
 * after the reader took over (9), a view built ahead left without `inert` by a press that opened
 * nothing (11). The phone's (1, 10) are in mobile-open-order.test.ts.
 */
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { countIn, FIND_REFRESH_MS, findHits, FindTally, nextIn, onReaderInput, ownEvents, spansIn } from '../src/features/session/find';
import { jumpTicket } from '../src/features/timeline/nav-model';
import { releaseAhead } from '../src/app/ahead';
import { cueOpen } from '../src/app/open-cue';

const read = (p: string) => readFileSync(p, 'utf8').replace(/\r\n/g, '\n');

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('3 Find on text whose lowercase is longer than itself', () => {
  it('gives offsets in the text itself, never past its end', () => {
    // "İ" lowercases to two code units: the old offsets ran one past the node ("foo" at 2..5 of 4).
    expect(spansIn('İfoo', 'foo')).toEqual([[1, 4]]);
    expect(spansIn('İİfoo İFOO', 'foo')).toEqual([[2, 5], [7, 10]]);
    // A match inside a folded character takes all of it.
    expect(spansIn('İx', 'i')).toEqual([[0, 1]]);
    // Characters outside the basic plane keep their two code units.
    expect(spansIn('İ😀Foo', 'foo')).toEqual([[3, 6]]);
    for (const [text, q] of [['İfoo', 'foo'], ['İİfoo İFOO', 'foo'], ['İ😀Foo', 'foo'], ['ẞ straße STRASSE', 'ss']] as const) {
      for (const [s, e] of spansIn(text, q)) {
        expect(e).toBeLessThanOrEqual(text.length);
        expect(text.slice(s, e).toLowerCase()).toContain(q.toLowerCase().slice(0, 1));
      }
    }
  });

  it('counts what it marks, and plain text is unchanged', () => {
    expect(countIn('İfoo İfoo', 'foo')).toBe(spansIn('İfoo İfoo', 'foo').length);
    expect(spansIn('Session session SESSION', 'session')).toEqual([[0, 7], [8, 15], [16, 23]]);
    expect(countIn('aaaa', 'aa')).toBe(2);
    expect(findHits([{ id: 'a', text: 'İstanbul İSTANBUL' }], 'stanbul')).toEqual([{ itemId: 'a', count: 2 }]);
  });

  it('is what the find bar builds its ranges from', () => {
    const bar = read('src/features/session/FindBar.tsx');
    const fn = bar.slice(bar.indexOf('function rangesIn('), bar.indexOf('/** Your messages and the agent'));
    expect(fn).toContain('spansIn(n.nodeValue');
    expect(fn).not.toContain('toLowerCase');
  });
});

describe("4 Find's second look at a match", () => {
  it('is called off by the reader, never by the find bar\'s own PageUp', () => {
    const scroller = new EventTarget();
    const cancel = vi.fn();
    const off = onReaderInput(scroller, cancel);
    const own = new Event('keydown');
    ownEvents.add(own);
    scroller.dispatchEvent(own);
    expect(cancel).not.toHaveBeenCalled();
    scroller.dispatchEvent(new Event('wheel'));
    expect(cancel).toHaveBeenCalledTimes(1);
    // Once is enough: nothing more is heard.
    scroller.dispatchEvent(new Event('pointerdown'));
    expect(cancel).toHaveBeenCalledTimes(1);
    off();
    for (const type of ['pointerdown', 'touchstart', 'keydown']) {
      const c = vi.fn();
      onReaderInput(scroller, c);
      scroller.dispatchEvent(new Event(type));
      expect(c).toHaveBeenCalledTimes(1);
    }
  });

  it('is armed with the reader watch and drops it with the effect', () => {
    const bar = read('src/features/session/FindBar.tsx');
    expect(bar).toContain('ownEvents.add(page);');
    expect(bar).toContain("unwatch = onReaderInput(scroller, () => window.clearTimeout(late));");
    const cleanup = bar.slice(bar.indexOf('raf = requestAnimationFrame(paint);'), bar.indexOf('}, [open, q, sessionId, current?.itemId'));
    expect(cleanup).toContain('unwatch();');
  });
});

describe('8 Find while an answer streams (and review U2: what a rerun costs)', () => {
  it('counts again only what changed, and keeps the list while nothing in it changed', () => {
    const text: Record<string, string | undefined> = { u1: 'find the session', t1: 'Working on it', t2: undefined };
    const reads: string[] = [];
    const tally = new FindTally('session', (id) => (reads.push(id), text[id]));
    const roots = ['u1', 't1'];
    expect(tally.all(roots)).toBe(true);
    expect(tally.hits).toEqual([{ itemId: 'u1', count: 1 }]);
    const before = tally.hits;
    // A word streamed into the answer: only that item is read again, and nothing changed yet.
    reads.length = 0;
    text.t1 = 'Working on it, the sess';
    expect(tally.some(['t1'], roots)).toBe(false);
    expect(reads).toEqual(['t1']);
    expect(tally.hits).toBe(before);
    // The word arrives: the answer joins the hits.
    text.t1 = 'Working on it, the session store';
    expect(tally.some(['t1'], roots)).toBe(true);
    expect(tally.hits).toEqual([{ itemId: 'u1', count: 1 }, { itemId: 't1', count: 1 }]);
    // A new root, and a removed one.
    text.t2 = 'SESSION SESSION';
    expect(tally.some(['t2'], [...roots, 't2'])).toBe(true);
    expect(tally.hits.at(-1)).toEqual({ itemId: 't2', count: 2 });
    delete text.u1;
    expect(tally.some(['u1'], ['t1', 't2'])).toBe(true);
    expect(tally.hits.map((h) => h.itemId)).toEqual(['t1', 't2']);
  });

  it('refreshes at most every FIND_REFRESH_MS, from the ids each write changed', () => {
    expect(FIND_REFRESH_MS).toBeGreaterThanOrEqual(150);
    expect(FIND_REFRESH_MS).toBeLessThanOrEqual(500);
    expect(nextIn(0, 10_000, FIND_REFRESH_MS)).toBe(0);
    expect(nextIn(1000, 1100, FIND_REFRESH_MS)).toBe(FIND_REFRESH_MS - 100);
    // Source check (the hook needs a DOM): the bar feeds the tally from changedSince, and brings a match
    // into view only when its cursor moved, never because more hits arrived.
    const bar = read('src/features/session/FindBar.tsx');
    expect(bar).toContain('const ids = p ? changedSince(d, p.rev) : null;');
    expect(bar).toContain('tally.some(dirty, d.roots)');
    expect(bar).toContain('if (broughtFor.current === cursor) return;');
  });
});

describe("9 the navigator's jump to a message not built yet", () => {
  it('lands only while no later jump, input or unmount came since', () => {
    const counter = { current: 0 };
    const first = jumpTicket(counter);
    expect(first()).toBe(true);
    const second = jumpTicket(counter);
    expect(first()).toBe(false);
    expect(second()).toBe(true);
    counter.current++; // the reader's wheel
    expect(second()).toBe(false);
  });

  it('is called off by every input of the reader, Jump to latest and unmount', () => {
    const nav = read('src/features/timeline/Navigator.tsx');
    const off = nav.slice(nav.indexOf('    const off = () => {'), nav.indexOf("for (const t of ['wheel', 'pointerdown', 'keydown', 'touchstart'] as const) sc.addEventListener"));
    expect(off).toContain('jumps.current++;');
    expect(nav).toContain('useEffect(() => () => void jumps.current++, []);');
    const jump = nav.slice(nav.indexOf('const jumpTo = useCallback('), nav.indexOf('const toEnd = useCallback('));
    expect(jump).toContain('const live = jumpTicket(jumps);');
    expect(jump).toContain('if (flight.current.index !== index || !live()) return;');
    const toEnd = nav.slice(nav.indexOf('const toEnd = useCallback('), nav.indexOf('// Alt+Up and Alt+Down'));
    expect(toEnd).toContain('jumps.current++;');
    const wheel = nav.slice(nav.indexOf('const onWheel = (e: WheelEvent) => {'), nav.indexOf("el.addEventListener('wheel', onWheel"));
    expect(wheel).toContain('jumps.current++;');
  });
});

describe('11 a view built ahead after a press that opened nothing', () => {
  function stage() {
    const attrs = new Set(['data-ahead', 'inert']);
    const view = {
      isConnected: true,
      hasAttribute: (a: string) => attrs.has(a),
      setAttribute: (a: string) => void attrs.add(a),
      removeAttribute: (a: string) => void attrs.delete(a),
    };
    const win = new EventTarget();
    vi.stubGlobal('document', { querySelector: (sel: string) => (sel === '.stage-view[data-ahead][inert]' && attrs.has('inert') && attrs.has('data-ahead') ? view : null) });
    vi.stubGlobal('window', win);
    return { attrs, win };
  }
  const settle = () => new Promise((r) => setTimeout(r, 5));

  it('is inert again when the press is cancelled', () => {
    const { attrs, win } = stage();
    releaseAhead();
    expect(attrs.has('inert')).toBe(false);
    win.dispatchEvent(new Event('pointercancel'));
    expect(attrs.has('inert')).toBe(true);
  });

  it('is inert again when the press ends on a control of the row (no chat opens)', async () => {
    const { attrs, win } = stage();
    releaseAhead();
    win.dispatchEvent(new Event('pointerup'));
    await settle();
    expect(attrs.has('inert')).toBe(true);
  });

  it('stays as it is when the click opens its chat (it becomes the view)', async () => {
    const { attrs, win } = stage();
    releaseAhead();
    win.dispatchEvent(new Event('pointerup'));
    cueOpen('b');
    await settle();
    expect(attrs.has('inert')).toBe(false);
  });
});
