import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BLOOM_HILL, bloomHill, Field } from '../src/art/field';
import { BLOOM_CLEAR, bloomOf, bloomReach, BLOOM_RY, BLOOM_WIDE, SEAT_DEPTH, SEAT_MIN, seatBloom, voidOf } from '../src/features/session/void';

import { ROW_AIR, ROW_MIN, rowFor } from '../src/features/prompts/row-cut';

/**
 * Desk round 19 (`cook/briefs/desk-r19.md`, the r35 critic): the covers over the dock end where the pane does at every
 * width, the light over a short answer has a shaped top and rises higher, the waiting light reaches the card that waits,
 * an opened turn's one-row runs open straight to their row and its guide ends at its last row, a plan's "Show all"
 * row begins between two lines, and the live line's title leads.
 */
const read = (p: string) => readFileSync(p, 'utf8');
const rule = (css: string, sel: string) => {
  const i = css.indexOf(`${sel} {`);
  return i < 0 ? '' : css.slice(i, css.indexOf('}', i));
};

describe('the covers over the dock end where the pane does', () => {
  const css = read('src/features/timeline/timeline.css');

  it('lie over the column with 6 px sides, at every width (r35 wide D02b, D02c: rounded shoulders past the pane)', () => {
    for (const sel of ['.tl::after', '.tl-jump-pair::before']) {
      const r = rule(css, sel);
      expect(r).toContain('width: min(calc(var(--column) + 12px), 100%)');
      expect(r).toContain('calc(100% - 12px)');
      expect(r.match(/radial-gradient\(6px \d+px at (0|100)% 100%/g)).toHaveLength(2);
      // No width that depends on the stage beyond the column: one rule at 1280, 1440, 1920 and on a tablet.
      expect(r).not.toMatch(/radial-gradient\((24|60|120)px/);
      expect(r).not.toMatch(/vw|max-width|mask|animation/);
    }
    const covers = /\.tl-covers::before,\s*\.tl-covers::after \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(covers).toContain('width: min(calc(var(--column) + 12px), 100%)');
    const foot = /\n\.tl-covers::after \{([^}]*bottom: calc[^}]*)\}/.exec(css)?.[1] ?? '';
    expect(foot).toContain('var(--sheet) 6px, var(--sheet) calc(100% - 6px)');
  });
});

describe('the light over a short answer', () => {
  it('has a shaped top: a broad crest over the middle, a low shoulder, mirrored (r35 S03b, S06b: a straight top)', () => {
    expect(bloomHill(0)).toBeCloseTo(1 + BLOOM_HILL);
    expect(bloomHill(0.2)).toBeGreaterThan(1.1);
    expect(bloomHill(0.62)).toBeLessThan(0.8);
    // The ends a little over the shoulder.
    expect(bloomHill(1)).toBeGreaterThan(bloomHill(0.62) + 0.1);
    for (const x of [0.1, 0.33, 0.7, 0.95]) expect(bloomHill(-x)).toBeCloseTo(bloomHill(x));
  });

  it('rises higher and wider, and its crest still keeps BLOOM_CLEAR under the last line', () => {
    expect(BLOOM_RY).toBeGreaterThanOrEqual(200);
    expect(BLOOM_WIDE).toBeGreaterThan(0.74);
    const [y, ry, , , rx, tilt] = bloomOf(voidOf(300, 760, 880), false)!;
    expect(bloomReach(rx, ry, tilt)).toBeCloseTo(ry * (1 + BLOOM_HILL));
    expect(y + bloomReach(rx, ry, tilt)).toBeLessThanOrEqual(880 - 300 - BLOOM_CLEAR + 1);
    // Still a low light: about three times as wide as tall.
    expect(rx / ry).toBeGreaterThan(2.6);
  });

  it('draws its top edge at different heights across the stage, never one straight line', () => {
    const H = 900;
    const look = {
      variant: 'streaks',
      palette: 'forest',
      focus: [0.5, 0.5],
      gain: 1.6,
      speed: 0,
      seed: 3.7,
      full: true,
      react: 0,
      column: [392 / H, 110 / H, 0.82, 180 / H, 0.18],
      bloom: [300 / H, 200 / H, 0.6, 0, 600 / H, 0],
    } as never;
    const f = new Field(look);
    f.step(look, 0, 1.6);
    const mid = 1.6 / 2;
    // Where the shape's light ends going up, at a few places across it.
    const top = (dx: number) => {
      let py = 1 - 300 / H;
      while (py > 0 && f.bloomShape(mid + dx, py) > 0) py -= 0.5 / H;
      return py;
    };
    const ys = [0, 160, 300, 460].map((d) => top(d / H));
    // The crest stands highest; one height across would be a straight top.
    expect(Math.min(...ys)).toBe(ys[0]);
    expect((Math.max(...ys) - Math.min(...ys)) * H).toBeGreaterThan(40);
    // Mirrored about the centre.
    expect(Math.abs(top(-300 / H) - top(300 / H)) * H).toBeLessThan(2);
  });
});

