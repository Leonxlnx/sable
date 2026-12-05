/**
 * Round 8 of the phone's design run, read as what the rules produce (mobile/src/lib/ridge.ts, band.ts, haze.ts,
 * asks.ts): the field rises into a screen's free space (a ridge as high as the free ink under the content allows,
 * a third of the screen at the most; the band's sparse cells in the free ink over the prompt bar, higher and fuller
 * while a turn runs, never where the content stands); a low light stands over a sheet's edge; a tablet lays a
 * permission's keys in one row by its own rule, and Codex's five answers in two.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('@desk/features/review/model', async () => await import('../src/features/review/model'));
vi.mock('@desk/lib/word-diff', async () => await import('../src/lib/word-diff'));

// By paths the root type check does not follow (the phone's modules resolve `@m` through their own config).
const RIDGE = '../mobile/src/lib/ridge';
const BAND = '../mobile/src/lib/band';
const HAZE = '../mobile/src/lib/haze';
const ASKS = '../mobile/src/lib/asks';
type Img = { cols: number; rows: number; ox: number; oy: number; density: Float32Array; bright: Float32Array; tint: Float32Array };
const ridge = (await import(/* @vite-ignore */ RIDGE)) as {
  RIDGE_PEAK: number;
  RIDGE_FREE_GAP: number;
  RIDGE_FREE_SHARE: number;
  seedOf: (name: string) => number;
  ridgeRaise: (free: number, screenH: number) => number;
  ridgeCanvas: (screenH: number) => number;
  ridgeImage: (width: number, height: number, cell: number, seed: number, screenH?: number, free?: number) => Img;
  ridgeThreshold: (x: number, y: number) => number;
  ridgeStep: (density: number, bright: number, thr: number) => 0 | 1 | 2;
};
const band = (await import(/* @vite-ignore */ BAND)) as {
  FREE_SHARE: number;
  FREE_SHARE_REST: number;
  FREE_GAP: number;
  FREE_MIN: number;
  FREE_FULL_LIVE: number;
  freeReach: (free: number, height: number, lift?: number) => number;
  freeCell: (up: number, reach: number, lift: number, grain: number, thr: number) => 0 | 1 | 2;
};
const haze = (await import(/* @vite-ignore */ HAZE)) as {
  SHEET_LIGHT_UP: number;
  SHEET_CELLS_UP: number;
  sheetTint: (up: number, x: number, width: number) => number;
  sheetCells: (up: number, x: number, width: number) => number;
};
const asks = (await import(/* @vite-ignore */ ASKS)) as { WIDE_ROW: number; keysInRow: (labels: string[]) => boolean; keysInWideRow: (first: string | undefined, rest: string[], denials?: number) => boolean };

const CELL = 2;
const SCREENS = ['settings', 'limits', 'accounts', 'now', 'changes'];

/** The cells the Field lights for a ridge (its own step rule and threshold). */
function lit(img: Img): Uint8Array {
  const out = new Uint8Array(img.cols * img.rows);
  for (let y = 0; y < img.rows; y++)
    for (let x = 0; x < img.cols; x++) {
      const i = y * img.cols + x;
      out[i] = ridge.ridgeStep(img.density[i], img.bright[i], ridge.ridgeThreshold(x + img.ox, y + img.oy));
    }
  return out;
}
/** The highest lit cell of each column (CSS px over the foot; 0: none). */
function tops(img: Img, cells: Uint8Array): number[] {
  return Array.from({ length: img.cols }, (_, x) => {
    for (let y = 0; y < img.rows; y++) if (cells[y * img.cols + x]) return (img.rows - y) * CELL;
    return 0;
  });
}
/** The share of lit cells between two heights over the foot. */
function share(img: Img, cells: Uint8Array, up0: number, up1: number): number {
  let n = 0;
  let on = 0;
  for (let y = 0; y < img.rows; y++) {
    const up = (img.rows - y - 0.5) * CELL;
    if (up < up0 || up >= up1) continue;
    for (let x = 0; x < img.cols; x++) {
      n++;
      if (cells[y * img.cols + x]) on++;
    }
  }
  return on / Math.max(1, n);
}

