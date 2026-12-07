import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Field, makeRenderer, type Look } from '../src/art/field';
import { groundColumn, READING_COLUMN } from '../src/art/ground';

/**
 * Round 13 (the r20 critic, D01-owner, D05, D05b): Dither over a picture keeps the picture. Through the palette's
 * ramp a tinted picture (the owner's ink painting in Demo's forest) came out an olive mosaic a quarter brighter
 * than the plain picture style at the same Amount, and a sunset in its own colours in a chat lost half its chroma
 * to brown dots. A cell now asks for the colour the plain picture style (Soft) shows there (`Field.pictureAt` under
 * the field's light at Soft's strength) and the dither keeps it: the same mean light and chroma, the same hue,
 * the dark parts dark and the light parts light. Run through the real renderer on a fake canvas, with a fixed
 * test picture: a dark sky over a warm horizon, a bright disc (a moon) and dark ridges.
 */

/** The fixed test picture at (u, v) (0..1) on a picture `ar` wide (its width over its height): RGB 0..255. */
function pixel(u: number, v: number, ar: number): [number, number, number] {
  // A sky from deep blue-violet (top) to a rose and amber horizon at 70%, ridges below.
  let r = 20 + 200 * Math.max(0, v - 0.2) ** 1.4;
  let g = 18 + 90 * Math.max(0, v - 0.45) ** 1.2;
  let b = 60 + 60 * (1 - v);
  // The moon: a bright disc high on the right.
  const dm = Math.hypot((u - 0.74) * ar, v - 0.26);
  if (dm < 0.08) r = g = b = 238;
  else if (dm < 0.16) {
    const k = 1 - (dm - 0.08) / 0.08;
    r += (210 - r) * k * 0.5;
    g += (205 - g) * k * 0.5;
    b += (200 - b) * k * 0.5;
  }
  // Dark ridges.
  const ridge = 0.78 + 0.05 * Math.sin(u * 17) + 0.03 * Math.sin(u * 41 + 1);
  if (v > ridge) r = g = b = 10 + 8 * (1 - v);
  return [r, g, b];
}

/** The fixed test picture, `w` x `h`, as a canvas's RGBA: what `rasterize` reads. */
function picture(w: number, h: number): Uint8ClampedArray {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [r, g, b] = pixel(x / w, y / h, w / h);
      const o = (y * w + x) * 4;
      d[o] = r;
      d[o + 1] = g;
      d[o + 2] = b;
      d[o + 3] = 255;
    }
  return d;
}

