/**
 * Round 7 of the phone's design run, read as what the rules produce (mobile/src/lib/ridge.ts, band.ts, asks.ts):
 * the foot of a screen without a prompt bar is a ridge, not a slab (no straight top, low at the sides, peaking off
 * the middle, thinning with height, each screen its own); the bar screens' cells keep to the pane's lower half
 * beside it, stay thin under the home indicator and end over the keyboard; the ink over the bar leaves a cut glyph
 * at a twentieth; a permission's quieter keys share a row only when their words fit equal parts.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@desk/features/review/model', async () => await import('../src/features/review/model'));
vi.mock('@desk/lib/word-diff', async () => await import('../src/lib/word-diff'));

// By paths the root type check does not follow (the phone's modules resolve `@m` through their own config).
const RIDGE = '../mobile/src/lib/ridge';
const BAND = '../mobile/src/lib/band';
const ASKS = '../mobile/src/lib/asks';
type Img = { cols: number; rows: number; ox: number; oy: number; density: Float32Array; bright: Float32Array; tint: Float32Array };
const ridge = (await import(/* @vite-ignore */ RIDGE)) as {
  RIDGE_PEAK: number;
  RIDGE_SIDE: number;
  RIDGE_SLOPE: number;
  RIDGE_CANVAS: number;
  seedOf: (name: string) => number;
  ridgePeak: (width: number, seed: number) => number;
  ridgeTops: (width: number, cell: number, seed: number, scale?: number) => Float32Array;
  ridgeImage: (width: number, height: number, cell: number, seed: number, screenH?: number) => Img;
  ridgeThreshold: (x: number, y: number) => number;
  ridgeStep: (density: number, bright: number, thr: number) => 0 | 1 | 2;
};
type Pane = { left: number; right: number; top: number; bottom: number };
const band = (await import(/* @vite-ignore */ BAND)) as {
  INK_SOLID: number;
  INDICATOR_H: number;
  INDICATOR_KEEP: number;
  KB_CLEAR: number;
  SIDE_FALL: number;
  inkRows: (band: { rise: number; ink?: boolean } | undefined, cell: number) => number;
  bandInk: (y: number, cutRow: number, inkRise: number) => number;
  paneCells: (px: number, py: number, pane: Pane | null, width: number, height: number, keyboard?: boolean) => number;
};
const asks = (await import(/* @vite-ignore */ ASKS)) as { keysInRow: (labels: string[]) => boolean };
const HAZE = '../mobile/src/lib/haze';
const haze = (await import(/* @vite-ignore */ HAZE)) as { hazeRise: (h: number, w?: number) => number; hazeRiseUp: (h: number, w?: number) => number; hazeAt: (up: number, h: number, s: number, lift?: number, w?: number) => number };
const ROWS = '../mobile/src/lib/diff-rows';
const rows = (await import(/* @vite-ignore */ ROWS)) as { hangOf: (text: string | undefined) => number };
const src = (rel: string) => readFileSync(new URL(`../mobile/src/${rel}`, import.meta.url), 'utf8');

const CELL = 2;
const SCREENS = ['settings', 'limits', 'accounts', 'now', 'changes', 'diff'];

/** The cells the Field lights for a ridge (the same step rule and threshold it draws with). */
function lit(img: Img): Uint8Array {
  const out = new Uint8Array(img.cols * img.rows);
  for (let y = 0; y < img.rows; y++)
    for (let x = 0; x < img.cols; x++) {
      const i = y * img.cols + x;
      out[i] = ridge.ridgeStep(img.density[i], img.bright[i], ridge.ridgeThreshold(x + img.ox, y + img.oy));
    }
  return out;
}
/** Per column, how high its topmost lit cell stands over the foot (CSS px; 0: none). */
function tops(img: Img, cells: Uint8Array): number[] {
  return Array.from({ length: img.cols }, (_, x) => {
    for (let y = 0; y < img.rows; y++) if (cells[y * img.cols + x]) return (img.rows - y) * CELL;
    return 0;
  });
}
/** The share of lit cells in a block of columns and of heights over the foot (CSS px). */
function share(img: Img, cells: Uint8Array, x0: number, x1: number, up0: number, up1: number): number {
  let n = 0;
  let on = 0;
  for (let y = 0; y < img.rows; y++) {
    const up = (img.rows - y - 0.5) * CELL;
    if (up < up0 || up >= up1) continue;
    for (let x = Math.floor(x0 / CELL); x < Math.ceil(x1 / CELL); x++) {
      n++;
      if (cells[y * img.cols + x]) on++;
    }
  }
  return on / Math.max(1, n);
}

