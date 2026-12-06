import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Field, SPOT_PICTURE_FLOOR, type Look } from '../src/art/field';
import { GROUND_IMAGE_AIR, GROUND_IMAGE_CALM, GROUND_IMAGE_DEPTH, GROUND_IMAGE_FEATHER, GROUND_IMAGE_FEATHER_MIN, groundColumn, pictureFeather, READING_COLUMN } from '../src/art/ground';
import { FOOT_AWAY, FOOT_NEAR, footCover, headCover, HEAD_FADE, LINE_AIR } from '../src/features/timeline/whole-edges';

/**
 * Round 11, one atmosphere: a picture in a chat is one picture across the stage, not a lit frame round a black
 * tunnel (r16: the stage's sides at 32-42 of 255, the column at 13). It passes behind the column at a little
 * under half its light, comes up beside it through a feather that is done by the flank's middle (so the outer
 * part of a flank is never brighter than its middle), and body text over it is full ivory, so it keeps its
 * contrast. Home over a picture keeps its Reach but never goes to black at an edge; the sheet's rim is drawn
 * over the picture as a light hairline. And the conversation's fades end on whole lines at rest.
 */

class FakeCanvas {
  constructor(public width: number, public height: number) {}
  getContext() {
    return {
      imageSmoothingQuality: 'low',
      drawImage() {},
      // One even grey: whatever the field draws darker or lighter is the field's, not the picture's.
      getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4).fill(90) }),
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
  const L = (r: number, g: number, b: number) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  it('an answer’s body text is full ivory over a picture', () => {
    const css = readFileSync(new URL('../src/features/timeline/timeline.css', import.meta.url), 'utf8');
    expect(css).toMatch(/:root\[data-picture\] \.tl-content \.md \{\s*--md-fg: var\(--text\);/);
    const tokens = readFileSync(new URL('../src/styles/tokens.css', import.meta.url), 'utf8');
    expect(tokens).toContain('--text: #f2f1ee;');
    // What that buys: the ground behind the text measured in r16 (L 0.0043 under --md-fg, 14.6:1) may rise to
    // L 0.0115 under full ivory at the same contrast; r17 measures 0.006 to 0.008 at 1440.
    const mdfg = L(226, 224, 218);
    const ivory = L(242, 241, 238);
    const before = (mdfg + 0.05) / (0.0043 + 0.05);
    expect((ivory + 0.05) / (0.0115 + 0.05)).toBeGreaterThanOrEqual(before - 0.05);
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

  it('a pattern’s light beside a chat’s column rises toward the top on both sides alike (the wide flanks leaned right)', () => {
    const src = readFileSync(new URL('../src/art/field.ts', import.meta.url), 'utf8');
    expect(src).toContain('const corner = (this.colD > 0 ? 0.5 : px / this.aspect) * 0.55 + (1 - py) * 0.45;');
  });
});

describe('the conversation’s fades end on whole lines', () => {
  it('under the bar a line the fade cuts is covered whole; one clear of it is left', () => {
    const edge = 60;
    expect(headCover(edge, null)).toBe(0);
    // A line whose lower half stands in the fade: covered to its lower edge and a little air.
    expect(headCover(edge, { top: edge - 9, bottom: edge + 8 })).toBe(Math.ceil(8 - 2) + LINE_AIR);
    // Only its descenders in the fade (X-agent's tails): covered too.
    expect(headCover(edge, { top: edge - 14, bottom: edge + 4 })).toBeGreaterThan(0);
    // Wholly under the fade, or wholly above it: left alone.
    expect(headCover(edge, { top: edge + HEAD_FADE, bottom: edge + HEAD_FADE + 17 })).toBe(0);
    expect(headCover(edge, { top: edge - 30, bottom: edge + 1 })).toBe(0);
    // A tall block is no line.
    expect(headCover(edge, { top: edge - 100, bottom: edge + 40 })).toBe(0);
  });

  it('above the dock the line the fade would cut is covered from its upper edge', () => {
    const pane = 800;
    // "Request flow" at a third of its ink over "Jump to latest": in the away fade (50 to 90 px above the pane).
    const line = { top: pane - 82, bottom: pane - 64 };
    expect(footCover(pane, FOOT_AWAY, line)).toBe(Math.ceil(pane - FOOT_AWAY.solid - line.top) + LINE_AIR);
    // Wholly in the solid ink, or wholly above the fade: nothing more.
    expect(footCover(pane, FOOT_AWAY, { top: pane - 45, bottom: pane - 28 })).toBe(0);
    expect(footCover(pane, FOOT_AWAY, { top: pane - 120, bottom: pane - 95 })).toBe(0);
    // Short of the end the fade is 28 px: a diff's row in it is covered from its top.
    expect(footCover(pane, FOOT_NEAR, { top: pane - 20, bottom: pane - 4 })).toBe(Math.ceil(pane - FOOT_NEAR.solid - (pane - 20)) + LINE_AIR);
  });

  it('the fades read the covers from custom properties: nothing is measured in a frame', () => {
    const css = readFileSync(new URL('../src/features/timeline/timeline.css', import.meta.url), 'utf8');
    expect(css).toContain('linear-gradient(to bottom, var(--sheet) calc(2px + var(--tl-head, 0px)), transparent)');
    expect(css).toContain('var(--sheet) calc(50px + var(--tl-foot-x, 0px))');
    expect(css).toContain('var(--sheet) calc(3px + var(--tl-foot-x, 0px))');
    const src = readFileSync(new URL('../src/features/timeline/whole-edges.ts', import.meta.url), 'utf8');
    expect(src).not.toContain('requestAnimationFrame');
  });
});
