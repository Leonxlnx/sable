import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asciiLayout, Field, fieldLayout, halftoneLayout, IMAGE_DOT_FLOOR, IMAGE_LEVELS, makeRenderer, type Look } from '../src/art/field';
import { groundColumn, READING_COLUMN } from '../src/art/ground';

/**
 * Two of the owner's reports of 7 Dec, as behaviour.
 *
 * - "ASCII has a weird black line on the right": the glyph and dot layouts counted their columns by the cell
 *   asked for and drew each at the rounded device width (6.4 px asked, 6 drawn), so 180 columns covered 1080 of
 *   a 1146 px stage and the box's dark ground stood at the right edge and the foot. Every texture's canvas must
 *   cover its box at any width, height, device ratio, zoom and Detail, and by less than one cell too many.
 * - "Dither on image effect doesn't work": a picture in the Dither style was tone in 128 levels, smoothed: no
 *   dither to see. Run through the real renderer on a fake canvas, an even picture comes out as an ordered
 *   pattern of a few levels, and the cells beside it differ by a visible step.
 *
 * And what that fix left: in a chat the dithered flank stopped on a hard vertical seam where the column's tone
 * began (the levels rose from 8 to 32 across the feather, and dark light at a few levels is a sparse binary
 * dither, so its grain fell in a couple of columns), and the darkest light was lone lit cells far apart. The
 * dither now fades into the tone across the feather and in the darkest light, and the light drawn stays the
 * light asked for.
 */

describe('every texture covers its box', () => {
  const widths = [986, 1146, 1280, 1366, 1440, 1503, 1626, 1920, 2203];
  const heights = [731, 768, 800, 877, 900, 1080];
  // Device ratio times the interface zoom (90, 100, 120% at 1x, 1.25x, 1.5x and 2x).
  const dprs = [0.9, 1, 1.08, 1.2, 1.25, 1.35, 1.5, 1.8, 2, 2.4];
  const cells = [3, 3.6, 4, 4.4, 5, 6, 7.2, 8, 10, 12];

  it('ASCII: the glyph cells as drawn reach the right and lower edges, never a cell past them', () => {
    for (const w of widths)
      for (const h of heights)
        for (const dpr of dprs)
          for (const cell of cells) {
            const L = asciiLayout(w, h, dpr, cell);
            const cssW = (L.cols * L.gw) / L.dpr;
            const cssH = (L.rows * L.gh) / L.dpr;
            expect(cssW, `${w} ${dpr} ${cell}`).toBeGreaterThanOrEqual(w - 1e-6);
            expect(cssH, `${h} ${dpr} ${cell}`).toBeGreaterThanOrEqual(h - 1e-6);
            expect(cssW - L.gw / L.dpr).toBeLessThan(w);
            expect(cssH - L.gh / L.dpr).toBeLessThan(h);
          }
  });

  it('halftone: the dots as drawn reach the right and lower edges', () => {
    for (const w of widths)
      for (const h of heights)
        for (const dpr of dprs)
          for (const cell of cells) {
            const L = halftoneLayout(w, h, dpr, cell);
            expect((L.cols * L.gw) / L.dpr, `${w} ${dpr} ${cell}`).toBeGreaterThanOrEqual(w - 1e-6);
            expect((L.rows * L.gh) / L.dpr, `${h} ${dpr} ${cell}`).toBeGreaterThanOrEqual(h - 1e-6);
          }
  });

  it('every texture’s canvas, as the host sizes it, is at least its box', () => {
    for (const tex of ['dither', 'ascii', 'halftone', 'soft'] as const)
      for (const image of [false, true])
        for (const w of widths)
          for (const dpr of dprs)
            for (const cell of [4, 5, 7]) {
              const L = fieldLayout(tex, image, w, 877, dpr, cell);
              expect(L.cssW, `${tex} ${image} ${w} ${dpr}`).toBeGreaterThanOrEqual(w - 1e-6);
              expect(L.cssH, `${tex} ${image} ${w} ${dpr}`).toBeGreaterThanOrEqual(877 - 1e-6);
            }
  });
});

