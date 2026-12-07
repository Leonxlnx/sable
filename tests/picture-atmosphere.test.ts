import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Field, SPOT_PICTURE_FLOOR, type Look } from '../src/art/field';
import { GROUND_COLUMN, GROUND_IMAGE_AIR, GROUND_IMAGE_CALM, GROUND_IMAGE_DEPTH, GROUND_IMAGE_FEATHER, GROUND_IMAGE_FEATHER_MIN, GROUND_IMAGE_LEVEL, groundColumn, pictureFeather, READING_COLUMN } from '../src/art/ground';

/**
 * Round 11, one atmosphere: a picture in a chat is one picture across the stage, not a lit frame round a black
 * tunnel (r16: the stage's sides at 32-42 of 255, the column at 13). It passes behind the column at a little
 * under half its light, comes up beside it through a feather that is done by the flank's middle (so the outer
 * part of a flank is never brighter than its middle), and body text over it is full ivory, so it keeps its
 * contrast, and the secondary words step up with it (review r11 S5). Home over a picture keeps its Reach but
 * never goes to black at an edge; the sheet's rim is drawn over the picture as a light hairline. (The fades'
 * whole-line covers: tests/whole-edges.test.ts; the markdown tones through the cascade: picture-md-cascade.test.ts.)
 */

