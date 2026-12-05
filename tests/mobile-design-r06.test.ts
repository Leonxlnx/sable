/**
 * Round 6 of the phone's design run: the foot's light as numbers (mobile/src/lib/haze.ts, band.ts), read as
 * what the rule produces. The light runs from edge to edge and thins toward the sides by density (no place
 * where it ends, no straight side), it comes in softly at its top (no ruled edge), no cell of it stands over
 * the words, and while a turn runs the haze behind stands higher.
 */
import { describe, expect, it } from 'vitest';

const HAZE = '../mobile/src/lib/haze';
const BAND = '../mobile/src/lib/band';
const haze = (await import(/* @vite-ignore */ HAZE)) as {
  EDGE: number;
  BEAT_OVER_WORDS: boolean;
  BAND_FULL: number;
  HAZE_FULL: number;
  HAZE_FULL_UP: number;
  across: (x: number, width: number) => number;
  acrossTint: (x: number, width: number) => number;
  acrossRamp: (width: number) => number;
  hazeAt: (up: number, h: number, s: number, lift?: number) => number;
  hazeRise: (h: number) => number;
  hazeRiseUp: (h: number) => number;
  reach: (width: number, bar?: { left: number; right: number } | null) => [number, number];
  side: (x: number, r: [number, number]) => number;
};
const band = (await import(/* @vite-ignore */ BAND)) as {
  CHAT_BAND: { rise: number };
  inkRows: (band: { rise: number; ink?: boolean } | undefined, cell: number) => number;
  bandLight: (y: number, cutRow: number, rows: number, top: number, side: number) => number;
  bandInk: (y: number, cutRow: number, inkRise: number) => number;
  bandCell: (y: number, cellRow: number, level: number, beat: number) => number;
};

describe('the light across the width', () => {
  it('runs from edge to edge: whole in the middle, thinner at the sides, never gone', () => {
    for (const width of [360, 412, 820, 1180]) {
      expect(haze.across(width / 2, width)).toBe(1);
      expect(haze.across(0, width)).toBeCloseTo(haze.EDGE, 9);
      expect(haze.across(width, width)).toBeCloseTo(haze.EDGE, 9);
      for (let x = 0; x <= width; x += 4) {
        const v = haze.across(x, width);
        expect(v).toBeGreaterThanOrEqual(haze.EDGE - 1e-9);
        expect(v).toBeLessThanOrEqual(1);
        // the same from both sides
        expect(haze.across(width - x, width)).toBeCloseTo(v, 9);
      }
    }
    expect(haze.EDGE).toBeGreaterThanOrEqual(0.25);
    expect(haze.EDGE).toBeLessThanOrEqual(0.4);
  });

  it('thins without a step: no straight side anywhere (the most it changes over 4 px is a few hundredths)', () => {
    for (const width of [412, 820]) {
      let worst = 0;
      for (let x = 4; x <= width / 2; x += 4) {
        const d = haze.across(x, width) - haze.across(x - 4, width);
        expect(d).toBeGreaterThanOrEqual(0);
        worst = Math.max(worst, d);
      }
      expect(worst).toBeLessThan(0.04);
    }
  });

  it('a tablet keeps a wide level middle and uses its side margins', () => {
    const ramp = haze.acrossRamp(820);
    expect(820 - 2 * ramp).toBeGreaterThanOrEqual(340);
    // 110 px in, where the column's margin is (r05's reach gave nothing there)
    expect(haze.across(60, 820)).toBeGreaterThan(0.4);
    expect(haze.side(60, haze.reach(820, { left: 100, right: 720 }))).toBe(0);
  });

  it('the tint is gentler than the cells: more of it at the edge', () => {
    expect(haze.acrossTint(0, 412)).toBeGreaterThan(haze.across(0, 412));
    expect(haze.acrossTint(206, 412)).toBe(1);
  });
});

