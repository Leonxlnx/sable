import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { endSnap, LAYOUT_UNIT, snapStyle } from '../src/features/timeline/follow';

// A long chat kept at its end while its older pages arrive. The browser rounds the scroller's largest
// offset to a whole device pixel; the end of the conversation is drawn at its own offset less that
// scroll, so it is the END's offset that must be whole (Timeline.tsx keeps a margin below one device
// pixel above the conversation). Measured in the packaged app at 125%.

/** A height as the browser reads it back: a whole number of layout units (1/64 of a device pixel). */
const asLaid = (px: number, k: number) => Math.round(px * k * LAYOUT_UNIT) / (LAYOUT_UNIT * k);

/** What the browser lays out for a margin written as `css` (px): cut down to a whole layout unit. */
const laidMargin = (css: string, k: number) => (css ? Math.floor(parseFloat(css) * k * LAYOUT_UNIT) / (LAYOUT_UNIT * k) : 0);

/** Where the conversation's end is drawn (device pixels from the scroller's top), kept at the end. */
function drawnEnd(end: number, pad: number, view: number, k: number): number {
  // What scrolls is the end's offset plus the padding under it; the scroll offset is whole device pixels.
  const scroll = Math.round((end + pad - view) * k);
  return end * k - scroll;
}

describe('the end on whole device pixels (follow.ts endSnap)', () => {
  const VIEW = 808;
  const PAD = 104;
  // The conversation's height as a long chat's pages are built above it: real heights of any fraction
  // (scratch/day7/jumps2/logs/j2-before-migrated.log, scroll heights with the fractions the rows have).
  const HEIGHTS = [5537.33, 14966.79, 24246.2, 33682.47, 43037.61, 52321.05, 61778.9, 71085.18, 80467.56, 89848.31];

  it('gives the room that makes the offset whole, below one device pixel', () => {
    for (const k of [1, 1.25, 1.5, 2, 1.25 * 0.9, 1.25 * 1.1]) {
      for (const raw of [704, 5433.33, 14862.79, 99028.85, 350414.2]) {
        const end = asLaid(raw, k);
        const e = endSnap(end, k);
        expect(e).toBeGreaterThanOrEqual(0);
        expect(e * k).toBeLessThan(1);
        const dev = (end + e) * k;
        expect(Math.abs(dev - Math.round(dev))).toBeLessThan(1e-6);
      }
    }
  });

  it('the end is drawn on one place from page to page at 125%', () => {
    const k = 1.25;
    const places = new Set<string>();
    for (const h of HEIGHTS) {
      const end = asLaid(h, k) - PAD;
      const e = endSnap(end, k);
      places.add(drawnEnd(end + e, PAD, VIEW, k).toFixed(3));
    }
    // The view's height less the dock's padding, in device pixels.
    expect([...places]).toEqual([((VIEW - PAD) * k).toFixed(3)]);
  });

  it('without it the end takes another fraction with every page (the shimmer)', () => {
    const k = 1.25;
    const places = new Set(HEIGHTS.map((h) => drawnEnd(h - PAD, PAD, VIEW, k).toFixed(2)));
    expect(places.size).toBeGreaterThan(4);
  });

  it('room added below the end instead cannot hold it: the end stands that much higher (0.2.35 as built)', () => {
    const k = 1.25;
    const places = new Set<string>();
    for (const h of HEIGHTS) {
      // The bottom padding that made the whole height a whole number of device pixels.
      const below = endSnap(h, k);
      places.add(drawnEnd(h - PAD, PAD + below, VIEW, k).toFixed(2));
    }
    expect(places.size).toBeGreaterThan(4);
  });

  it('settles: measured again it asks for the same', () => {
    const k = 1.25;
    const end = 145838.33;
    // The offset handed in never counts the room itself (Timeline.tsx measures the conversation's own box).
    expect(endSnap(end, k)).toBeCloseTo(endSnap(end, k, 0.3), 12);
  });

  it('keeps what it had when the scale cannot be read', () => {
    expect(endSnap(100.3, 0, 0.2)).toBe(0.2);
    expect(endSnap(Number.NaN, 1.25, 0.2)).toBe(0.2);
  });

  it('is written above the conversation, where it is no part of the box the view watches', () => {
    const src = readFileSync('src/features/timeline/Timeline.tsx', 'utf8');
    expect(src).toContain('inner.style.marginTop = snapStyle(e, k);');
    expect(src).not.toContain('inner.style.paddingBottom');
  });
});

