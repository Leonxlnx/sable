/**
 * Every chat's Browser tab kept alive (src/features/rail/browser-backstage.ts, its rules in
 * deck-model.ts) and the hidden pages' cost (electron/guest-busy.ts): which chat's pages go when too
 * many are alive, where the box over the pane stands, and which hidden page is slowed.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { evictable, placedBox, type DeckEntry } from '@/features/rail/deck-model';
import { toSlow } from '../electron/guest-busy';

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