describe('the foot of a screen without a bar is a ridge', () => {
  for (const width of [412, 820]) {
    it(`at ${width} px: no straight top, low at the sides, a peak off the middle`, () => {
      for (const name of SCREENS) {
        const seed = ridge.seedOf(name);
        const img = ridge.ridgeImage(width, ridge.RIDGE_CANVAS, CELL, seed, width > 700 ? 1180 : 915);
        const cells = lit(img);
        const t = tops(img, cells);
        // The top: never one row for more than 8 columns running (16 px; r08 was one row across 1,000 px).
        let run = 1;
        let most = 1;
        for (let x = 1; x < t.length; x++) {
          run = t[x] === t[x - 1] ? run + 1 : 1;
          most = Math.max(most, run);
        }
        expect(most, `${name}: longest run of one row`).toBeLessThanOrEqual(8);
        // Low at the sides, high near the peak (the outer 30 px against the highest 30 px).
        const side = Math.max(...t.slice(0, 15), ...t.slice(-15));
        const peak = Math.max(...t);
        expect(side, `${name}: side`).toBeLessThanOrEqual(72);
        expect(peak, `${name}: peak`).toBeGreaterThanOrEqual(104);
        expect(peak).toBeLessThanOrEqual(ridge.RIDGE_PEAK + 12);
        // The peak stands off the middle.
        const at = ridge.ridgePeak(width, seed);
        expect(Math.abs(at - width / 2), `${name}: peak off the middle`).toBeGreaterThanOrEqual(width * 0.08);
      }
    });
  }

  it('thins with height in at least four steps under its peak', () => {
    for (const name of SCREENS) {
      const seed = ridge.seedOf(name);
      const img = ridge.ridgeImage(412, ridge.RIDGE_CANVAS, CELL, seed);
      const cells = lit(img);
      const at = ridge.ridgePeak(412, seed);
      const bands = [0, 24, 48, 72, 96].map((up) => share(img, cells, at - 40, at + 40, up, up + 24));
      for (let i = 1; i < bands.length; i++) expect(bands[i], `${name} band ${i}`).toBeLessThan(bands[i - 1]);
      expect(bands[0]).toBeGreaterThan(0.25);
      expect(bands[0]).toBeLessThan(0.65);
    }
  });

  it('its top never climbs faster than its slope (no chimney of cells at the peak)', () => {
    for (const name of SCREENS) {
      const t = ridge.ridgeTops(412, CELL, ridge.seedOf(name));
      for (let x = 1; x < t.length; x++) expect(Math.abs(t[x] - t[x - 1])).toBeLessThanOrEqual(ridge.RIDGE_SLOPE * CELL + 1e-4);
    }
  });

  it('each screen has its own cells', () => {
    const imgs = SCREENS.map((n) => lit(ridge.ridgeImage(412, ridge.RIDGE_CANVAS, CELL, ridge.seedOf(n))));
    for (let a = 0; a < imgs.length; a++)
      for (let b = a + 1; b < imgs.length; b++) {
        let on = 0;
        let differ = 0;
        for (let i = 0; i < imgs[a].length; i++) {
          if (imgs[a][i] || imgs[b][i]) on++;
          if (!!imgs[a][i] !== !!imgs[b][i]) differ++;
        }
        expect(differ / on, `${SCREENS[a]} vs ${SCREENS[b]}`).toBeGreaterThan(0.3);
      }
  });

  it('a phone on its side keeps it low; a tint leads into it from above and never reaches the canvas top', () => {
    const img = ridge.ridgeImage(915, ridge.RIDGE_CANVAS, CELL, ridge.seedOf('settings'), 412);
    expect(Math.max(...tops(img, lit(img)))).toBeLessThanOrEqual(412 * 0.22);
    const up = ridge.ridgeImage(412, ridge.RIDGE_CANVAS, CELL, ridge.seedOf('settings'));
    const cells = lit(up);
    const t = tops(up, cells);
    const x = t.indexOf(Math.max(...t));
    // Over the topmost cell the tint goes on a while, thinning; the canvas's first row has none.
    const row = up.rows - Math.ceil(t[x] / CELL) - 4;
    expect(up.tint[row * up.cols + x]).toBeGreaterThan(0);
    for (let c = 0; c < up.cols; c++) expect(up.tint[c]).toBe(0);
  });

  it('dissolves on a threshold with the ordered dither\'s mean and no lattice', () => {
    let sum = 0;
    const n = 64 * 64;
    for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) sum += ridge.ridgeThreshold(x, y);
    expect(sum / n).toBeGreaterThan(0.47);
    expect(sum / n).toBeLessThan(0.53);
    // At a tenth of density the lit cells do not sit on rows of a 4-cell lattice (the ordered dither's shelves).
    const rows = new Set<number>();
    for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) if (ridge.ridgeThreshold(x, y) < 0.1) rows.add(y % 4);
    expect(rows.size).toBe(4);
  });
});