let frame: { data: Uint8ClampedArray; width: number; height: number } | null = null;
const put = (img: { data: Uint8ClampedArray; width: number; height: number }) => {
  frame = { data: img.data.slice(), width: img.width, height: img.height };
};
class FakeCanvas {
  constructor(
    public width: number,
    public height: number,
  ) {}
  getContext() {
    return { imageSmoothingQuality: 'low', drawImage() {}, putImageData: put, getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: picture(w, h) }) };
  }
}
const had = (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas;
beforeAll(() => {
  (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = FakeCanvas;
});
afterAll(() => {
  (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = had;
});

const W = 1147;
const H = 880;
const aspect = W / H;

/** Draws the test picture in the Dither style; returns the cells and the field they were drawn from. */
function draw(own: boolean, chat: boolean) {
  const col = groundColumn(READING_COLUMN, true, false, W);
  const look: Look = {
    variant: 'streaks',
    palette: own ? 'mint' : 'forest',
    focus: [0.86, 0.54],
    gain: own ? 1 : 0.77,
    speed: 0,
    seed: 3.7,
    full: true,
    react: 0,
    spot: chat ? null : [0.86, 0.54, 0.7],
    imageColour: own,
    ...(chat ? { column: [col[0] / 2 / H, col[1] / H, col[2], col[3] / H, col[4]] as [number, number, number, number, number], imageSides: 0.2 } : { imageTop: 0.86 }),
  };
  const field = new Field(look);
  field.setImage({ width: 1600, height: 1000 } as unknown as CanvasImageSource & { width: number; height: number });
  for (let t = 0; t <= 3000; t += 50) field.step(look, t, aspect);
  const ctx = { imageSmoothingEnabled: true, createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }), putImageData: put, drawImage() {} };
  const surface = { width: 0, height: 0, getContext: () => ctx } as unknown as HTMLCanvasElement;
  const r = makeRenderer(surface, 'dither', true)!;
  r.resize({ width: W, height: H, dpr: 1, cell: 5 });
  frame = null;
  r.draw(field, look, 3000);
  return { f: frame!, field };
}

/**
 * The plain picture style's colour at a cell, as the Dither style asks for it: the picture's own colour
 * (`Field.pictureAt`) under Soft's mask (1.25 of the field's even light, no floor: `softImageRenderer`).
 */
function soft(field: Field, px: number, py: number, c: Float32Array, pc: Float32Array) {
  field.flat = true;
  field.shade(px, py, c);
  field.flat = false;
  const a = Math.min(1, c[3] * 1.25);
  const lut = field.lut;
  field.pictureAt(px, py, pc);
  for (let j = 0; j < 3; j++) c[j] = (a > 0 ? lut[j] + (pc[j] - lut[j]) * a : lut[j]) * 255;
}

interface Stats {
  lum: number;
  chroma: number;
  hue: number;
  dark: number;
  bright: number;
}

function stats(rows: number[][]): Stats {
  const L = rows.map(([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b).sort((a, b) => a - b);
  let hx = 0;
  let hy = 0;
  let C = 0;
  for (const [r, g, b] of rows) {
    hx += (2 * r - g - b) / 2;
    hy += (Math.sqrt(3) / 2) * (g - b);
    C += Math.max(r, g, b) - Math.min(r, g, b);
  }
  return {
    lum: L.reduce((a, v) => a + v, 0) / L.length,
    chroma: C / rows.length,
    hue: ((Math.atan2(hy, hx) * 180) / Math.PI + 360) % 360,
    dark: L[Math.floor(L.length * 0.05)],
    bright: L[Math.floor(L.length * 0.995)],
  };
}

/** The dither's cells and Soft's colour at the same cells, as stats (0..255). */
function compare(own: boolean, chat: boolean) {
  const { f, field } = draw(own, chat);
  const c = new Float32Array(4);
  const pc = new Float32Array(3);
  const got: number[][] = [];
  const want: number[][] = [];
  for (let y = 0; y < f.height; y++)
    for (let x = 0; x < f.width; x++) {
      const o = (y * f.width + x) * 4;
      got.push([f.data[o], f.data[o + 1], f.data[o + 2]]);
      soft(field, ((x + 0.5) / f.width) * aspect, (y + 0.5) / f.height, c, pc);
      want.push([c[0], c[1], c[2]]);
    }
  return { got: stats(got), want: stats(want) };
}

describe('Dither over a picture keeps the picture', () => {
  for (const [name, own, chat] of [
    ['a tinted picture on home (the owner’s)', false, false],
    ['a picture in its own colours on home', true, false],
    ['a picture in its own colours in a chat (D05)', true, true],
    ['a tinted picture in a chat', false, true],
  ] as const) {
    it(`${name}: the mean light within 4%, the chroma within 8%, the hue within 6 degrees, dark parts dark and the moon bright`, () => {
      const { got, want } = compare(own, chat);
      if (process.env.FX_LOG) console.log(name, JSON.stringify({ got, want }));
      const ground = 0.2126 * 12 + 0.7152 * 12 + 0.0722 * 14;
      // The light above the stage's ink: what the dither shares out among its cells.
      expect(Math.abs((got.lum - ground) / (want.lum - ground) - 1)).toBeLessThan(0.04);
      // Within 8%, or a unit of 255 where the chroma is a few units (a dim tint in a chat: an 8-bit cell rounds it).
      expect(Math.abs(got.chroma - want.chroma)).toBeLessThan(Math.max(0.08 * want.chroma, 1));
      expect(Math.abs(((got.hue - want.hue + 540) % 360) - 180)).toBeLessThan(6);
      // The darkest twentieth stays as dark as the picture's; the brightest cells reach about its light (the top two levels of the light stand an eighth apart).
      expect(got.dark).toBeLessThanOrEqual(want.dark + 2);
      expect(got.bright).toBeGreaterThanOrEqual(want.bright * 0.9);
    });
  }

  /**
   * Round 13, part two: the same picture made of crisp cells. Region by region (a dark sky, the moon, the warm
   * horizon, the dark ridges) the dithered cells' mean colour is the picture's own as Soft shows it, read here
   * straight from the test picture under Soft's mask (not through the field's sampling), and the region's
   * darkest and brightest twentieth stand where Soft's do: never lit dots over ink, never a fog.
   */
  it('region by region the mean colour and the spread of light are the picture’s', () => {
    const { f, field } = draw(true, false);
    const c = new Float32Array(4);
    const lut = field.lut;
    const z = 0.86;
    // Regions in canvas fractions (x, y, w, h).
    const regions: Record<string, [number, number, number, number]> = {
      sky: [0.04, 0.03, 0.3, 0.14],
      moon: [0.76, 0.2, 0.05, 0.07],
      horizon: [0.08, 0.6, 0.35, 0.08],
      ridges: [0.1, 0.93, 0.8, 0.05],
    };
    const lum = (p: number[]) => 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2];
    for (const [name, [rx, ry, rw, rh]] of Object.entries(regions)) {
      const got: number[][] = [];
      const want: number[][] = [];
      for (let y = Math.floor(ry * f.height); y < Math.ceil((ry + rh) * f.height); y++)
        for (let x = Math.floor(rx * f.width); x < Math.ceil((rx + rw) * f.width); x++) {
          const o = (y * f.width + x) * 4;
          got.push([f.data[o], f.data[o + 1], f.data[o + 2]]);
          const px = ((x + 0.5) / f.width) * aspect;
          const py = (y + 0.5) / f.height;
          field.flat = true;
          field.shade(px, py, c);
          field.flat = false;
          const a = Math.min(1, c[3] * 1.25);
          // The picture as home frames it (Look.imageTop), sampled straight from the generator.
          const raw = pixel(0.5 + (px / aspect - 0.5) * z, 0.01 + py * z, aspect);
          want.push([0, 1, 2].map((j) => lut[j] * 255 + (raw[j] - lut[j] * 255) * a));
        }
      const mean = (rows: number[][], j: number) => rows.reduce((s, p) => s + p[j], 0) / rows.length;
      const pct = (rows: number[][], p: number) => {
        const L = rows.map(lum).sort((a, b) => a - b);
        return L[Math.floor((L.length - 1) * p)];
      };
      if (process.env.FX_LOG) console.log(name, [0, 1, 2].map((j) => `${mean(got, j).toFixed(1)}/${mean(want, j).toFixed(1)}`).join(' '), pct(got, 0.05).toFixed(1), pct(want, 0.05).toFixed(1), pct(got, 0.95).toFixed(1), pct(want, 0.95).toFixed(1));
      for (let j = 0; j < 3; j++) {
        const g = mean(got, j);
        const w = mean(want, j);
        // Within 6%, or two levels of 255 where a channel is that dark.
        expect(Math.abs(g - w), `${name} channel ${j}: ${g.toFixed(1)} against ${w.toFixed(1)}`).toBeLessThan(Math.max(0.06 * w, 2));
      }
      // The spread: the darkest twentieth no lighter than Soft's by more than a step of the dark, the brightest
      // twentieth within a dither step of Soft's (cells stand a step either side of the colour they share).
      expect(pct(got, 0.05), `${name} p5`).toBeLessThanOrEqual(pct(want, 0.05) + 4);
      expect(Math.abs(pct(got, 0.95) - pct(want, 0.95)), `${name} p95`).toBeLessThan(Math.max(0.35 * pct(want, 0.95), 6));
    }
  });

  it('a dark region is dark cells a little apart, never lit dots over ink', () => {
    // The sky's top left: every cell lit, and no cell more than about twice the region's mean light.
    const { f, field } = draw(true, false);
    const base = (field.lut[0] + field.lut[1] + field.lut[2]) * 255;
    const cells: number[] = [];
    for (let y = Math.floor(0.03 * f.height); y < 0.17 * f.height; y++)
      for (let x = Math.floor(0.04 * f.width); x < 0.34 * f.width; x++) {
        const o = (y * f.width + x) * 4;
        cells.push(f.data[o] + f.data[o + 1] + f.data[o + 2] - base);
      }
    const mean = cells.reduce((a, v) => a + v, 0) / cells.length;
    expect(mean).toBeGreaterThan(20);
    expect(cells.filter((v) => v < mean * 0.25).length / cells.length).toBeLessThan(0.05);
    expect(Math.max(...cells)).toBeLessThan(mean * 2.6);
  });

  it('a tinted picture is the light stop’s hue in every lit cell, never the ramp’s olive', () => {
    const { f, field } = draw(false, false);
    const lut = field.lut;
    const stop = [lut[600], lut[601], lut[602]];
    const hueOf = (r: number, g: number, b: number) => ((Math.atan2((Math.sqrt(3) / 2) * (g - b), (2 * r - g - b) / 2) * 180) / Math.PI + 360) % 360;
    const want = hueOf(stop[0], stop[1], stop[2]);
    let off = 0;
    let lit = 0;
    for (let i = 0; i < f.data.length; i += 4) {
      const r = f.data[i] - lut[0] * 255;
      const g = f.data[i + 1] - lut[1] * 255;
      const b = f.data[i + 2] - lut[2] * 255;
      if (Math.max(r, g, b) - Math.min(r, g, b) < 12) continue;
      lit++;
      if (Math.abs(((hueOf(f.data[i], f.data[i + 1], f.data[i + 2]) - want + 540) % 360) - 180) > 12) off++;
    }
    expect(lit).toBeGreaterThan(100);
    expect(off / lit).toBeLessThan(0.05);
  });
});