describe('the ridge rises into a screen\'s free space', () => {
  it('stands as the plain ridge where nothing is free or the content scrolls', () => {
    expect(ridge.ridgeRaise(0, 915)).toBe(1);
    expect(ridge.ridgeRaise(120, 915)).toBe(1);
  });

  it('never reaches the content: its peak ends the gap under the content\'s end, a third of the screen at the most', () => {
    for (const [free, h] of [
      [240, 915],
      [420, 915],
      [900, 915],
      [900, 1180],
    ] as const) {
      const peak = ridge.RIDGE_PEAK * Math.min(1, h / 820) * ridge.ridgeRaise(free, h);
      expect(peak).toBeLessThanOrEqual(Math.max(ridge.RIDGE_PEAK, Math.min(free - ridge.RIDGE_FREE_GAP, h * ridge.RIDGE_FREE_SHARE)) + 0.01);
    }
    // Lit cells too, on every screen: none within the gap of a content that ends 420 px over the foot.
    for (const name of SCREENS) {
      const img = ridge.ridgeImage(412, ridge.ridgeCanvas(915), CELL, ridge.seedOf(name), 915, 420);
      expect(Math.max(...tops(img, lit(img))), name).toBeLessThanOrEqual(420 - ridge.RIDGE_FREE_GAP + 12);
    }
  });

  it('with half a screen free it shows over a quarter of the height and more, off both edges, and its foot is no denser', () => {
    for (const name of SCREENS) {
      const seed = ridge.seedOf(name);
      const plain = ridge.ridgeImage(412, ridge.ridgeCanvas(915), CELL, seed, 915, 0);
      const up = ridge.ridgeImage(412, ridge.ridgeCanvas(915), CELL, seed, 915, 520);
      const a = lit(plain);
      const b = lit(up);
      const t = tops(up, b);
      expect(Math.max(...t), `${name}: peak`).toBeGreaterThanOrEqual(915 * 0.25);
      expect(Math.max(...t)).toBeLessThanOrEqual(915 * ridge.RIDGE_FREE_SHARE + 12);
      // Both sides stand (the outer 30 px): it runs off the screen's edges, no mound in the middle.
      expect(Math.max(...t.slice(0, 15)), `${name}: left`).toBeGreaterThanOrEqual(60);
      expect(Math.max(...t.slice(-15)), `${name}: right`).toBeGreaterThanOrEqual(60);
      // The same foot: the raised ridge is not a denser floor (within a twentieth of the plain one's first 24 px).
      expect(share(up, b, 0, 24), `${name}: foot`).toBeLessThanOrEqual(share(plain, a, 0, 24) + 0.05);
      // Sparse where it is new: over the plain ridge's reach under a tenth of the cells are lit.
      expect(share(up, b, 160, 300), `${name}: upper part`).toBeLessThan(0.1);
      expect(share(up, b, 160, 300)).toBeGreaterThan(0.002);
    }
  });

  it('the canvas holds the tallest ridge and the tint over it', () => {
    expect(ridge.ridgeCanvas(915)).toBeGreaterThanOrEqual(915 * ridge.RIDGE_FREE_SHARE * 1.6);
    const img = ridge.ridgeImage(412, ridge.ridgeCanvas(915), CELL, ridge.seedOf('settings'), 915, 900);
    for (let c = 0; c < img.cols; c++) expect(img.tint[c]).toBe(0);
  });
});

describe('the band\'s cells rise into the free ink over the prompt bar', () => {
  it('nothing where the content ends at the bar; a quarter of the screen at rest, a third while a turn runs', () => {
    expect(band.freeReach(0, 915)).toBe(0);
    expect(band.freeReach(band.FREE_GAP + band.FREE_MIN - 1, 915)).toBe(0);
    expect(band.freeReach(900, 915)).toBeCloseTo(915 * band.FREE_SHARE_REST, 5);
    expect(band.freeReach(900, 915, 1)).toBeCloseTo(915 * band.FREE_SHARE, 5);
    // Never into the content: the reach ends the gap under its end.
    for (const free of [40, 80, 160, 275]) for (const lift of [0, 1]) expect(band.freeReach(free, 915, lift)).toBeLessThanOrEqual(free - band.FREE_GAP);
  });

  /** The share of lit cells in a strip `up0`..`up1` px over the bar for a reach, at the grain's mean. */
  const strip = (up0: number, up1: number, reach: number, lift: number) => {
    let n = 0;
    let on = 0;
    for (let up = up0; up < up1; up += CELL)
      for (let x = 0; x < 200; x++) {
        n++;
        if (band.freeCell(up + 1, reach, lift, 1, ridge.ridgeThreshold(x, up / CELL))) on++;
      }
    return on / n;
  };

  it('sparse, thinning with height, and no cell at or over the reach (0 cells over words)', () => {
    const reach = band.freeReach(275, 915, 1);
    const shares = [0, 50, 100, 150, 200].map((up) => strip(up, up + 40, reach, 1));
    for (let i = 1; i < shares.length; i++) expect(shares[i], `strip ${i}`).toBeLessThan(shares[i - 1]);
    expect(shares[0]).toBeLessThanOrEqual(band.FREE_FULL_LIVE);
    expect(shares[0]).toBeGreaterThan(0.1);
    for (const up of [reach, reach + 2, reach + 80]) for (let x = 0; x < 400; x++) expect(band.freeCell(up, reach, 1, 1.5, ridge.ridgeThreshold(x, 3))).toBe(0);
    for (let x = 0; x < 400; x++) expect(band.freeCell(10, 0, 1, 1.5, ridge.ridgeThreshold(x, 3))).toBe(0);
  });

  it('a working chat\'s field is alive higher and fuller than a resting one', () => {
    const rest = band.freeReach(500, 915, 0);
    const live = band.freeReach(500, 915, 1);
    expect(live).toBeGreaterThan(rest + 60);
    expect(strip(0, 60, live, 1)).toBeGreaterThan(strip(0, 60, rest, 0) * 1.25);
    // Over the resting reach a working chat still has cells; a resting one has none there.
    expect(strip(rest, rest + 40, live, 1)).toBeGreaterThan(0);
    expect(strip(rest, rest + 40, rest, 0)).toBe(0);
  });
});

