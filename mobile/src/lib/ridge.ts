/**
 * The foot's light on a screen without a prompt bar (Settings, Limits, Accounts, Now, a chat's changes), r07 of
 * the design run, as a pure rule. r06 laid the band of the bar screens there: with no bar over it, it read as a
 * slab (a ruler-straight top across the width, near-even density to every edge, the same cells on every screen).
 *
 * Here it is a low ridge of light: its top peaks off the middle (`RIDGE_PEAK` px over the bottom edge) and falls
 * to about `RIDGE_SIDE` at the screen's sides, wandering a little so no stretch of it is straight, its slope
 * clamped (never a chimney of cells at the peak). Under the top the cells thin with height through the dither's
 * steps (dense at the foot, a few lone cells near the top); a faint tint of the palette's deepest step leads into
 * it from above (`RIDGE_HAZE`), as the haze does over a prompt bar. Each screen has its own seed: its peak stands
 * on its own side and its grain is its own. A still frame: numbers in, numbers out.
 */
import { paneCells } from './band';

/** The ridge's top at its peak and at the screen's sides (CSS px over the bottom edge), on a phone held upright. */
export const RIDGE_PEAK = 148;
export const RIDGE_SIDE = 44;
/** The steepest the top may climb, in px per px across. */
export const RIDGE_SLOPE = 0.85;
/** The cells' density at the foot under the peak (0..1), and how much of it remains at the foot of a side. */
export const RIDGE_FULL = 0.5;
export const RIDGE_FULL_SIDE = 0.5;
/** How far over the top the tint leads in, as a share of the top's height; its cover at the foot. */
export const RIDGE_HAZE = 0.6;
export const RIDGE_TINT = 0.2;
/** The canvas this needs at the most (CSS px): base.css `.foot-light` is this tall. */
export const RIDGE_CANVAS = Math.ceil(RIDGE_PEAK * (1 + RIDGE_HAZE) + 14);

/** The 4x4 ordered dither's thresholds (0..1), row by row: the Field's own. */
export const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);

/** A screen's seed from its name: the same name gives the same ridge on every start. */
export function seedOf(name: string): number {
  let h = 2166136261;
  for (let i = 0; i < name.length; i++) h = Math.imul(h ^ name.charCodeAt(i), 16777619) >>> 0;
  return h;
}

/** A small deterministic generator (0..1) from a seed. */
function gen(seed: number) {
  let s = seed >>> 0 || 1;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}

const smooth = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/** Smooth 1-D value noise over a seeded lattice (0..1). */
function noise1(lattice: Float32Array, x: number): number {
  const n = lattice.length;
  const i = Math.floor(x);
  const f = smooth(x - i);
  const a = lattice[((i % n) + n) % n];
  const b = lattice[(((i + 1) % n) + n) % n];
  return a + (b - a) * f;
}

/** How tall the ridge stands on a screen `screenH` tall: a phone on its side keeps it low (never half the screen). */
export const ridgeScale = (screenH: number) => Math.max(0.55, Math.min(1, screenH / 820));

/**
 * r08: the ridge rises into a screen's free space. `free` is the empty ink between the content's end and the
 * bottom edge (CSS px; 0: not known, or the content scrolls): the peak stands `RIDGE_FREE_GAP` px under the
 * content's end (its highest cell, review r08 #11), a third of the screen's height at the most (`RIDGE_FREE_SHARE`);
 * lower than the plain ridge where the content ends low, down to `RIDGE_LOW`. The answer is how many times the plain ridge's height it stands; the sides rise with it, so a tall
 * ridge runs off both edges of the screen instead of standing as a mound in its middle. Its foot is no denser:
 * the same cells thin over a longer way up.
 */
export const RIDGE_FREE_SHARE = 1 / 3;
export const RIDGE_FREE_GAP = 40;
/** How far a column's cells reach over its top at the most (the grain stretches a column by 0.8 to 1.2). */
export const RIDGE_REACH = 1.2;
/** How far a column's top wanders at the most (CSS px at scale 1 and no raise; `ridgeTops`: 13 + 4.5). */
export const RIDGE_WANDER = 17.5;
/**
 * The free ink is read in steps of this many px (Field.tsx): a row that grows or a card that gains a line (8 px)
 * shapes the ridge again only when it crosses a step (review r08 #11: every 8 px was a new ridge, 52k to 200k cells).
 * Read down, so the ridge never stands nearer the content than the gap.
 */
