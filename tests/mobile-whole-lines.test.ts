/**
 * Cook r10 (item 2): a fade over the conversation ends on a whole line, and the jump key stands in ink at the right
 * text edge (mobile/src/lib/whole-lines.ts; Chat.tsx measures at rest and writes to the head and the cover alone).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const WHOLE = '../mobile/src/lib/whole-lines';
const w = (await import(/* @vite-ignore */ WHOLE)) as {
  FOOT_ZONE: number;
  FOOT_NEAR: number;
  LINE_AIR: number;
  LINE_MAX: number;
  GAP_FADE: number;
  headCover: (edge: number, line: { top: number; bottom: number } | null) => { cover: number; fade: number };
  footCover: (pane: number, zone: number, line: { top: number; bottom: number } | null) => number;
  probeXs: (left: number, width: number, gutter?: number) => number[];
};
const src = (rel: string) => readFileSync(new URL(`../mobile/src/${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

describe('the ink ends on a whole line', () => {
  it('under the head: a line the edge cuts is covered down to its lower edge; no line cut, a clean edge and no fade', () => {
    // a 19 px line with 7 px above the edge
    expect(w.headCover(84, { top: 77, bottom: 96 })).toEqual({ cover: 12 + w.LINE_AIR, fade: w.GAP_FADE });
    // a line that begins right under the edge, or ended above it, is whole or gone
    expect(w.headCover(84, { top: 84, bottom: 103 })).toEqual({ cover: 0, fade: 0 });
    expect(w.headCover(84, { top: 60, bottom: 84 })).toEqual({ cover: 0, fade: 0 });
    expect(w.headCover(84, null)).toEqual({ cover: 0, fade: 0 });
    // something tall that is no line (a picture) is never covered whole
    expect(w.headCover(84, { top: 20, bottom: 300 })).toEqual({ cover: 0, fade: 0 });
    // however a line stands, none of it shows under the cover and the cover is never taller than a line and its air
    for (let top = 60; top < 90; top += 0.5) {
      const line = { top, bottom: top + 22 };
      const c = w.headCover(84, line).cover;
      if (line.top < 83.5 && line.bottom > 84.5) expect(84 + c).toBeGreaterThanOrEqual(line.bottom);
      expect(c).toBeLessThanOrEqual(22 + w.LINE_AIR + 1);
    }
  });

  it('over the bar: the line the zone\'s top would cut is covered from its upper edge, else the zone alone', () => {
    const pane = 700;
    expect(w.footCover(pane, w.FOOT_ZONE, null)).toBe(w.FOOT_ZONE);
    // a line across the zone's top (644): covered from its top
    expect(w.footCover(pane, w.FOOT_ZONE, { top: 636, bottom: 655 })).toBe(64 + w.LINE_AIR);
    // a line wholly above the zone stays; one wholly inside it is under the zone already
    expect(w.footCover(pane, w.FOOT_ZONE, { top: 620, bottom: 644 })).toBe(w.FOOT_ZONE);
    expect(w.footCover(pane, w.FOOT_ZONE, { top: 650, bottom: 669 })).toBe(w.FOOT_ZONE);
    for (let top = 600; top < 700; top += 0.5) {
      const c = w.footCover(pane, w.FOOT_ZONE, { top, bottom: top + 22 });
      expect(c).toBeGreaterThanOrEqual(w.FOOT_ZONE);
      // nothing of a line shows between the cover's edge and the zone
      if (top < 643.5 && top + 22 > 644.5) expect(pane - c).toBeLessThanOrEqual(top);
    }
  });

  it('the jump key fits the ink it stands in, at the right text edge', () => {
    const css = src('styles/chat.css');
    const jump = /\.jump \{[^}]*\}/.exec(css)![0];
    expect(jump).toContain('right: var(--gutter);');
    expect(jump).toContain('bottom: calc(var(--foot-h, 0px) + 10px);');
    expect(jump).toContain('height: 36px;');
    // 10 px over the pane, the 36 px key, and air under the ink's edge
    expect(w.FOOT_ZONE).toBeGreaterThanOrEqual(10 + 36 + 8);
    // no dark zone of its own any more
    expect(css).not.toContain('.jump.glass-liquid {');
    // a tablet: on the column's text edge, not out in the margin
    expect(src('styles/base.css')).toContain('right: max(20px, calc(var(--col-pad) + 20px));');
  });

  it('Chat.tsx measures at rest and writes to the head and the cover themselves', () => {
    const chat = src('screens/Chat.tsx');
    expect(chat).toContain('lines.current = window.setTimeout(wholeLines, 180);');
    const fn = chat.slice(chat.indexOf('const wholeLines = () => {'), chat.indexOf('const settleLines = () => {'));
    expect(fn).toContain("head.style.setProperty('--head-cover'");
    expect(fn).toContain('cover.current.style.height =');
    // at the conversation's end nothing is covered; the tall zone only while the key shows
    expect(fn).toContain('const zone = gap < 2 ? 0 : jumpShown.current ? FOOT_ZONE : FOOT_NEAR;');
    // while it moves the head keeps its soft fade: the whole-line edge is laid at rest only
    expect(chat).toMatch(/const settleLines = \(\) => \{[\s\S]{0,420}laid\.current\.removeAttribute\('data-lines'\);/);
    // never an inherited value on the conversation
    expect(fn).not.toMatch(/chat\.style\.setProperty|documentElement/);
    const css = src('styles/chat.css');
    expect(css).toMatch(/\.thread-cover \{[^}]*pointer-events: none;/);
    expect(css).toMatch(/\.chat-head\[data-lines\]::after \{[^}]*var\(--head-cover, 0px\)/);
  });

  it('probes stand inside the column of words', () => {
    const xs = w.probeXs(0, 412);
    expect(Math.min(...xs)).toBeGreaterThan(20);
    expect(Math.max(...xs)).toBeLessThan(412 - 20);
  });
});