describe('the field over a sheet', () => {
  it('the tint stands at the sheet\'s edge across its whole width and thins to nothing above', () => {
    for (const x of [4, 100, 206, 408]) {
      expect(haze.sheetTint(0, x, 412)).toBeGreaterThan(0.1);
      expect(haze.sheetTint(0, x, 412)).toBeLessThanOrEqual(0.3);
      let last = Infinity;
      for (let up = 0; up < haze.SHEET_LIGHT_UP; up += 20) {
        const v = haze.sheetTint(up, x, 412);
        expect(v).toBeLessThan(last);
        last = v;
      }
      expect(haze.sheetTint(haze.SHEET_LIGHT_UP, x, 412)).toBe(0);
    }
  });
  it('its cells keep to the strip where the shade over a sheet is whole (58 px), sparse', () => {
    expect(haze.SHEET_CELLS_UP).toBeLessThanOrEqual(58);
    expect(haze.sheetCells(haze.SHEET_CELLS_UP, 206, 412)).toBe(0);
    expect(haze.sheetCells(0, 206, 412)).toBeLessThanOrEqual(0.2);
    expect(haze.sheetCells(0, 206, 412)).toBeGreaterThan(haze.sheetCells(30, 206, 412));
  });
});

describe('a permission\'s keys on a tablet', () => {
  it('Claude\'s answers stand in one row whenever their words fit the card, whatever the phone\'s rule says', () => {
    // The phone stacks these (28 characters do not fit half its row); a tablet's card holds them in one row.
    expect(asks.keysInRow(['Allow all edits this session', 'Deny'])).toBe(false);
    expect(asks.keysInWideRow('Allow edit', ['Allow all edits this session', 'Deny'], 1)).toBe(true);
    expect(asks.keysInWideRow('Allow once', ['Always allow Bash(npm run test:*)', 'Deny'], 1)).toBe(true);
    expect(asks.keysInWideRow('Allow', ['Deny'], 1)).toBe(true);
    expect(asks.keysInWideRow('Allow', [], 0)).toBe(true);
  });
  it('Codex\'s five answers do not: the grants take one row and the denials the next', () => {
    const rest = ['Allow for this session', 'Always allow "npm test"', 'Decline', 'Decline and stop'];
    expect(asks.keysInWideRow('Allow once', rest, 2)).toBe(false);
    // Each of the two rows fits by the same reckoning (no key is pushed out of the card).
    expect(asks.keysInWideRow('Allow once', rest.slice(0, 2), 0)).toBe(true);
    expect(asks.keysInWideRow(undefined, rest.slice(2), 2)).toBe(true);
    expect(asks.keysInWideRow('Allow once', ['Allow for this session', 'Always allow "cargo test --workspace --all-features"', 'Decline', 'Decline and stop'], 2)).toBe(false);
  });
  it('a row said to fit is never wider than the card\'s row at the keys\' widest reckoning', () => {
    // 8.6 px a character is wider than any key's 14 or 16 px Inter sets a label; 44 px of padding the widest key's.
    const width = (first: string, rest: string[]) => [first, ...rest].reduce((a, l) => a + l.length * 7.4 + 44, 0) + rest.length * 8 + 24;
    for (const [first, rest, d] of [
      ['Allow edit', ['Allow all edits this session', 'Deny'], 1],
      ['Allow once', ['Allow for this session', 'Decline'], 1],
      ['Allow once', ['Always allow Bash(git status:*) in this project', 'Deny'], 1],
    ] as const) {
      if (asks.keysInWideRow(first, [...rest], d)) expect(width(first, [...rest])).toBeLessThanOrEqual(580);
    }
  });
});