describe('the room in whole layout units (follow.ts endSnap, snapStyle; wobble round 3, item 2)', () => {
  const SCALES = [1, 1.25, 1.5, 1.75, 2];

  it('is a whole number of layout units that puts the end on a whole device pixel exactly', () => {
    for (const k of SCALES) {
      for (let n = 0; n < 400; n++) {
        const units = 300000 + n * 37;
        const end = units / (LAYOUT_UNIT * k);
        const e = endSnap(end, k);
        const room = e * k * LAYOUT_UNIT;
        expect(Math.abs(room - Math.round(room))).toBeLessThan(1e-6);
        expect(Math.round(room)).toBeLessThan(LAYOUT_UNIT);
        expect((units + Math.round(room)) % LAYOUT_UNIT).toBe(0);
      }
    }
  });

  it('is written so that the browser lays out the very unit meant', () => {
    for (const k of SCALES) {
      for (let m = 0; m < LAYOUT_UNIT; m++) {
        const e = m / (LAYOUT_UNIT * k);
        expect(Math.round(laidMargin(snapStyle(e, k), k) * k * LAYOUT_UNIT)).toBe(m);
        expect(laidMargin(snapStyle(e, k), k)).toBeCloseTo(e, 9);
      }
    }
    expect(snapStyle(0, 1.25)).toBe('');
  });

  it('a warm open of wend at 100%: the turns behind the placeholder are built, the text stays on its unit', () => {
    // Measured (r02op, x1 warm wend): the conversation 4750.219 px, the room 0.781 px; the built turns 0.485 px shorter
    // than their placeholder, the scroll one pixel less; the text moved 1/64 px and one line crossed a device row.
    const k = 1;
    const VIEW = 816;
    const PAD = 126;
    const drawn = (h: number, style: string) => {
      const room = laidMargin(style, k);
      // The end kept: the largest offset, on whole device pixels; the newest words 300 px above the end of the last row.
      const scroll = Math.round((room + h - VIEW) * k) / k;
      return room + h - PAD - 300 - scroll;
    };
    const before = 4750.21875;
    const after = 4749.734375;
    const old = (h: number) => {
      const e = endSnap(h - PAD, k);
      return e ? `${e.toFixed(3)}px` : '';
    };
    // Three places: 0.781 is cut to 49 units where 50 were meant, 0.266 to its 17: the words moved a unit.
    expect(Math.abs(drawn(after, old(after)) - drawn(before, old(before)))).toBeCloseTo(1 / 64, 6);
    // In whole units: they stand.
    expect(drawn(after, snapStyle(endSnap(after - PAD, k), k))).toBe(drawn(before, snapStyle(endSnap(before - PAD, k), k)));
  });

  it('at 125% and 150% the end stands on the same unit from change to change', () => {
    for (const k of [1.25, 1.5]) {
      const places = new Set<number>();
      for (const raw of [4750.288, 4749.825, 15430.386, 15483.031, 15482.553, 14714.062]) {
        const h = asLaid(raw, k);
        const room = laidMargin(snapStyle(endSnap(h, k), k), k);
        // The end's offset in layout units, modulo a device pixel: always on its boundary.
        places.add(Math.round((room + h) * k * LAYOUT_UNIT) % LAYOUT_UNIT);
      }
      expect([...places]).toEqual([0]);
    }
  });
});