describe('a picture in the Dither style is dithered', () => {
  // A picture of one even grey (the fake canvas): whatever differs between neighbouring cells is the dither.
  let grey = 150;
  /** The cells the renderer last wrote, on whichever canvas it wrote them (a still picture: its own small one). */
  let frame: { data: Uint8ClampedArray; width: number; height: number } | null = null;
  const put = (img: { data: Uint8ClampedArray; width: number; height: number }) => {
    frame = { data: img.data.slice(), width: img.width, height: img.height };
  };
  class FakeCanvas {
    constructor(public width: number, public height: number) {}
    getContext() {
      return {
        imageSmoothingQuality: 'low',
        drawImage() {},
        putImageData: put,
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

  /** The field the last `draw` rendered, as it stood for that frame. */
  let drawn: Field | null = null;
  /**
   * Draws a picture through the real renderer of `texture` and returns the frame's cells (RGBA) and size. In a chat
   * the column is the app's own for a window `W` wide (the stage is the window less the sidebar and its margin):
   * the reading column with its air, and the feather that stage's flank gets (40 px at 1280, 190 at 1920).
   */
  /** What the last `draw` did to the canvas the page shows: its size, and how the cells were drawn onto it. */
  let shown: { width: number; height: number; blits: { smooth: boolean; args: number[] }[] } = { width: 0, height: 0, blits: [] };
  const draw = (column: boolean, W = 1440, H = 900, dpr = 1, cell = 6, image = true) => {
    const col = groundColumn(READING_COLUMN, true, false, W - 293);
    frame = null;
    const blits: { smooth: boolean; args: number[] }[] = [];
    const ctx = {
      imageSmoothingEnabled: true,
      createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
      putImageData: put,
      drawImage(...a: unknown[]) {
        blits.push({ smooth: ctx.imageSmoothingEnabled, args: a.slice(1) as number[] });
      },
    };
    const surface = { width: 0, height: 0, getContext: () => ctx } as unknown as HTMLCanvasElement;
    const aspect = W / H;
    const look: Look = {
      variant: 'streaks',
      palette: 'mint',
      focus: [0.5, 0.5],
      gain: 1,
      speed: 0,
      seed: 3.7,
      full: true,
      react: 0,
      spot: null,
      imageColour: true,
      ...(column ? { column: [col[0] / 2 / H, col[1] / H, col[2], col[3] / H, col[4]] as [number, number, number, number, number] } : null),
    };
    const field = new Field(look);
    if (image) field.setImage({ width: 1600, height: 900 } as unknown as CanvasImageSource & { width: number; height: number });
    for (let t = 0; t <= 3000; t += 50) field.step(look, t, aspect);
    const r = makeRenderer(surface, 'dither', image)!;
    r.resize({ width: W, height: H, dpr, cell });
    r.draw(field, look, 3000);
    drawn = field;
    shown = { width: surface.width, height: surface.height, blits };
    return frame!;
  };
  const sum = (d: Uint8ClampedArray, i: number) => d[i] + d[i + 1] + d[i + 2];
  const pc = new Float32Array(3);
  /** What the Dither style asks of a picture's cell: the plain picture style's colour (Soft's mask, 1.25 of the even light). */
  const pictureTarget = (field: Field, px: number, py: number, c: Float32Array) => {
    field.flat = true;
    field.shade(px, py, c);
    field.flat = false;
    const lut = field.lut;
    const a = Math.min(1, c[3] * 1.25);
    field.pictureAt(px, py, pc);
    for (let j = 0; j < 3; j++) c[j] = a > 0 ? lut[j] + (pc[j] - lut[j]) * a : lut[j];
  };
  /** Over cells x0..x1 of the middle rows: the share of neighbours a visible step apart, and the distinct values. */
  const texture = (f: { data: Uint8ClampedArray; width: number; height: number }, x0: number, x1: number) => {
    let steps = 0;
    let pairs = 0;
    let size = 0;
    let differ = 0;
    const values = new Set<number>();
    for (let y = Math.floor(f.height * 0.3); y < f.height * 0.7; y++)
      for (let x = Math.floor(f.width * x0); x < f.width * x1 - 1; x++) {
        const i = (y * f.width + x) * 4;
        const a = sum(f.data, i);
        values.add(a);
        const d = Math.abs(a - sum(f.data, i + 4));
        if (d >= 12) steps++;
        if (d > 0) (size += d, differ++);
        pairs++;
      }
    // `step`: how far apart two neighbours that differ stand (the dither's step, or the tone's finer one).
    return { steps: steps / pairs, values: values.size, step: differ ? size / differ : 0 };
  };

  it('on home: an even picture is an ordered pattern of a few levels, neighbours a visible step apart', () => {
    expect(IMAGE_LEVELS).toBeLessThanOrEqual(12);
    const t = texture(draw(false), 0.1, 0.9);
    expect(t.steps).toBeGreaterThan(0.15);
  });

  it('in a chat: dithered beside the column, tone behind the text', () => {
    const f = draw(true);
    const flank = texture(f, 0.02, 0.12);
    const column = texture(f, 0.4, 0.6);
    expect(flank.steps).toBeGreaterThan(0.1);
    // Behind the text the steps are the tone's, a fraction of the dither's (a grey picture lights all three
    // channels, so how often neighbours differ says nothing: how far apart they stand does).
    expect(column.step).toBeLessThan(flank.step * 0.6);
  });

  /** Per column of cells over the middle rows: the share of cells a visible step from the cell under them. */
  const grain = (f: { data: Uint8ClampedArray; width: number; height: number }) => {
    const out: number[] = [];
    for (let x = 0; x < f.width; x++) {
      let n = 0;
      let k = 0;
      for (let y = Math.floor(f.height * 0.2); y < f.height * 0.8; y++, k++) {
        const i = (y * f.width + x) * 4;
        if (Math.abs(sum(f.data, i) - sum(f.data, i + f.width * 4)) >= 12) n++;
      }
      out.push(n / k);
    }
    return out;
  };

  it('in a chat the dither thins out across the feather into the column’s tone, never stopping on a line', () => {
    for (const [W, H] of [[1280, 800], [1440, 900], [1503, 877], [1920, 1080]]) {
      const raw = grain(draw(true, W, H));
      // Over eight columns (the ordered pattern's period): one column's grain differs from the next by the pattern.
      const g = raw.map((_, x) => raw.slice(Math.max(0, x - 4), x + 4).reduce((a, v) => a + v, 0) / (Math.min(raw.length, x + 4) - Math.max(0, x - 4)));
      const half = g.slice(4, Math.floor(g.length / 2));
      if (process.env.FX_LOG) console.log(W, half.map((v) => v.toFixed(2)).join(' '));
      const flank = Math.max(...half.slice(0, 6));
      expect(flank, `${W}`).toBeGreaterThan(0.15);
      // From the flank to the column no step between two neighbouring columns of cells takes more than a quarter
      // of the change's own reach (the flank's grain or the column tone's, whichever is more): the change is spread
      // over several columns. Since round 14 a bright picture's upper steps are halved (field.ts `PICTURE_WIDE`), so
      // this grey's flank has the finer grain of the two (0.28 to the column's 0.69 at 1440).
      const column = Math.max(...half.slice(-6));
      let worst = 0;
      for (let x = 1; x < half.length; x++) worst = Math.max(worst, Math.abs(half[x] - half[x - 1]));
      expect(worst / Math.max(flank, column), `${W}`).toBeLessThan(0.25);
    }
  });

  it('across the feather the light is the picture’s own: the change from dither to tone darkens no band', () => {
    // Per eight columns of cells (one period of the ordered pattern) over the middle rows: the light drawn against
    // the light asked for (the field's own, unquantized). Cells chosen for dither by an ordered pattern on the
    // threshold's grid rounded down more often: a band 11% darker down the middle of the feather.
    for (const g of [150, 40]) {
      grey = g;
      try {
        for (const [W, H] of [[1280, 800], [1440, 900], [1920, 1080]]) {
          const f = draw(true, W, H);
          const field = drawn!;
          const lut = field.lut;
          const c = new Float32Array(4);
          const aspect = f.width / f.height;
          const base = (lut[0] + lut[1] + lut[2]) * 255;
          let worst = 0;
          for (let x0 = 0; x0 + 8 <= f.width / 2; x0 += 8) {
            let got = 0;
            let want = 0;
            for (let y = Math.floor(f.height * 0.25); y < Math.floor(f.height * 0.25) + 64; y++)
              for (let x = x0; x < x0 + 8; x++) {
                got += sum(f.data, (y * f.width + x) * 4) - base;
                // The colour the cell asks for (round 13): the picture's own colour under the field's even light.
                pictureTarget(field, ((x + 0.5) / f.width) * aspect, (y + 0.5) / f.height, c);
                const l = Math.max(0, c[0] - lut[0]) + Math.max(0, c[1] - lut[1]) + Math.max(0, c[2] - lut[2]);
                const m = Math.max(c[0] - lut[0], c[1] - lut[1], c[2] - lut[2]);
                want += m < 0.002 ? 0 : l * 255;
              }
            if (want < 64 * 8 * 3) continue;
            worst = Math.max(worst, Math.abs(got / want - 1));
          }
          expect(worst, `grey ${g} at ${W}`).toBeLessThan(0.08);
        }
      } finally {
        grey = 150;
      }
    }
  });

  it('the darkest light is tone, not lone lit cells far apart', () => {
    expect(IMAGE_DOT_FLOOR[0]).toBeGreaterThan(0);
    grey = 6;
    try {
      const f = draw(false);
      let lit = 0;
      let lone = 0;
      const base = sum(f.data, 0);
      for (let y = 1; y < f.height - 1; y++)
        for (let x = 1; x < f.width - 1; x++) {
          const i = (y * f.width + x) * 4;
          const v = sum(f.data, i);
          if (v - base < 12) continue;
          lit++;
          const near = [i - 4, i + 4, i - f.width * 4, i + f.width * 4].some((j) => Math.abs(sum(f.data, j) - v) < 12);
          if (!near) lone++;
        }
      expect(lone).toBeLessThanOrEqual(lit * 0.05);
    } finally {
      grey = 150;
    }
  });

  it('a still picture fills its canvas at the screen’s own pixels: nothing scales its cells (home was smoothed)', () => {
    // Home's picture in the Dither style stood bilinear-smoothed: its canvas held one pixel per cell and the page
    // scaled it up, and a canvas drawn in the worker did not get `image-rendering: pixelated` there. A still
    // picture's canvas is now as many pixels as the screen shows it, each cell a block of whole pixels drawn with
    // no smoothing, so no filter of the page's touches it, at 1x and on a 2x screen (the owner's iPad).
    for (const [W, H] of [[1280, 800], [1440, 900], [1503, 877], [1920, 1080], [1180, 820]])
      for (const dpr of [1, 2])
        for (const cell of [5, 6, 7]) {
          const f = draw(false, W, H, dpr, cell);
          const L = fieldLayout('dither', true, W, H, dpr, cell);
          const at = `${W}x${H} @${dpr} cell ${cell}`;
          // The canvas is the box the page lays out, in device pixels: shown at exactly its own size.
          expect(shown.width, at).toBe(Math.round(L.cssW * dpr));
          expect(shown.height, at).toBe(Math.round(L.cssH * dpr));
          // Each cell is the same whole number of device pixels, drawn up from the cells with no smoothing.
          const k = shown.width / f.width;
          expect(Number.isInteger(k) && k === shown.height / f.height, at).toBe(true);
          expect(k, at).toBe(L.cell * dpr);
          expect(shown.blits.length, at).toBe(1);
          expect(shown.blits[0].smooth, at).toBe(false);
          expect(shown.blits[0].args, at).toEqual([0, 0, f.width, f.height, 0, 0, shown.width, shown.height]);
        }
  });

  it('a pattern keeps one pixel per cell, scaled up by the page as before', () => {
    const f = draw(false, 1503, 877, 2, 6, false);
    expect(shown.width).toBe(f.width);
    expect(shown.height).toBe(f.height);
    expect(shown.blits.length).toBe(0);
  });
});