describe('the band under the bar', () => {
  // A 412 x 915 phone, 2 px cells; the bar's top 116 px over the foot; the band rises as the chat's does (review r07:
  // this ran at r06's 41, which no screen used any more).
  const CELL = 2;
  const ROWS = Math.ceil(915 / CELL);
  const RISE = band.CHAT_BAND.rise;
  const BAR = Math.floor((915 - 116) / CELL);
  const CUT = Math.floor((915 - 116 - RISE) / CELL);
  const INK = band.inkRows({ rise: RISE }, CELL);

  it('the conversation goes into ink over 48 px at most and is gone 8 px and more above the bar', () => {
    expect(INK * CELL).toBeLessThanOrEqual(48);
    expect(band.bandInk(CUT - 1, CUT, INK)).toBe(0);
    const whole = CUT + INK - 1;
    expect(band.bandInk(whole, CUT, INK)).toBe(1);
    expect((BAR - whole) * CELL).toBeGreaterThanOrEqual(8);
    // half-way through, most of a line is gone (r07: an ease-out, so a glyph the solid ink cuts stands at a twentieth): never a hard cut
    expect(band.bandInk(CUT + INK / 2, CUT, INK)).toBeGreaterThan(0.6);
    expect(band.bandInk(CUT + INK / 2, CUT, INK)).toBeLessThan(0.9);
  });

  it('the light comes in softly at its top and is level at the foot', () => {
    const at = (y: number) => band.bandLight(y, CUT, ROWS, 0, 1);
    expect(at(CUT - 1)).toBe(0);
    // its first rows are next to nothing (a steep start drew a ruled top edge under the tint)
    expect(at(CUT)).toBeLessThan(0.001);
    expect(at(CUT + 4)).toBeLessThan(0.01);
    // never falling on the way down
    for (let y = CUT + 1; y < ROWS; y++) expect(at(y)).toBeGreaterThanOrEqual(at(y - 1) - 1e-9);
    // level over its lower half: no hot core at the foot
    expect(at(ROWS - 1)).toBe(haze.BAND_FULL);
    expect(at(Math.round((CUT + ROWS) / 2) + 6)).toBe(haze.BAND_FULL);
    // and it follows the side fade
    expect(band.bandLight(ROWS - 1, CUT, ROWS, 0, haze.EDGE)).toBeCloseTo(haze.BAND_FULL * haze.EDGE, 9);
  });

  it('no cell of the light stands above the bar, over the words (only a beat passes there)', () => {
    // the chat's and home's band: the cells start at the bar (`cells` 0), so cellRow is the bar's row
    const cellRow = CUT + Math.round(RISE / CELL);
    expect(Math.abs(cellRow - BAR)).toBeLessThanOrEqual(1);
    for (let y = CUT; y < cellRow; y++) {
      expect(band.bandCell(y, cellRow, 3, 0)).toBe(0);
      expect(band.bandCell(y, cellRow, 3, 2)).toBe(2);
    }
    expect(band.bandCell(cellRow, cellRow, 1.2, 0)).toBe(1);
  });
});

describe('a beat', () => {
  it('keeps to the band under the bar: none of its cells passes over the conversation', () => {
    expect(haze.BEAT_OVER_WORDS).toBe(false);
  });
});

describe('the haze while a turn runs', () => {
  const H = 915;
  it('at rest it is as before; lifted it stands higher and a little fuller', () => {
    expect(haze.hazeAt(0, H, 1)).toBeCloseTo(haze.HAZE_FULL, 9);
    expect(haze.hazeAt(0, H, 1, 0)).toBe(haze.hazeAt(0, H, 1));
    expect(haze.hazeAt(0, H, 1, 1)).toBeCloseTo(haze.HAZE_FULL_UP, 9);
    expect(haze.hazeRiseUp(H)).toBeGreaterThan(haze.hazeRise(H));
    for (let up = 0; up < haze.hazeRiseUp(H); up += 20) expect(haze.hazeAt(up, H, 1, 1)).toBeGreaterThan(haze.hazeAt(up, H, 1, 0));
  });

  it('over the bar it shows over a third of the screen at the most, low in contrast', () => {
    // the bar and its foot take some 116 px; what rises over the bar's top:
    const over = haze.hazeRiseUp(H) - 116;
    expect(over).toBeGreaterThan(H * 0.25);
    expect(over).toBeLessThanOrEqual(H * 0.45);
    // a tint of the deepest step at under half cover: never a colour field
    expect(haze.HAZE_FULL_UP).toBeLessThanOrEqual(0.45);
    // gone with no edge at its top
    expect(haze.hazeAt(haze.hazeRiseUp(H) - 4, H, 1, 1)).toBeLessThan(0.001);
  });

  it('half-way through its rise it is half-way between the two', () => {
    const a = haze.hazeAt(120, H, 1, 0);
    const b = haze.hazeAt(120, H, 1, 1);
    const m = haze.hazeAt(120, H, 1, 0.5);
    expect(m).toBeGreaterThan(a);
    expect(m).toBeLessThan(b);
  });
});