describe('the waiting light reaches the card that waits', () => {
  it('lights the stage under a risen card in the ground’s own cells, short of its foot (r35 X-question, S03, S06)', () => {
    // X-question at 1440 x 900: the stack's top 113 px over the stage's foot, the card's foot 277.
    const b = seatBloom({ stack: 113, foot: 277 })!;
    const [y, ry, k, shift, rx, tilt] = b;
    expect(y).toBe(113);
    // Its crest (the skyline's, BLOOM_HILL) stops short of the card's foot: no glow on its rim.
    expect(y + bloomReach(rx, ry, tilt)).toBeLessThan(277 - 20);
    expect(y + bloomReach(rx, ry, tilt)).toBeGreaterThan(277 - 50);
    expect(k).toBeCloseTo(SEAT_DEPTH);
    expect(shift).toBe(0);
    expect(rx).toBeGreaterThan(3 * ry);
    // Too little room, or no risen card: none (the band under the dock speaks).
    expect(seatBloom({ stack: 113, foot: 113 + SEAT_MIN - 1 })).toBeNull();
    expect(seatBloom(null)).toBeNull();
  });

  it('is said by the seat and read by the session while the chat waits; the band stays measured to the stack', () => {
    const seat = read('src/features/prompts/seat.ts');
    expect(seat).toContain('saySeat(sessionId, next > 0 ? { stack: under - 8, foot: under + next } : null);');
    expect(seat).toContain('const nextRoom = next ? seat.offsetHeight + 8 : 0;');
    expect(read('src/features/session/SessionView.tsx')).toContain("status === 'awaiting' ? seatBloom(seat, reading) :");
    expect(read('src/art/Backdrop.tsx')).toContain('bloom={!bloom ? null : wantsImage ?');
  });
});

describe('an opened turn', () => {
  const tv = read('src/features/timeline/TurnView.tsx');
  const css = read('src/features/timeline/timeline.css');

  it('opens a run of one row straight to that row (r35 G-oversize-steps: "Thought for 1s" over "Thought 1s")', () => {
    expect(tv).toContain('const single = settled && multi && !!run && run.ids.length === 1;');
    expect(tv).toContain('const stepsOpen = settled ? open && (bare || single || runOpen) : runOpen;');
    expect(tv).toContain('{!(bare && nest && !head) && !(single && !head) && (');
    expect(tv).toContain('{head && run && !single && (');
  });

  it('ends its guide at the last row it holds', () => {
    expect(tv).toMatch(/if \(nested\(p\) && !nested\(/);
    expect(rule(css, '.tg > .tl-fold.nest.rail-end::before')).toContain('bottom: 8px');
  });

  it('lets the live line’s title lead: the interface’s size, a medium weight, full ink', () => {
    const r = /\.work-live \.work-live-title,\s*\.work-live \.work-title-old \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(r).toContain('color: var(--text)');
    expect(r).toContain('font-size: var(--t-ui)');
    expect(r).toContain('font-weight: var(--w-medium)');
  });
});

describe('a plan’s "Show all" row', () => {
  it('begins between two lines, never through one (r35 X-plan: half a line under the pill)', () => {
    // Nothing crosses the least row: it stays.
    expect(rowFor([{ top: 600, bottom: 616 }, { top: 648, bottom: 664 }], 676)).toBe(ROW_MIN);
    // A line across the row's top is taken under it whole, with its air.
    expect(rowFor([{ top: 600, bottom: 616 }, { top: 624, bottom: 640 }], 670)).toBe(670 - (624 - ROW_AIR));
    // Taking one line under can bring the top across the line before: read again.
    expect(rowFor([{ top: 618, bottom: 634 }, { top: 630, bottom: 646 }], 676)).toBe(676 - (618 - ROW_AIR));
    const css = read('src/features/prompts/prompts.css');
    const r = rule(css, '.pc-plan > .pc-fade[data-row]');
    expect(r).toContain('height: calc(var(--pc-row, 32px) + 38px)');
    expect(r).toContain('#000) 38px)');
    expect(read('src/features/prompts/PermissionCard.tsx')).toContain("'--pc-row': `${row}px`");
  });
});
