import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Field, type Look } from '../src/art/field';
import { GROUND_IMAGE_CALM, groundColumn, groundReach, READING_COLUMN } from '../src/art/ground';

/**
 * A picture in a chat reaches the stage's sides and its foot as itself (the owner, 6 Dec: it faded to black
 * toward the left, the right and the bottom). The field adds no falloff toward the stage's edges, whatever
 * the person's Reach and focus, and the stylesheet lays no fade over it there; only the top bar keeps its
 * ink. The reading column still keeps it quiet behind the text (tests/ground*.test.ts).
 */

class FakeCanvas {
  constructor(public width: number, public height: number) {}
  getContext() {
    return {
      imageSmoothingQuality: 'low',
      drawImage() {},
      // One even grey: whatever the field draws darker at an edge is the field's, not the picture's.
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

// A wide window (1920 x 1080): the ground's canvas is the window, centred on the stage and standing on its
// lower edge; the stage is 1626 px wide, so its flanks reach past the column's feather.
const W = 1920;
const H = 1080;
const STAGE = 1626;
const aspect = W / H;
const left = (W - STAGE) / 2 / H;
const right = aspect - left;
const col = groundColumn(READING_COLUMN, true, false);

/** The look a picture in its own colours has as a chat's ground (Backdrop.tsx), with the person's Reach and focus. */
const lookFor = (reach: number, focusY: number, spot = true): Look => ({
  variant: 'streaks',
  palette: 'mint',
  focus: [0.5, 0.5],
  gain: 1,
  speed: 0,
  seed: 3.7,
  full: true,
  react: 0,
  spot: spot ? [0.5, focusY, groundReach(reach, true) / 100] : null,
  imageSides: GROUND_IMAGE_CALM,
  imageColour: true,
  column: [col[0] / 2 / H, col[1] / H, col[2], col[3] / H, col[4]],
});

function field(look: Look) {
  const f = new Field(look);
  f.setImage(picture);
  for (let t = 0; t <= 3000; t += 50) f.step(look, t, aspect);
  return f;
}

const out = new Float32Array(4);
const light = (f: Field, x: number, y: number) => {
  f.shade(x, y, out);
  return out[3];
};
/** Mean light over a box (canvas heights: x from x0 to x1, y from y0 to y1), on a fine grid. */
const mean = (f: Field, x0: number, x1: number, y0: number, y1: number) => {
  let s = 0;
  let n = 0;
  for (let i = 0; i <= 24; i++)
    for (let j = 0; j <= 60; j++) {
      s += light(f, x0 + ((x1 - x0) * i) / 24, y0 + ((y1 - y0) * j) / 60);
      n++;
    }
  return s / n;
};

describe('a picture at the edges of a chat’s stage', () => {
  it('reaches the whole stage whatever the Reach: no spot darkens it toward the sides or the foot', () => {
    for (const r of [0, 40, 70, 100]) expect(groundReach(r, true)).toBe(100);
    // The owner's Reach and focus against no spot at all: the same light at every edge.
    const owner = field(lookFor(70, 0.542));
    const none = field(lookFor(70, 0.542, false));
    for (const [x, y] of [
      [left, 0.5],
      [left + 0.01, 0.99],
      [right - 0.001, 0.5],
      [right - 0.01, 0.999],
      [aspect / 2 + 0.6, 0.999],
    ])
      expect(light(owner, x, y)).toBe(light(none, x, y));
  });

  it('is as light at the stage’s sides and foot as further in, beside the column', () => {
    const f = field(lookFor(70, 0.542));
    // Past the column's feather (half the column, its air and its feather: 610 px from the middle).
    const open = (READING_COLUMN / 2 + 40 + 190) / H;
    const innerL = mean(f, left + 0.06, aspect / 2 - open - 0.01, 0.35, 0.75);
    const innerR = mean(f, aspect / 2 + open + 0.01, right - 0.06, 0.35, 0.75);
    expect(innerL).toBeGreaterThan(0.1);
    const sideL = mean(f, left, left + 0.015, 0.35, 0.75);
    const sideR = mean(f, right - 0.015, right, 0.35, 0.75);
    const footL = mean(f, left + 0.02, aspect / 2 - open - 0.01, 0.985, 1);
    const footR = mean(f, aspect / 2 + open + 0.01, right - 0.02, 0.985, 1);
    // The picture's own drift of light (its slow noise) moves these by a few hundredths (0.98, 0.99, 0.96,
    // 1.02); with the owner's Reach (70) and focus the sides stood at 0.89 and the foot at 0.60 and 0.66.
    expect(sideL / innerL).toBeGreaterThan(0.94);
    expect(sideR / innerR).toBeGreaterThan(0.94);
    expect(footL / innerL).toBeGreaterThan(0.94);
    expect(footR / innerR).toBeGreaterThan(0.94);
  });

  it('lies under no fade at the sides or the foot; a pattern keeps its own', () => {
    const css = readFileSync(new URL('../src/features/session/session.css', import.meta.url), 'utf8');
    const rule = (sel: string) => {
      const at = css.indexOf(`${sel} {`);
      expect(at).toBeGreaterThan(-1);
      return css.slice(at, css.indexOf('}', at));
    };
    const picture = rule(':root[data-picture] .session-ground::after');
    expect(picture).toContain('linear-gradient(to bottom, var(--sheet), transparent 72px)');
    for (const side of ['to right', 'to left', 'to top']) expect(picture).not.toContain(side);
    const pattern = rule('.session-ground::after');
    for (const side of ['to right', 'to left', 'to top']) expect(pattern).toContain(side);
  });

  it('the Settings preview of a chat agrees: no foot fade over a picture, and no band (as the stage hides it)', () => {
    const css = readFileSync(new URL('../src/features/settings/background.css', import.meta.url), 'utf8');
    const at = css.indexOf(':root[data-picture] .bg-mini-ground::after {');
    expect(at).toBeGreaterThan(-1);
    expect(css.slice(at, css.indexOf('}', at))).toContain('content: none');
    // A pattern keeps its foot.
    expect(css).toMatch(/(^|\s)\.bg-mini-ground::after \{\s*content: '';/);
    const tsx = readFileSync(new URL('../src/features/settings/Background.tsx', import.meta.url), 'utf8');
    expect(tsx).toContain('{!bandHidden(cfg, true) && (');
  });

  it('lays no ink above the dock while the reader is up the conversation (the owner, 9 Dec: a dark box round "Jump to latest")', () => {
    const css = readFileSync(new URL('../src/features/timeline/timeline.css', import.meta.url), 'utf8');
    const rule = css.match(/:root\[data-picture\] \.tl::after,\s*:root\[data-picture\] \.tl-jump-pair::before,\s*:root\[data-picture\] \.tl-covers::after \{([^}]*)\}/);
    expect(rule).not.toBeNull();
    expect(rule![1]).toContain('content: none');
    // A pattern keeps its fades: the column there is ink.
    for (const sel of ['.tl::after {', '.tl-jump-pair::before {', '.tl-covers::after {']) expect(css).toContain(sel);
  });
});
