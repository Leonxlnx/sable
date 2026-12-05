/**
 * The phone's foot band, cell by cell (mobile/src/lib/band.ts, the rule ui/Field.tsx draws with): what it
 * produces, not its source lines (review r05: the underlight gone from home, the ink starting a third in along a
 * ruled line, a beat's ring cut over the bar, all passed tests that pinned lines).
 */
import { describe, expect, it } from 'vitest';

// By paths the root type check does not follow (the phone's modules resolve `@m` through their own config).
const BAND = '../mobile/src/lib/band';
const HAZE = '../mobile/src/lib/haze';
const band = (await import(/* @vite-ignore */ BAND)) as {
  inkRows: (band: { rise: number; ink?: boolean } | undefined, cell: number) => number;
  bandLight: (y: number, cutRow: number, rows: number, top: number, side: number) => number;
  bandInk: (y: number, cutRow: number, inkRise: number) => number;
  underlight: (light: number, glow: number, gain?: number) => number;
  groundCover: (ink: number, under: number) => number;
  groundMix: (ink: number, under: number, haze: number | null) => number;
  beatCell: (crest: number, wave: number, low: number, side: number, bay: number) => number;
  bandCell: (y: number, cellRow: number, level: number, beat: number) => number;
  litRows: (base: ArrayLike<number>, cols: number, rows: number, inkFrom?: number) => [number, number][];
};
const haze = (await import(/* @vite-ignore */ HAZE)) as { BAND_FULL: number; hazeAt: (up: number, h: number, s: number) => number };

// A 412 x 915 phone at the band's 2 px cells: the bar's top 120 px over the foot, the band rising 56 px above it
// (the chat's and home's FOOT_BAND), the field's amount and glow as both screens pass them.
const CELL = 2;
const ROWS = Math.ceil(915 / CELL);
const COLS = 24;
const RISE = 56;
const CUT = Math.floor((915 - 120 - RISE) / CELL);
const CELL_ROW = CUT + Math.round(RISE / CELL);
const INK_RISE = band.inkRows({ rise: RISE }, CELL);
const AMOUNT = 0.82;
const GLOW = 0.9;
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);

/** The band's light over the grid, its top wandering `top(x)` rows down, at full side strength. */
function baseOf(top: (x: number) => number): Float32Array {
  const base = new Float32Array(COLS * ROWS);
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) base[y * COLS + x] = band.bandLight(y, CUT, ROWS, top(x), 1);
  return base;
}
const drawn = (lit: [number, number][], y: number) => lit.some(([a, b]) => y >= a && y < b);

describe('the band ink comes in evenly from its first row', () => {
  it('takes the rise less the 10 px of whole ink, 48 px at the most (r07); a band with no ink has none', () => {
    expect(INK_RISE).toBe(23);
    expect(band.inkRows({ rise: 58 }, CELL)).toBe(24);
    expect(band.inkRows({ rise: 25 }, CELL)).toBe(7.5);
    expect(band.inkRows({ rise: 10 }, CELL)).toBe(1);
    expect(band.inkRows({ rise: 0, ink: false }, CELL)).toBe(0);
    expect(band.inkRows(undefined, CELL)).toBe(0);
  });

  it('its first row is drawn at a tenth of the ink or less, though the light\'s top wanders rows lower', () => {
    // The light's top wanders 2.15 to 10 rows down across the width, as the Field's lattice does on a phone.
    const base = baseOf((x) => 2.15 + (x % 8));
    for (let x = 0; x < COLS; x++) expect(base[CUT * COLS + x]).toBe(0);
    // Read by the light alone, the band's first rows would be skipped and the ink would start a third in.
    expect(drawn(band.litRows(base, COLS, ROWS), CUT)).toBe(false);
    const lit = band.litRows(base, COLS, ROWS, CUT);
    expect(drawn(lit, CUT)).toBe(true);
    const first = band.bandInk(CUT, CUT, INK_RISE);
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThanOrEqual(0.1);
    // Then a tenth a row up to whole, every row drawn, nothing above the band.
    for (let y = CUT; y < ROWS; y++) {
      expect(drawn(lit, y), `row ${y}`).toBe(true);
      expect(band.bandInk(y, CUT, INK_RISE) - band.bandInk(y - 1, CUT, INK_RISE)).toBeLessThanOrEqual(0.1 + 1e-9);
    }
    expect(band.bandInk(CUT + INK_RISE - 1, CUT, INK_RISE)).toBe(1);
    expect(band.bandInk(CUT - 1, CUT, INK_RISE)).toBe(0);
    expect(drawn(lit, CUT - 1)).toBe(false);
  });

  it('a band with no ink draws only the rows its light reaches', () => {
    const base = baseOf(() => 4);
    expect(band.litRows(base, COLS, ROWS, -1)[0][0]).toBe(CUT + 4);
  });
});