describe('the bar screens\' cells against the pane', () => {
  // A 412 x 915 phone: the pane 10 px in from each side, 112 px tall, 32 px over the foot.
  const W = 412;
  const H = 915;
  const pane = { left: 10, right: 402, top: 771, bottom: 883 };
  const mid = (pane.top + pane.bottom) / 2;

  it('beside the pane: none above its mid height, fuller toward its lower corners, the same both sides', () => {
    for (const x of [2, 6]) {
      expect(band.paneCells(x, mid - 10, pane, W, H)).toBe(0);
      expect(band.paneCells(x, pane.top, pane, W, H)).toBe(0);
      const a = band.paneCells(x, mid + 20, pane, W, H);
      const b = band.paneCells(x, pane.bottom - 4, pane, W, H);
      expect(b).toBeGreaterThan(a);
      expect(band.paneCells(W - x, mid + 20, pane, W, H)).toBeCloseTo(a, 9);
      expect(band.paneCells(W - x, pane.bottom - 4, pane, W, H)).toBeCloseTo(b, 9);
    }
  });

  it('on a tablet the cells beside the pane fall off toward the screen\'s edges', () => {
    const tab = { left: 100, right: 720, top: 1040, bottom: 1140 };
    const near = band.paneCells(90, 1110, tab, 820, 1180);
    const far = band.paneCells(10, 1110, tab, 820, 1180);
    expect(near).toBeGreaterThan(far);
    expect(band.paneCells(810, 1110, tab, 820, 1180)).toBeCloseTo(far, 9);
  });

  it('under the home indicator the cells stay thin; off the middle they do not', () => {
    for (let up = 2; up < band.INDICATOR_H; up += 6) {
      expect(band.paneCells(W / 2, H - up, null, W, H)).toBeLessThanOrEqual(band.INDICATOR_KEEP + 1e-9);
      expect(band.paneCells(40, H - up, null, W, H)).toBe(1);
    }
    expect(band.paneCells(W / 2, H - band.INDICATOR_H - 30, null, W, H)).toBe(1);
  });

  it('with the keyboard up: nothing under the pane, and beside it the cells end over its lower edge', () => {
    expect(band.paneCells(W / 2, pane.bottom + 4, pane, W, H, true)).toBe(0);
    expect(band.paneCells(4, pane.bottom - band.KB_CLEAR + 1, pane, W, H, true)).toBe(0);
    expect(band.paneCells(4, pane.bottom - 30, pane, W, H, true)).toBeGreaterThan(0);
  });
});

describe('the ink over the bar', () => {
  it('fades over 48 px, whole for the last 10: a glyph the solid ink cuts stands at a twentieth', () => {
    const rows = band.inkRows({ rise: 58 }, CELL);
    expect(rows * CELL).toBe(48);
    expect(band.INK_SOLID).toBe(10);
    expect(band.bandInk(0, 0, rows)).toBeLessThanOrEqual(0.1);
    for (let y = 1; y < rows; y++) expect(band.bandInk(y, 0, rows) - band.bandInk(y - 1, 0, rows)).toBeLessThanOrEqual(0.1 + 1e-9);
    // 12 px over the solid ink (a cap height): nine tenths and more.
    expect(band.bandInk(rows - 1 - 12 / CELL, 0, rows)).toBeGreaterThanOrEqual(0.94);
    expect(band.bandInk(rows - 1, 0, rows)).toBe(1);
  });
});

describe('a permission\'s quieter keys', () => {
  it('share one row of equal parts only when every label fits its part', () => {
    expect(asks.keysInRow(['Deny'])).toBe(true);
    expect(asks.keysInRow(['Allow all', 'Deny'])).toBe(true);
    expect(asks.keysInRow(['Allow all edits this session', 'Deny'])).toBe(false);
    expect(asks.keysInRow(['Allow once', 'Allow always', 'Deny'])).toBe(true);
    expect(asks.keysInRow(['a', 'b', 'c', 'd'])).toBe(false);
  });
});

describe('a diff on the phone', () => {
  it('hangs a wrapped line 2 ch in from its own indent', () => {
    expect(rows.hangOf('foo();')).toBe(2);
    expect(rows.hangOf('    return DEFAULT_TTL_MS;')).toBe(6);
    expect(rows.hangOf('\t\tx')).toBe(6);
    expect(rows.hangOf('')).toBe(2);
    expect(rows.hangOf(undefined)).toBe(2);
    const css = src('styles/changes.css');
    expect(css).toContain('padding-left: calc(var(--hang, 2) * 1ch);');
    expect(css).toContain('text-indent: calc(var(--hang, 2) * -1ch);');
  });

  it('says "Tap a line to comment" as a caption that scrolls with the lines, never as a pane over them', () => {
    const tsx = src('screens/Changes.tsx');
    expect(tsx).toMatch(/className="diff-scroll"[^>]*>\s*\{\/\*[\s\S]*?\*\/\}\s*\{mode === 'hint' && \(\s*<p className="dl-caption">/);
    expect(tsx).toContain("{mode && mode !== 'hint' && (");
    expect(tsx).not.toContain('className="rp-hint"');
  });
});

describe('the haze on a wide screen', () => {
  it('stays low on a tablet (the band carries the colour), as it was on a phone', () => {
    expect(haze.hazeRise(1180, 820)).toBeLessThanOrEqual(170);
    expect(haze.hazeRiseUp(1180, 820)).toBeLessThanOrEqual(260);
    expect(haze.hazeAt(200, 1180, 1, 0, 820)).toBe(0);
    expect(haze.hazeRise(915, 412)).toBe(haze.hazeRise(915));
    expect(haze.hazeAt(200, 915, 1, 0, 412)).toBeGreaterThan(0);
  });
});