/** The grey the fake picture is drawn in (0..255): an even mid grey, or a bright one for the column's worst case. */
let grey = 90;
class FakeCanvas {
  constructor(public width: number, public height: number) {}
  getContext() {
    return {
      imageSmoothingQuality: 'low',
      drawImage() {},
      // One even grey: whatever the field draws darker or lighter is the field's, not the picture's.
      getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4).fill(grey) }),
    };
  }
}
const had = (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas;
beforeAll(() => {
  (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = FakeCanvas;
});
afterAll(() => {
  (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = had;
});
const picture = { width: 1600, height: 900 } as unknown as CanvasImageSource & { width: number; height: number };
const out = new Float32Array(4);

describe('a picture’s feather fits the stage’s flank', () => {
  it('is done by the flank’s middle, between its least and its most', () => {
    for (const stage of [986, 1146, 1300, 1626, 2200]) {
      const flank = (stage - READING_COLUMN) / 2;
      const f = pictureFeather(stage, READING_COLUMN);
      expect(f).toBeGreaterThanOrEqual(GROUND_IMAGE_FEATHER_MIN);
      expect(f).toBeLessThanOrEqual(GROUND_IMAGE_FEATHER);
      if (f > GROUND_IMAGE_FEATHER_MIN) expect(GROUND_IMAGE_AIR + f).toBeLessThanOrEqual(flank / 2 + 0.5);
    }
    expect(pictureFeather(0, READING_COLUMN)).toBe(GROUND_IMAGE_FEATHER);
    expect(pictureFeather(1626, READING_COLUMN)).toBe(GROUND_IMAGE_FEATHER);
    expect(groundColumn(READING_COLUMN, true, false, 1146)[1]).toBe(pictureFeather(1146, READING_COLUMN));
    // A narrow stage is no special case for a picture.
    expect(groundColumn(READING_COLUMN, true, true, 986)).toEqual(groundColumn(READING_COLUMN, true, false, 986));
  });

  // A 1440 x 900 window: the ground's canvas is the window, centred on the 1146 px stage.
  const W = 1440;
  const H = 900;
  const STAGE = 1146;
  const aspect = W / H;
  const left = (W - STAGE) / 2 / H;
  const right = aspect - left;
  const col = groundColumn(READING_COLUMN, true, false, STAGE);
  const look: Look = {
    variant: 'streaks',
    palette: 'mint',
    focus: [0.5, 0.5],
    gain: 1,
    speed: 0,
    seed: 3.7,
    full: true,
    react: 0,
    spot: [0.5, 0.542, 1],
    imageSides: GROUND_IMAGE_CALM,
    imageColour: true,
    column: [col[0] / 2 / H, col[1] / H, col[2], col[3] / H, col[4]],
  };
  let made: Field | null = null;
  const field = () => {
    if (made) return made;
    made = new Field(look);
    made.setImage(picture);
    for (let t = 0; t <= 3000; t += 50) made.step(look, t, aspect);
    return made;
  };
  const mean = (x0: number, x1: number) => {
    const f = field();
    let s = 0;
    let n = 0;
    for (let i = 0; i <= 16; i++)
      for (let j = 0; j <= 40; j++) {
        f.shade(x0 + ((x1 - x0) * i) / 16, 0.3 + (0.4 * j) / 40, out);
        s += out[3];
        n++;
      }
    return s / n;
  };

  it('leaves the outer 40 px of each flank no brighter than its middle (no lit frame)', () => {
    const flank = (STAGE - READING_COLUMN) / 2 / H;
    const edgeL = mean(left, left + 40 / H);
    const midL = mean(left + flank / 2 - 12 / H, left + flank / 2 + 12 / H);
    const edgeR = mean(right - 40 / H, right);
    const midR = mean(right - flank / 2 - 12 / H, right - flank / 2 + 12 / H);
    expect(edgeL).toBeLessThanOrEqual(midL * 1.02);
    expect(edgeR).toBeLessThanOrEqual(midR * 1.02);
  });

  it('lets a little under half of the picture through behind the text, so flanks and column are one picture', () => {
    const flank = (STAGE - READING_COLUMN) / 2 / H;
    const mid = mean(left + flank / 2 - 12 / H, left + flank / 2 + 12 / H);
    const column = mean(aspect / 2 - 0.3, aspect / 2 + 0.3);
    expect(column / mid).toBeGreaterThan(0.35);
    expect(column / mid).toBeLessThan(0.6);
    expect(1 - GROUND_IMAGE_DEPTH).toBeGreaterThan(0.35);
  });
});

describe('the text keeps its contrast over the picture', () => {
  const lin = (c: number) => ((c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const L = ([r, g, b]: number[]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  const contrast = (fg: number, bg: number) => (fg + 0.05) / (bg + 0.05);
  const tokens = readFileSync(new URL('../src/styles/tokens.css', import.meta.url), 'utf8');
  const hex = (name: string) => {
    const h = new RegExp(`${name}: #([0-9a-f]{6});`).exec(tokens)![1];
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  };
  /** A `color-mix(in srgb, var(--a) p%, var(--b))` token, mixed as the browser mixes it (srgb, by channel). */
  const mixed = (name: string) => {
    const m = new RegExp(`${name}: color-mix\\(in srgb, var\\((--[\\w-]+)\\) (\\d+)%, var\\((--[\\w-]+)\\)\\);`).exec(tokens)!;
    const a = hex(m[1]);
    const b = hex(m[3]);
    const p = Number(m[2]) / 100;
    return a.map((v, i) => v * p + b[i] * (1 - p));
  };

  // The column's light under a bright picture, shaded by the field itself: 0.3.4's ground (a tenth of the picture
  // behind the column, at home's level) against this one's (GROUND_IMAGE_DEPTH, at GROUND_IMAGE_LEVEL of home's).
  const W = 1440;
  const H = 900;
  const aspect = W / H;
  const columnLight = (depth: number, gain: number) => {
    const col = [READING_COLUMN + 2 * 40, GROUND_IMAGE_FEATHER, depth, 190, 0.6];
    const look: Look = { variant: 'streaks', palette: 'mint', focus: [0.5, 0.5], gain, speed: 0, seed: 3.7, full: true, react: 0, spot: [0.5, 0.542, 1], imageSides: GROUND_IMAGE_CALM, imageColour: true, column: [col[0] / 2 / H, col[1] / H, col[2], col[3] / H, col[4]] };
    const f = new Field(look);
    f.setImage(picture);
    for (let t = 0; t <= 3000; t += 50) f.step(look, t, aspect);
    // The column's right part (where r16 and r17 D02-owner measured its brightest spot), its upper two thirds.
    let s = 0;
    let n = 0;
    for (let i = 0; i <= 8; i++)
      for (let j = 0; j <= 20; j++) {
        f.shade(aspect / 2 + 0.12 + (0.14 * i) / 8, 0.2 + (0.45 * j) / 20, out);
        s += out[3];
        n++;
      }
    return s / n;
  };

  it('the secondary words over a picture keep at least 0.3.4’s contrast on the column’s brightest ground', () => {
    grey = 230;
    let ratio: number;
    try {
      ratio = columnLight(GROUND_IMAGE_DEPTH, GROUND_IMAGE_LEVEL) / columnLight(0.9, 1);
    } finally {
      grey = 90;
    }
    // More of the picture reaches the column now, by about the measured step (r16 to r17 D02-owner: the picture's
    // part of the brightest column spot went from L 0.0012 to 0.0036 over the sheet's own 0.0028).
    expect(ratio).toBeGreaterThan(1.5);
    const INK = 0.0028;
    const then = 0.004;
    const now = INK + (then - INK) * Math.max(ratio, 3);
    for (const [tone, lift] of [['--text-3', '--text-3-lift'], ['--text-2', '--text-2-lift']] as const) {
      const before = contrast(L(hex(tone)), then);
      expect(contrast(L(mixed(lift)), now), tone).toBeGreaterThanOrEqual(before);
      // A step, not a new tone: still under the next tone up.
      expect(L(mixed(lift))).toBeLessThan(L(tone === '--text-3' ? hex('--text-2') : hex('--text')));
    }
    // The body: full ivory over the picture keeps the contrast the softer body had on 0.3.4's ground.
    const body = L(hex('--text-2')) * 0.14 + L(hex('--text')) * 0.86;
    expect(contrast(L(hex('--text')), now)).toBeGreaterThanOrEqual(contrast(body, then) - 0.05);
  });
});

describe('home over a picture and the sheet’s rim', () => {
  it('a picture under home’s Reach keeps at least a share of its light at the stage’s far edge', () => {
    const W = 1440;
    const H = 900;
    const aspect = W / H;
    const base: Look = { variant: 'streaks', palette: 'mint', focus: [0.5, 0.5], gain: 1, speed: 0, seed: 3.7, full: true, react: 0, imageColour: true, spot: null };
    const lit = (spot: Look['spot']) => {
      const l = { ...base, spot };
      const f = new Field(l);
      f.setImage(picture);
      for (let t = 0; t <= 3000; t += 50) f.step(l, t, aspect);
      let s = 0;
      for (let j = 0; j <= 40; j++) {
        f.shade(0.01, 0.2 + (0.6 * j) / 40, out);
        s += out[3];
      }
      return s;
    };
    // The owner's focus (far right) and a short Reach: the left edge is far past the spot.
    const far = lit([0.858, 0.542, 0.3]);
    const even = lit(null);
    // The floor is on the light before the field's own floor and curve: what shows is 0.38 of the picture there
    // (at the owner's Reach and focus home's left edge was at 13 of 255, black, before the floor).
    expect(SPOT_PICTURE_FLOOR).toBeGreaterThanOrEqual(0.4);
    expect(far).toBeGreaterThan(even * 0.3);
  });

  it('draws the sheet’s rim over a picture as a light hairline, the lower corners too', () => {
    const css = readFileSync(new URL('../src/app/app.css', import.meta.url), 'utf8');
    expect(css).toMatch(/:root\[data-picture\] \.stage \{\s*background-clip: padding-box;\s*border-color: var\(--rim-light\);/);
    expect(css).toMatch(/:root\[data-picture\] \.stage::before,\s*:root\[data-picture\] \.stage::after \{\s*border-color:/);
  });

  it('a pattern’s light beside a chat’s column is the same on both sides (the wide flanks leaned right)', () => {
    // A 1920 x 1080 window: the field over both flanks of the column, mirrored, over several seeds.
    const W = 1920;
    const H = 1080;
    const aspect = W / H;
    const col = GROUND_COLUMN;
    let left = 0;
    let right = 0;
    for (const seed of [1.3, 2.9, 3.7, 5.1, 7.7, 9.2]) {
      const look: Look = { variant: 'streaks', palette: 'mint', focus: [0.5, 0.5], gain: 1, speed: 0, seed, full: true, react: 0, spot: null, upper: 0.58, column: [col[0] / 2 / H, col[1] / H, col[2], col[3] / H, col[4]] };
      const f = new Field(look);
      for (let t = 0; t <= 1000; t += 50) f.step(look, t, aspect);
      for (let i = 0; i <= 10; i++)
        for (let j = 0; j <= 20; j++) {
          const dx = 0.05 + (0.35 * i) / 10;
          const y = 0.15 + (0.45 * j) / 20;
          f.shade(dx, y, out);
          left += out[3];
          f.shade(aspect - dx, y, out);
          right += out[3];
        }
    }
    expect(right / left).toBeGreaterThan(0.85);
    expect(right / left).toBeLessThan(1.15);
  });
});