describe('the ground under the bar', () => {
  // The middle of the reach, at the screen's foot.
  const light = band.bandLight(ROWS - 1, CUT, ROWS, 2.15, 1) * AMOUNT;
  const under = band.underlight(light, GLOW);

  it('is held level under the bar: the same light at the foot wherever the top wandered (no hot core)', () => {
    for (let y = ROWS - 20; y < ROWS; y++)
      for (const top of [0, 2.15, 5, 10]) {
        expect(band.bandLight(y, CUT, ROWS, top, 1)).toBe(haze.BAND_FULL);
        expect(band.bandLight(y, CUT, ROWS, top, 0.5)).toBe(haze.BAND_FULL / 2);
      }
    expect(band.bandLight(CUT - 1, CUT, ROWS, 0, 1)).toBe(0);
  });

  it('with no haze behind (home), the dock stands on lit ground, not on bare ink', () => {
    expect(under).toBeGreaterThan(0.2);
    expect(band.groundCover(1, under)).toBe(1);
    expect(band.groundMix(1, under, null)).toBeCloseTo(under, 6);
  });

  it('with a haze behind (a chat), the ground is the haze\'s own, so the two meet with no edge', () => {
    const hz = haze.hazeAt(CELL / 2, 915, 1);
    expect(band.groundMix(1, under, hz)).toBeCloseTo(hz, 6);
  });

  it('in the side margins it is ink alone; where there is no ink (a screen with no bar) it is the tint over the page', () => {
    const margin = band.underlight(band.bandLight(ROWS - 1, CUT, ROWS, 2.15, 0) * AMOUNT, GLOW);
    expect(margin).toBe(0);
    expect(band.groundMix(1, margin, null)).toBe(0);
    expect(band.groundCover(0, under)).toBeCloseTo(under, 6);
    expect(band.groundMix(0, under, null)).toBeCloseTo(1, 6);
  });
});

describe('cells over the band\'s top', () => {
  const low = (y: number) => Math.max(0, (y / ROWS - 0.35) / 0.65);
  const cellsOf = (crest: number, y: number, side = 1) => BAYER.filter((bay) => band.bandCell(y, CELL_ROW, 0, band.beatCell(crest, 0.7, low(y), side, bay)) > 0).length;

  it('the light lights none of its own between the band\'s top and its cells', () => {
    for (let y = CUT; y < CELL_ROW; y++) expect(band.bandCell(y, CELL_ROW, 2.4, 0)).toBe(0);
    expect(band.bandCell(CELL_ROW, CELL_ROW, 2.4, 0)).toBe(2);
    expect(band.bandCell(CELL_ROW, CELL_ROW, 9, 0)).toBe(3);
  });

  it('a beat\'s crest lights cells there, as over the conversation above: its ring crosses the band whole', () => {
    for (let y = CUT; y < CELL_ROW; y += 4) {
      expect(cellsOf(1, y), `row ${y}`).toBeGreaterThanOrEqual(4);
      // as many as just above the band, where the same crest passes over the words
      expect(Math.abs(cellsOf(1, y) - cellsOf(1, CUT - 1))).toBeLessThanOrEqual(2);
    }
  });

  it('with no crest, or in a side margin, a beat lights nothing', () => {
    for (let y = CUT; y < CELL_ROW; y++) {
      expect(cellsOf(0, y)).toBe(0);
      expect(cellsOf(1, y, 0)).toBe(0);
    }
  });
});
