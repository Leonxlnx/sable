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
  plainZone: (s: { gap: number; jump: boolean; following: boolean }) => number;
  coverHeight: (base: number, up: number) => number;
  headMayLay: (s: { busy: boolean; following: boolean }) => boolean;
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
    // (cook r13: in terms of the zone, 64 px since the jump key has its own air)
    const edge = pane - w.FOOT_ZONE;
    expect(w.footCover(pane, w.FOOT_ZONE, null)).toBe(w.FOOT_ZONE);
    // a line across the zone's top: covered from its top
    expect(w.footCover(pane, w.FOOT_ZONE, { top: edge - 8, bottom: edge + 11 })).toBe(w.FOOT_ZONE + 8 + w.LINE_AIR);
    // a line wholly above the zone stays; one wholly inside it is under the zone already
    expect(w.footCover(pane, w.FOOT_ZONE, { top: edge - 24, bottom: edge })).toBe(w.FOOT_ZONE);
    expect(w.footCover(pane, w.FOOT_ZONE, { top: edge + 6, bottom: edge + 25 })).toBe(w.FOOT_ZONE);
    for (let top = 600; top < 700; top += 0.5) {
      const c = w.footCover(pane, w.FOOT_ZONE, { top, bottom: top + 22 });
      expect(c).toBeGreaterThanOrEqual(w.FOOT_ZONE);
      // nothing of a line shows between the cover's edge and the zone
      if (top < edge - 0.5 && top + 22 > edge + 0.5) expect(pane - c).toBeLessThanOrEqual(top);
    }
  });

  it('the jump key fits the ink it stands in, at the right text edge', () => {
    const css = src('styles/chat.css');
    const jump = /\.jump \{[^}]*\}/.exec(css)![0];
    expect(jump).toContain('right: var(--gutter);');
    expect(jump).toContain('bottom: calc(var(--foot-h, 0px) + 18px);');
    expect(jump).toContain('height: 36px;');
    // cook r13: 18 px over the pane, the 36 px key, and air under the ink's edge
    expect(w.FOOT_ZONE).toBeGreaterThanOrEqual(18 + 36 + 8);
    // no dark zone of its own any more
    expect(css).not.toContain('.jump.glass-liquid {');
    // a tablet: on the column's text edge, not out in the margin
    expect(src('styles/base.css')).toContain('right: max(20px, calc(var(--col-pad) + 20px));');
  });

  it('while the view moves the ink over the bar is its plain zone: gone at the end, the key\'s from the key\'s first frame (review r10 M3, S2)', () => {
    // at the end, or while the view keeps it, nothing: the newest line stands clear of the bar
    expect(w.plainZone({ gap: 0, jump: false, following: true })).toBe(0);
    expect(w.plainZone({ gap: 30, jump: false, following: true })).toBe(0);
    expect(w.plainZone({ gap: 1, jump: true, following: false })).toBe(0);
    // the jump key showing: its whole zone, whatever the view does
    expect(w.plainZone({ gap: 900, jump: true, following: false })).toBe(w.FOOT_ZONE);
    // far back the key has its ink even when no finger let the end go (a view moved by code, a fold opened above):
    // without it the key stood on a ghost line again
    expect(w.plainZone({ gap: 900, jump: true, following: true })).toBe(w.FOOT_ZONE);
    expect(w.plainZone({ gap: 47, jump: false, following: true })).toBe(0);
    // scrolled up a little, no key: the short zone
    expect(w.plainZone({ gap: 200, jump: false, following: false })).toBe(w.FOOT_NEAR);
    // a jump to the end, frame by frame: the key's zone, then the short one once the key goes, then nothing
    const seen: number[] = [];
    for (let gap = 2000; gap >= 0; gap -= 100) seen.push(w.plainZone({ gap, jump: gap > 600, following: gap < 48 }));
    expect(seen[0]).toBe(w.FOOT_ZONE);
    expect(seen.at(-1)).toBe(0);
    for (let i = 1; i < seen.length; i++) expect(seen[i]).toBeLessThanOrEqual(seen[i - 1]);
    // the newest line ends 67 px over the bar at the end: no zone written while moving there reaches it
    expect(w.FOOT_NEAR + w.GAP_FADE).toBeLessThan(67);
    expect(w.coverHeight(120, 0)).toBe(0);
    expect(w.coverHeight(120, w.FOOT_ZONE)).toBe(120 + w.FOOT_ZONE + w.GAP_FADE);
  });

  it('the head\'s edge is never laid while a turn streams under a following view (review r10 M2)', () => {
    expect(w.headMayLay({ busy: true, following: true })).toBe(false);
    expect(w.headMayLay({ busy: true, following: false })).toBe(true);
    expect(w.headMayLay({ busy: false, following: true })).toBe(true);
  });

  it('Chat.tsx measures at rest, writes to the head and the cover themselves, and keeps the cover current while moving', () => {
    const chat = src('screens/Chat.tsx');
    expect(chat).toContain('lines.current = window.setTimeout(wholeLines, ms);');
    const fn = chat.slice(chat.indexOf('const wholeLines = () => {'), chat.indexOf('const restLines = '));
    expect(fn).toContain("head.style.setProperty('--head-cover'");
    // (cook r12: while a turn streams under a following view the stream's head keeps the edge, else it is dropped)
    expect(fn).toMatch(/if \(head && !headMayLay\(\{ busy: busyRef\.current, following: atBottom\.current \}\)\) \{\s*if \(!streamOwns\(\)\) dropHead\(\);/);
    expect(fn).toContain('const zone = plainZone({ gap, jump: jumpShown.current, following: atBottom.current });');
    // never an inherited value on the conversation
    expect(fn).not.toMatch(/chat\.style\.setProperty|documentElement/);
    // M3: once a frame while the view moves, with no probe and no layout read
    const move = chat.slice(chat.indexOf('const moveCover = (gap: number) => {'), chat.indexOf('const linesApi = useRef('));
    expect(move).toContain('putCover(coverHeight(footBase.current, plainZone({ gap, jump: jumpShown.current, following: atBottom.current })));');
    expect(move).not.toMatch(/getBoundingClientRect|lineAt|offsetHeight|scrollHeight/);
    const measure = chat.slice(chat.indexOf('const measure = () => {'));
    expect(measure.indexOf('moveCover(gap);')).toBeGreaterThan(measure.indexOf('jumpShown.current = gap > 600 || !newest;'));
    expect(measure.indexOf('moveCover(gap);')).toBeLessThan(900);
    // M2: a line arriving under a reader scrolled up drops nothing: only a follow (the view will move) does
    // (cook r12: while a turn streams the stream's head keeps the edge, so a line arriving only asks for the foot's measure)
    expect(chat).toMatch(/if \(atBottom\.current\) \{\s+followEnd\(\);\s+(keepClear\(\);\s+)?(\/\/.*\s+)?if \(linesApi\.current\.stream\(\)\) linesApi\.current\.rest\(\);\s+else linesApi\.current\.settle\(\);\s+\} else linesApi\.current\.rest\(\);/);
    const rest = chat.slice(chat.indexOf('const restLines = '), chat.indexOf('const settleLines = () => {'));
    expect(rest).not.toContain('dropHead');
    // S3: measured again once the keyboard's glide has ended
    expect(chat).toContain('linesApi.current.after(ms + 40);');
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
