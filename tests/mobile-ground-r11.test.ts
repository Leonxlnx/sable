/**
 * Cook r11, part two: the ground at rest and under sheets, whole lines at the fades, the ridge and the pairing
 * screen's light (mobile/src/lib/band.ts, haze.ts, ridge.ts, whole-lines.ts; styles/chat.css, changes.css, base.css).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const at = (rel: string) => '../mobile/src/' + rel;
const whole = (await import(/* @vite-ignore */ at('lib/whole-lines'))) as {
  LID_MIN: number;
  cardLid: (inkEnd: number, card: { top: number; bottom: number }) => boolean;
};
const band = (await import(/* @vite-ignore */ at('lib/band'))) as {
  FREE_FULL: number;
  FREE_FULL_LIVE: number;
  FREE_FLOOR: number;
  freeCell: (up: number, reach: number, lift: number, grain: number, thr: number) => 0 | 1 | 2;
};
const ridge = (await import(/* @vite-ignore */ at('lib/ridge'))) as { ridgePeak: (width: number, seed: number) => number };
const haze = (await import(/* @vite-ignore */ at('lib/haze'))) as { SHEET_LIGHT_UP: number };
const src = (rel: string) => readFileSync(new URL(`../mobile/src/${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

describe('whole lines and whole cards at the fades', () => {
  it("a card the head's ink cuts keeps its rim: a lid on the ink's edge, at rest, in the card's own rim", () => {
    // a card that began over the ink and goes on under it gets a lid; one that starts under the edge or is nearly gone none
    expect(whole.cardLid(101, { top: -1200, bottom: 400 })).toBe(true);
    expect(whole.cardLid(101, { top: 120, bottom: 400 })).toBe(false);
    expect(whole.cardLid(101, { top: 40, bottom: 101 + whole.LID_MIN })).toBe(false);
    const chat = src('screens/Chat.tsx');
    expect(chat).toContain("closest<HTMLElement>('.md-code, .md-table')");
    expect(chat).toContain('<span className="head-lid" aria-hidden />');
    const css = src('styles/chat.css');
    // shown only with the laid cover (dropped while the view moves), on the ink's lower edge
    expect(css).toMatch(/\.head-lid \{[^}]*display: none;[^}]*top: calc\(100% \+ var\(--head-cover, 0px\) - 1px\);[^}]*pointer-events: none;/);
    expect(css).toContain('.chat-head[data-lines][data-lid] > .head-lid {');
    expect(css).toMatch(/\.chat-head\[data-lid='table'\] > \.head-lid \{\s*--lid-rim: var\(--line-2\);/);
  });

  it('what scrolls sideways in a card runs out under a soft edge that goes once its end is reached', () => {
    const css = src('styles/chat.css');
    expect(src('lib/md.ts')).toContain('<div class="md-table"><div class="md-table-in no-drag"><table>');
    expect(css).toMatch(/\.md-table-in \{[^}]*overflow-x: auto;/);
    expect(css).toMatch(/\.md-table::after \{[^}]*pointer-events: none;/);
    // an overlay in the card's ink, never a mask on the scroller
    expect(css).not.toMatch(/\.md-(table|table-in|pre) \{[^}]*mask/);
    expect(css).toMatch(/@supports \(animation-timeline: scroll\(\)\) \{[\s\S]*scroll-timeline: --md-x x;[\s\S]*animation-timeline: --md-x;/);
    expect(css).toMatch(/@keyframes md-edge \{[\s\S]*100% \{\s*opacity: 0;/);
  });

  it('one scrim under which no word reads', () => {
    expect(src('styles/base.css')).toContain('--scrim: rgb(0 0 0 / 0.89);');
  });
});

describe('the ground', () => {
  it('the free cells: no single cells on a grid at the band\'s top, and a working chat is never thinner than one at rest', () => {
    expect(band.FREE_FULL_LIVE).toBeGreaterThanOrEqual(band.FREE_FULL);
    // far up the reach the density is under the floor: nothing, whatever the threshold
    for (let thr = 0; thr < 1; thr += 0.05) expect(band.freeCell(95, 100, 0, 1, thr)).toBe(0);
    // low in the reach cells are lit
    expect(band.freeCell(2, 100, 0, 1, 0.1)).toBeGreaterThan(0);
    expect(band.FREE_FLOOR).toBeGreaterThan(0.04);
  });

  it('a sheet keeps the field over its edge, and the diff keeps it in the ink at its foot', () => {
    expect(haze.SHEET_LIGHT_UP).toBeGreaterThanOrEqual(300);
    expect(src('styles/sheets.css')).toContain(`height: calc(${haze.SHEET_LIGHT_UP}px + var(--r-sheet) + 1px);`);
    const css = src('styles/changes.css');
    expect(css).toMatch(/--clear-foot: calc\(var\(--sab\) \+ \d+px\);/);
    expect(css).toMatch(/@property --clear-foot \{\s*syntax: '<length>';\s*inherits: false;/);
    expect(css).toMatch(/\.screen\.diff > \.foot-light \{\s*z-index: 2;/);
    expect(src('ui/Field.tsx')).toContain("getPropertyValue('--clear-foot')");
  });

  it('a ridge\'s peak stands well off the middle, and the pairing screen\'s core off its keys', () => {
    for (let seed = 1; seed < 400; seed += 7) {
      const off = Math.abs(ridge.ridgePeak(412, seed) / 412 - 0.5);
      expect(off).toBeGreaterThanOrEqual(0.18);
      expect(off).toBeLessThanOrEqual(0.26 + 1e-9);
    }
    // cook r13: the pairing screen's light centred under the mark and the keys, its core under the screen's edge
    expect(src('screens/Pair.tsx')).toContain('<Field key="up" palette="ember" amount={1.3} focusX={0.5} focusY={1.42}');
  });
});
