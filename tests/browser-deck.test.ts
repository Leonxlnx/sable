/**
 * Every chat's Browser tab kept alive (src/features/rail/browser-backstage.ts, its rules in
 * deck-model.ts) and the hidden pages' cost (electron/guest-busy.ts): which chat's pages go when too
 * many are alive, where the box over the pane stands, and which hidden page is slowed.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { deckEntry, evictable, placedBox, type DeckEntry } from '@/features/rail/deck-model';
import { RequestFlood, toSlow } from '../electron/guest-busy';

const e = (id: string, usedAt: number, o: Partial<DeckEntry> = {}): DeckEntry => ({ id, usedAt, shown: false, working: false, ...o });

describe('which chat lets its pages go', () => {
  it('none while there is room', () => {
    expect(evictable([e('a', 1), e('b', 2), e('c', 3)], 3)).toBeUndefined();
  });

  it('the one unused longest beyond the bound', () => {
    expect(evictable([e('a', 5), e('b', 2), e('c', 9), e('d', 7)], 3)).toBe('b');
  });

  it('never the chat on screen, never one whose agent works: the bound is exceeded meanwhile', () => {
    expect(evictable([e('a', 1, { shown: true }), e('b', 2, { working: true }), e('c', 3), e('d', 4)], 3)).toBe('c');
    expect(evictable([e('a', 1, { shown: true }), e('b', 2, { working: true }), e('c', 3, { working: true })], 2)).toBeUndefined();
  });
});

describe('what holds a chat’s page', () => {
  const at = { overPane: false, onScreen: false, status: 'idle' };
  it('the chat on screen, also with its pane closed or behind another tab', () => {
    expect(deckEntry('a', 1, at)).toEqual({ id: 'a', usedAt: 1, shown: false, working: false });
    expect(deckEntry('a', 1, { ...at, onScreen: true }).shown).toBe(true);
    expect(deckEntry('a', 1, { ...at, overPane: true }).shown).toBe(true);
    // The chat the person is in, unused longest, is not the one that goes.
    const entries = [deckEntry('a', 1, { ...at, onScreen: true }), deckEntry('b', 2, at), deckEntry('c', 3, at), deckEntry('d', 4, at)];
    expect(evictable(entries, 3)).toBe('b');
  });
  it('a turn, and sub-agents that work on after it', () => {
    for (const status of ['running', 'awaiting', 'starting']) expect(deckEntry('a', 1, { ...at, status }).working).toBe(true);
    expect(deckEntry('a', 1, { ...at, background: 2 }).working).toBe(true);
    expect(deckEntry('a', 1, { ...at, background: 0 }).working).toBe(false);
    expect(evictable([deckEntry('a', 1, { ...at, background: 1 }), deckEntry('b', 2, at), deckEntry('c', 3, at)], 2)).toBe('b');
  });
  it('is how the backstage reads its entries', () => {
    const src = readFileSync('src/features/rail/browser-backstage.ts', 'utf8');
    expect(src).toMatch(/deckEntry\(id, s\.usedAt, \{ overPane: !!s\.slot && s\.active, onScreen: ui\.activeSessionId === id, status: sessions\[id\]\?\.status, background: sessions\[id\]\?\.background \}\)/);
  });
});

describe('the box over the pane', () => {
  it('is the pane as drawn, in the layout pixels of the interface zoom', () => {
    expect(placedBox({ left: 1000, top: 90, width: 450, height: 700 }, 1)).toEqual({ x: 1000, y: 90, w: 450, h: 700 });
    expect(placedBox({ left: 1250, top: 112.5, width: 500, height: 875 }, 1.25)).toEqual({ x: 1000, y: 90, w: 400, h: 700 });
    expect(placedBox({ left: 10, top: 10, width: 10, height: 10 }, 0)).toEqual({ x: 10, y: 10, w: 10, h: 10 });
  });
});

describe('a hidden page is slowed only when busy', () => {
  it('an idle hidden page is left alone (the slowing itself costs a constant share of a core)', () => {
    expect(toSlow([{ id: 1, pid: 10, hidden: true }], new Set())).toEqual([]);
  });

  it('a busy hidden page is slowed, unless a page that shows shares its process', () => {
    expect(toSlow([{ id: 1, pid: 10, hidden: true }, { id: 2, pid: 11, hidden: true }], new Set([10]))).toEqual([1]);
    expect(toSlow([{ id: 1, pid: 10, hidden: true }, { id: 2, pid: 10, hidden: false }], new Set([10]))).toEqual([]);
    expect(toSlow([{ id: 1, pid: -1, hidden: true }], new Set([-1]))).toEqual([]);
  });
});

describe('a page an agent’s tool works is never slowed', () => {
  it('counts as in use for the look, and runs at full speed from the moment the tool begins', () => {
    const main = readFileSync('electron/main.ts', 'utf8');
    expect(main).toContain('hidden: hidden.has(w.id) && !agentAt(w.id)');
    expect(main).toContain('if (on === true && hidden.has(guest.id)) throttle(guest, 1);');
    // What the look then sees: the busy page a tool works is not hidden, so it (and its process) stays fast.
    expect(toSlow([{ id: 1, pid: 10, hidden: false }, { id: 2, pid: 10, hidden: true }], new Set([10]))).toEqual([]);
  });
});

describe('the panel never makes a page of its own', () => {
  it('the Browser pane is a slot; the tab lives on in the deck and is only placed', () => {
    const rail = readFileSync('src/features/rail/Rail.tsx', 'utf8');
    expect(rail).toContain('<BrowserSlot sessionId={sessionId} active={active} />');
    expect(rail).not.toContain('<BrowserTab ');
    const tab = readFileSync('src/features/rail/BrowserTab.tsx', 'utf8');
    // No second home that takes the pages over (and loads them again) when the panel shows.
    expect(tab).not.toMatch(/releaseBackstage|backstageViews|backstage\s*[?=]/);
    const deck = readFileSync('src/features/rail/browser-backstage.ts', 'utf8');
    expect(deck).toMatch(/export const BROWSER_LIVE_MAX = 4;/);
  });
});

describe('request floods are counted per live page only', () => {
  it('a page above the limit for two seconds is stopped once', () => {
    const f = new RequestFlood(3);
    const alive = () => true;
    for (let s = 0; s < 2; s++) for (let i = 0; i < 5; i++) expect(f.count(7, s * 1000 + i, alive)).toBe(false);
    expect(f.count(7, 2000, alive)).toBe(true);
    expect(f.size).toBe(0);
  });

  it('a closed page leaves no counter behind, and a request that ends after it makes none', () => {
    const f = new RequestFlood(1_200);
    f.count(1, 0, () => true);
    f.count(2, 0, () => true);
    expect(f.size).toBe(2);
    f.forget(1);
    expect(f.size).toBe(1);
    // A late completion of the closed page's request: nothing is counted for it.
    expect(f.count(1, 10, () => false)).toBe(false);
    expect(f.size).toBe(1);
  });
});