export const RIDGE_FREE_STEP = 32;
/** The lowest a ridge stands under a content that ends low (times the plain ridge). */
export const RIDGE_LOW = 0.5;
export const ridgeFree = (px: number) => Math.max(0, Math.floor(px / RIDGE_FREE_STEP) * RIDGE_FREE_STEP);
export function ridgeRaise(free: number, screenH: number): number {
  const scale = ridgeScale(screenH);
  const plain = RIDGE_PEAK * scale;
  // review r08 #11: the highest cell, not the peak, ends the gap: a column's cells reach RIDGE_REACH times its top,
  // which wanders RIDGE_WANDER * scale * sqrt(raise) over the hill (at 230 px free the cells came within 8 px)
  // (the wander read at the raise without it, which is the larger: never short). A third of the screen still caps the
  // peak itself, as before.
  // Nothing known (0: the content scrolls, or not read yet): the plain ridge. A content that ends low keeps the ridge
  // under it too, lower than the plain one down to half of it (the gap holds from about 170 px free).
  if (!(free > 0)) return 1;
  const room = (free - RIDGE_FREE_GAP) / RIDGE_REACH;
  const top = Math.min(room - RIDGE_WANDER * scale * Math.sqrt(Math.max(1, room / plain)), screenH * RIDGE_FREE_SHARE);
  return Math.max(RIDGE_LOW, top / plain);
}
/** The canvas a ridge needs on a screen `screenH` tall at the most (CSS px): its tallest peak and the tint over it. */
export const ridgeCanvas = (screenH: number) => Math.ceil(Math.max(RIDGE_PEAK, screenH * RIDGE_FREE_SHARE) * (1 + RIDGE_HAZE) + 14);

/** Where the peak stands (CSS px from the left) on a screen `width` wide for `seed`: off the middle, by 18 to 26% of the
 *  width (cook r11: at 9 to 17% six screens read as one centred, even-sided peak, critic r16 #5). */
export function ridgePeak(width: number, seed: number): number {
  const r = gen(seed ^ 0x9e3779b9);
  const side = r() < 0.5 ? -1 : 1;
  return width * (0.5 + side * (0.18 + 0.08 * r()));
}
/** cook r11: the long flank (away from the near edge) keeps a shoulder this share of the way up from the side's height to the peak's. */
export const RIDGE_SHOULDER = 0.15;
/** cook r12: a ridge raised this much over its plain height (times) takes the raised silhouette whole; between, it blends. */
export const RIDGE_RAISED = 0.6;
/** cook r12: raised, the long flank falls as (1 - s) to this power (nearly straight: no flat top to the middle). */
export const RIDGE_FALL = 1.2;
/** cook r12: raised, the short flank's edge stands this share of the way up from the side's height to the peak's. */
export const RIDGE_NEAR = 0.45;

/**
 * The ridge's top (CSS px over the bottom edge) for each column `cell` px wide across a screen `width` wide: a hill
 * from `RIDGE_SIDE` at both sides to `RIDGE_PEAK` at `ridgePeak`, wandering by a few px (two octaves, seeded),
 * then clamped to `RIDGE_SLOPE` both ways, and scaled by `scale` (`ridgeScale`).
 */
export function ridgeTops(width: number, cell: number, seed: number, scale = 1, raise = 1): Float32Array {
  const cols = Math.max(1, Math.ceil(width / cell));
  const r = gen(seed);
  const lat = Float32Array.from({ length: 32 }, r);
  const lat2 = Float32Array.from({ length: 32 }, r);
  const pk = ridgePeak(width, seed);
  // each screen's peak a little higher or lower than another's (88 to 100% of the peak)
  const peak = RIDGE_PEAK * scale * raise * (0.88 + 0.12 * r());
  const low = RIDGE_SIDE * scale * raise * (raise > 1 ? 1.25 : 1);
  // cook r12: how far this ridge is raised (0 plain, 1 from 1.6 times the plain height on)
  const k = Math.max(0, Math.min(1, (raise - 1) / RIDGE_RAISED));
  const tops = new Float32Array(cols);
  for (let x = 0; x < cols; x++) {
    const px = (x + 0.5) * cell;
    const s = px < pk ? (pk - px) / Math.max(1, pk) : (px - pk) / Math.max(1, width - pk);
    // one flank long and held up, the other short and steep: never the same silhouette mirrored
    const long = (px < pk) === (pk > width / 2);
    // an S from the side to the peak: round at the top, no point, no shelf at the foot
    // (a raised ridge is broader: its shoulders stay high, so it runs off both edges and is no cone in the middle)
    const dome = smooth(1 - Math.min(1, s)) ** (0.75 / raise);
    // cook r12 (X02 read centred): raised, the dome's flat top spread from the peak to past the middle, and the wander
    // put its highest cells there: one even mound in the middle of a free screen. Raised, the long flank falls from the
    // peak all the way to its far edge (`RIDGE_FALL`), the short one is cut by its edge high (`RIDGE_NEAR` of the way
    // up), and the wander is halved: the summit stands where the peak is, the light runs off the near edge.
    const hill = long ? dome + ((1 - Math.min(1, s)) ** RIDGE_FALL - dome) * k : dome;
    const wander = ((noise1(lat, px / 70) - 0.5) * 26 + (noise1(lat2, px / 23) - 0.5) * 9) * (1 - 0.5 * k);
    const base = long ? low + (peak - low) * RIDGE_SHOULDER : low + (peak - low) * RIDGE_NEAR * k;
    tops[x] = Math.max(low * 0.7, base + (peak - base) * hill + wander * scale * Math.sqrt(raise));
  }
  const step = RIDGE_SLOPE * cell;
  for (let x = 1; x < cols; x++) tops[x] = Math.min(tops[x], tops[x - 1] + step);
  for (let x = cols - 2; x >= 0; x--) tops[x] = Math.min(tops[x], tops[x + 1] + step);
  return tops;
}

