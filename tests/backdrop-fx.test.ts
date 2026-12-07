import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asciiLayout, Field, fieldLayout, halftoneLayout, IMAGE_LEVELS, makeRenderer, type Look } from '../src/art/field';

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
  class FakeCanvas {
    constructor(public width: number, public height: number) {}
    getContext() {
      return { imageSmoothingQuality: 'low', drawImage() {}, getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4).fill(150) }) };
    }
  }
  const had = (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas;
  beforeAll(() => {
    (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = FakeCanvas;
  });
  afterAll(() => {
    (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = had;
  });

  /** Draws a picture through the real renderer of `texture` and returns the frame's cells (RGBA) and size. */
  const draw = (column: boolean) => {
    let frame: { data: Uint8ClampedArray; width: number; height: number } | null = null;
    const ctx = {
      createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
      putImageData: (img: { data: Uint8ClampedArray; width: number; height: number }) => {
        frame = { data: img.data.slice(), width: img.width, height: img.height };
      },
    };
    const surface = { width: 0, height: 0, getContext: () => ctx } as unknown as HTMLCanvasElement;
    const W = 1440;
    const H = 900;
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
      ...(column ? { column: [800 / 2 / H, 190 / H, 0.55, 190 / H, 0.5] as [number, number, number, number, number] } : null),
    };
    const field = new Field(look);
    field.setImage({ width: 1600, height: 900 } as unknown as CanvasImageSource & { width: number; height: number });
    for (let t = 0; t <= 3000; t += 50) field.step(look, t, aspect);
    const r = makeRenderer(surface, 'dither', true)!;
    r.resize({ width: W, height: H, dpr: 1, cell: 6 });
    r.draw(field, look, 3000);
    return frame!;
  };
  const sum = (d: Uint8ClampedArray, i: number) => d[i] + d[i + 1] + d[i + 2];
  /** Over cells x0..x1 of the middle rows: the share of neighbours a visible step apart, and the distinct values. */
  const texture = (f: { data: Uint8ClampedArray; width: number; height: number }, x0: number, x1: number) => {
    let steps = 0;
    let pairs = 0;
    const values = new Set<number>();
    for (let y = Math.floor(f.height * 0.3); y < f.height * 0.7; y++)
      for (let x = Math.floor(f.width * x0); x < f.width * x1 - 1; x++) {
        const i = (y * f.width + x) * 4;
        const a = sum(f.data, i);
        values.add(a);
        if (Math.abs(a - sum(f.data, i + 4)) >= 12) steps++;
        pairs++;
      }
    return { steps: steps / pairs, values: values.size };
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
    expect(column.steps).toBeLessThan(flank.steps);
  });
});