/** How much of the peak's foot density a column whose top is `top` keeps at its foot (the sides are thinner). */
const footShare = (top: number, peak: number, low: number) => RIDGE_FULL_SIDE + (1 - RIDGE_FULL_SIDE) * smooth((top - low) / Math.max(1, peak - low));

export interface RidgeImage {
  cols: number;
  rows: number;
  /** The screen's own place on the threshold (`ridgeThreshold(x + ox, y + oy)`), so two screens never light the same cells. */
  ox: number;
  oy: number;
  /** The cells' density per cell (0..1), before a list's clearance. */
  density: Float32Array;
  /** The share of the brighter step per cell (0..1, under `density`). */
  bright: Float32Array;
  /** The tint's cover per cell (0..1). */
  tint: Float32Array;
}

/**
 * The ridge over a canvas `width` x `height` CSS px whose bottom edge is the screen's, in cells `cell` px square.
 * `screenH` is the screen's height (`ridgeScale`).
 */
export function ridgeImage(width: number, height: number, cell: number, seed: number, screenH = 915, free = 0): RidgeImage {
  const cols = Math.max(1, Math.ceil(width / cell));
  const rows = Math.max(1, Math.ceil(height / cell));
  const scale = ridgeScale(screenH);
  const raise = ridgeRaise(free, screenH);
  const tops = ridgeTops(width, cell, seed, scale, raise);
  const peak = RIDGE_PEAK * scale * raise;
  const low = RIDGE_SIDE * scale * raise * (raise > 1 ? 1.25 : 1);
  const r = gen(seed ^ 0x51ed27);
  const grain = Float32Array.from({ length: 64 }, r);
  const ox = r() * 32;
  const oy = r() * 32;
  const density = new Float32Array(cols * rows);
  const bright = new Float32Array(cols * rows);
  const tint = new Float32Array(cols * rows);
  for (let y = 0; y < rows; y++) {
    const up = (rows - y - 0.5) * cell;
    for (let x = 0; x < cols; x++) {
      const i = y * cols + x;
      const top = tops[x];
      // the tint: from the foot to RIDGE_HAZE over the top, thinning with no edge
      const hz = up / (top * (1 + RIDGE_HAZE));
      tint[i] = hz >= 1 ? 0 : RIDGE_TINT * (1 - hz) ** 2 * (0.6 + 0.4 * footShare(top, peak, low));
      // the grain: clumps of the screen's own (seeded), so two screens never show the same cells; it also bends
      // the lines of equal density, so the dither's steps never lie along a row (a terraced top)
      const g = noise1(grain, (x * cell) / 31 + ox + noise1(grain, (y * cell) / 29 + oy) * 3);
      const g2 = noise1(grain, (x * cell) / 13 + oy * 2 + noise1(grain, (y * cell) / 11 + ox) * 2.5);
      const t = up / (top * (0.8 + 0.4 * g2));
      if (t >= 1) continue;
      // (under the home indicator it stays thin, as the bar screens' light: lib/band.ts `paneCells`)
      // (a raised ridge thins sooner: the same foot, sparse cells over a longer way up)
      const d = RIDGE_FULL * footShare(top, peak, low) * (1 - smooth(t ** (0.85 / Math.sqrt(raise)))) * (0.72 + 0.56 * g) * paneCells((x + 0.5) * cell, (y + 0.5) * cell, null, width, height);
      density[i] = Math.min(0.62, d);
      // the brighter step: only low and in the fuller part, a few cells
      // (r08: none: a dozen brighter cells at the foot read as noise, not as a core)
      bright[i] = 0;
    }
  }
  return { cols, rows, ox: Math.floor(r() * 997), oy: Math.floor(r() * 991), density, bright, tint };
}

/**
 * The ridge's threshold at a cell (0..1): the R2 low-discrepancy sequence (the plastic number's two fractions), a
 * blue-noise-like spread with no axis. The 4x4 ordered dither lights its sparsest cells on a lattice, so the thin
 * top of the light stepped in shelves and towers along the axes (and interleaved gradient noise drew slanted
 * dashes); on R2 the top dissolves. Its mean is the ordered dither's, so a density means the same share of cells.
 */
export function ridgeThreshold(x: number, y: number): number {
  const v = 0.5 + 0.7548776662466927 * x + 0.5698402909980532 * y;
  return v - Math.floor(v);
}

/** A cell's step (0 none, 1 the palette's deepest, 2 its middle) from its density, bright share and threshold `thr` (`ridgeThreshold`). */
export const ridgeStep = (density: number, bright: number, thr: number): 0 | 1 | 2 => (density > thr ? (thr < bright ? 2 : 1) : 0);
