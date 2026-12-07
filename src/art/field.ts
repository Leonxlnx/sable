/**
 * The light field behind Sable's surfaces: evaluated on the CPU from two precomputed noise
 * tables (no WebGL), drawn in one of two textures:
 *
 * - `dither`: one pixel per cell, ordered-dithered to a few levels and scaled up without
 *   smoothing. Large stages get coarser cells so a frame stays under 24k cells.
 * - `ascii`: the same field on a glyph grid, one Geist Mono character per cell picked from
 *   a brightness ramp and tinted with the cell's colour. Glyphs are blitted from a small white
 *   atlas into a persistent mask, and only cells whose glyph changed are redrawn; colour is
 *   applied in one composite pass.
 * - `halftone`: the glyph machinery with a ramp of round dots (drawn here) on a square grid.
 * - `soft`: no texture: the dither renderer without quantization, scaled up smoothly. With an
 *   image it is the image itself, cover-fitted and dimmed (`softImageRenderer`).
 *
 * An image (`FieldEngine.setImage`) replaces the pattern: its brightness drives every texture,
 * coloured by the palette or by its own colours. `Look.spot` confines the light around a point
 * with a smooth falloff applied before quantization, so its edge is dithered like the rest.
 *
 * This module has no DOM dependencies, so it runs both in `field.worker.ts` on an
 * OffscreenCanvas (the normal path) and on the main thread as a fallback. `FieldEngine` owns
 * the clock and frame loop; whoever hosts it decides when it runs.
 */

export type DitherVariant = 'streaks' | 'aurora' | 'streak' | 'bloom' | 'tubes' | 'tiles';
export type DitherPalette = 'ember' | 'iris' | 'forest' | 'mint' | 'amber' | 'spectrum' | 'mono' | 'custom';
export type DitherTexture = 'dither' | 'ascii' | 'halftone' | 'soft';

export interface Look {
  /**
   * Confines the light around a point: [x, y] 0..1 across the stage, and reach 0..1 (1 = even,
   * no falloff). Absent means no falloff beyond the variant's own.
   */
  spot?: [number, number, number] | null;
  /** Direction of streaks and of the sweep / tubes' wave, in degrees. Absent: the built-in drift. */
  angle?: number;
  /** The 'custom' palette: hue 0..360 and saturation 0..1. */
  hue?: number;
  sat?: number;
  /** With an image: its own colours instead of the palette. */
  imageColour?: boolean;
  /** With an image: the variant's moving pattern played as light over it, 0..1 (0 or absent: the image alone). */
  overlay?: number;
  variant: DitherVariant;
  palette: DitherPalette;
  focus: [number, number];
  gain: number;
  speed: number;
  seed: number;
  /** A full-bleed backdrop: even light edge to edge, darkened softly behind the centre column, capped well below white. */
  full: boolean;
  /** Where the pointer is, -0.5..0.5 across the field; the vanishing point eases a few percent toward it. */
  pointer?: [number, number] | null;
  /** How strongly beats (send, done, fail) show on this field: 0 none, 1 full; above 1 lifts a dim field's beats. */
  react?: number;
  /**
   * The session's horizon in a canvas of a fixed size (DitherField `band`): the stage's width and
   * the band's height as shares of the canvas, and a reference band height (the noise's unit) as a
   * share of its height. The worker eases to them, so a change of the stage or the dock is a glide,
   * never a resized canvas. Absent: the band is the whole canvas.
   */
  band?: [number, number, number] | null;
  /**
   * A full stage behind a reading column (the session's ground): half the column's width and the
   * feather beyond it, in canvas heights from the canvas's centre, and how much of the light the
   * column takes (1: none of it stands behind text). The light thins out toward the column before
   * quantization, so its edge dithers away like a spot's. It stands in for home's hollow.
   * Two more numbers open the column's foot (where the dock stands and no text is read): the foot's
   * height in canvas heights from the canvas's lower edge, and how much of the light the column
   * takes at the very bottom. Absent: the same depth all the way down.
   */
  column?: [number, number, number, number?, number?] | null;
  /**
   * A low light inside the reading column, where a short conversation leaves the stage empty: its
   * centre (canvas heights up from the canvas's lower edge), its vertical radius (canvas heights), how
   * much of the column's depth it opens there (0..1), and optionally its centre right of the canvas's
   * middle and its horizontal radius (canvas heights) and its tilt (degrees, the left end higher).
   * Its cells are the field's own (`Field.bloomLevels`), never tone. Eased in the field; absent or 0: none.
   */
  bloom?: [number, number, number, number?, number?, number?] | null;
  /**
   * A picture stood on its top edge: the share of its height (and, about its middle, of its width) that
   * shows, so what lies in its lower middle, where a horizon usually is, stands lower on the stage.
   * Absent: the picture is centred.
   */
  imageTop?: number;
  /**
   * A picture behind a chat's reading column (the ground): its two sides are evened out (`IMAGE_SIDES`),
   * so its brightest part is never one strip at an edge, and its colour is this much quieter (0..1).
   */
  imageSides?: number;
  /**
   * A chat's picture in the Dither style (the ground, never the Settings miniature or home): its colour keeps this
   * many times the chroma the field's light leaves it (`IMAGE_LIFT`; at a chat's level a tinted ink painting was a
   * grey khaki), never more than the picture's own; and its tone behind the reading column and in its darkest
   * light is this many levels (`IMAGE_TONE`), so no regular dot screen stands behind text. Absent: as the miniature.
   */
  imageLift?: number;
  imageTone?: number;
  /**
   * Home's light reaches higher at a low strength (0..1): a second, taller falloff from the focus
   * given this share, so the upper stage holds a few quiet cells instead of flat black. The hollow
   * behind the centre still keeps the headline on ink.
   */
  rise?: number;
  /**
   * A second hue from the palette's own ramp (0..1): where a slow, wide drift of noise lies high, a lit
   * cell takes the colour the ramp has a step further up (`HUE2_STEP`) at the cell's own brightness, so
   * the light reads in two tones of one palette (deep and clear) and no new colour comes in. Patterns only.
   */
  hue2?: number;
  /**
   * More light where nothing is read (0..1, a share on top of the band's own lift, `BAND_LIFT`): beside
   * the reading column and deep in its foot, never behind a line of text. The waiting band is clearer
   * there; a canvas opacity would have lifted the cells behind the text as much. Patterns only.
   */
  clear?: number;
  /**
   * A faint field over the rest of a chat's stage (0..1, a share of the pattern's light), in slow patches:
   * above the band the stage is never flat ink. Behind the text only a share of it (`UPPER_IN`), as tone,
   * so no edge of it follows the column. Patterns beside a column only.
   */
  upper?: number;
}

/**
 * A one-shot disturbance that travels through the cells:
 * - `send`: a pressure wave leaves the point: a thin bright crest that bends the pattern outward,
 *   a darker trough behind it, a weaker echo, and a short flash where it started.
 * - `pulse`: the same wave, softer (onboarding steps, sign-in, the ultra edge).
 * - `done`: the reverse: a soft ring closes in on the point and settles there.
 * - `fail`: the light dips, spreading out from the point, and recovers.
 */
export type FieldBeat = 'send' | 'pulse' | 'done' | 'fail';

/** What the host measured: CSS size, device pixel ratio, and the requested cell size (dither). */
export interface Metrics {
  width: number;
  height: number;
  dpr: number;
  cell: number;
  /** Dither: the most cells before they grow coarser (absent: MAX_CELLS). */
  cap?: number;
}

type RGB = [number, number, number];

const hex = (h: string): RGB => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

/** shadow → body → light → hot */
const PALETTES: Record<DitherPalette, [RGB, RGB, RGB, RGB]> = {
  // The shadow stop is the stage colour (--sheet), so the field melts into the surface.
  ember: [hex('#0c0c0e'), hex('#7a2608'), hex('#f2702e'), hex('#ffe2bc')],
  iris: [hex('#0c0c0e'), hex('#262c84'), hex('#6c88ff'), hex('#e2ebff')],
  // Sunlit foliage: deep green through yellow-green to pale cream.
  forest: [hex('#0c0c0e'), hex('#174a1e'), hex('#9cc23e'), hex('#f3efc8')],
  mint: [hex('#0c0c0e'), hex('#0b6444'), hex('#45dc98'), hex('#e4ffec')],
  // --amber: waiting on you.
  // Its light on the token's own hue (oklch 82); its body warmer (oklch 0.5 0.104 70, less green): a dim cell on
  // the token's hue is a dark yellow, which the eye reads as olive, and the band's dim cells read as a mustard
  // wash (the r20 critic). A lamp's light warms as it dims: the band's cells now do too (round 14).
  amber: [hex('#0c0c0e'), hex('#88570c'), hex('#ecc064'), hex('#fff3d6')],
  spectrum: [hex('#0c0c0e'), hex('#3a1a66'), hex('#e0649e'), hex('#ffe6c8')],
  mono: [hex('#0c0c0e'), hex('#2c2c30'), hex('#909096'), hex('#f2f2f0')],
  // Replaced by customPalette() from the look's hue and saturation.
  custom: [hex('#0c0c0e'), hex('#2c2c30'), hex('#909096'), hex('#f2f2f0')],
};

function hsl(h: number, s: number, l: number): RGB {
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => Math.round((l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))) * 255);
  return [f(0), f(8), f(4)];
}

let customKey = '';
let customStops: [RGB, RGB, RGB, RGB] = PALETTES.custom;
/** A palette from one hue: the same shadow, a deep body, a clear light and a pale, less saturated hot end. */
function customPalette(hue = 28, sat = 0.7): [RGB, RGB, RGB, RGB] {
  const key = `${hue}/${sat}`;
  if (key !== customKey) {
    customKey = key;
    customStops = [PALETTES.mono[0], hsl(hue, sat * 0.9, 0.2), hsl(hue, sat, 0.56), hsl(hue, sat * 0.5, 0.9)];
  }
  return customStops;
}

const paletteOf = (s: Look) => (s.palette === 'custom' ? customPalette(s.hue, s.sat) : PALETTES[s.palette]);

/** An image as the field samples it: cover-fitted to the stage, brightness and colour per pixel (0..1). */
interface ImagePixels {
  w: number;
  h: number;
  aspect: number;
  lum: Float32Array;
  rgb: Float32Array;
  /** The brightness blurred wide (made once, for a chat's reading column: Field.image). */
  soft?: Float32Array;
}

/** A box blur of `lum` (w x h) with radius `r`, twice over: about a Gaussian, wide and soft. */
function blurred(lum: Float32Array, w: number, h: number, r: number): Float32Array {
  const a = lum.slice();
  const b = new Float32Array(w * h);
  const pass = (src: Float32Array, dst: Float32Array, n: number, m: number, step: number, line: number) => {
    // n lines of m samples each; a sample's neighbours are `step` apart, lines `line` apart.
    for (let i = 0; i < n; i++) {
      const o = i * line;
      let acc = 0;
      for (let k = -r; k <= r; k++) acc += src[o + Math.min(m - 1, Math.max(0, k)) * step];
      for (let j = 0; j < m; j++) {
        dst[o + j * step] = acc / (2 * r + 1);
        acc += src[o + Math.min(m - 1, j + r + 1) * step] - src[o + Math.max(0, j - r) * step];
      }
    }
  };
  for (let t = 0; t < 2; t++) {
    pass(a, b, h, w, 1, w);
    pass(b, a, w, h, w, 1);
  }
  return a;
}

/** How far up its ramp a cell of the second hue takes its colour (Look.hue2), in 255ths. */
export const HUE2_STEP = 84;
/**
 * The ramp's light stop: the second hue goes no further up (past it the ramp turns pale, and a pale tone
 * brought down to a cell's brightness is a greyer one, not a clearer one), and a cell already there keeps its own.
 */
export const HUE2_TOP = 170;
/** A dither cell's light under which the second hue is not worked out (Field.finish): it could not be seen. */
export const HUE2_FLOOR = 0.04;

/** How much further home's light reaches at its low strength (Look.rise). */
export const RISE_REACH = 1.7;

/** A pattern's light beside a reading column bends over here (0..1): the brightest spot of a chat is never its corner. */
export const GROUND_CAP = 0.5;

/**
 * The chat's band (a pattern beside a reading column, round 7): one light, low under and behind the
 * dock, centred on the stage (round 13: leaning left, with an arm rising to the upper left, it lit the
 * left gutter a third brighter than the right, a smudge beside the text), reaching `BAND_RISE` canvas
 * heights up, the same on both sides, and giving up part of itself toward the stage's sides. The send
 * key keeps a hollow of its own (`KEY_HOLLOW`). It is applied after the floor, so the quantization thins
 * it out cell by cell: no contour of it follows the column or an axis. Two gutters lit over the stage's
 * whole height read as stage lights round a dead column.
 */
export const BAND_RISE = 0.5;
/** On a tall stage the band is no taller than this share of the stage's width. */
export const BAND_RISE_WIDE = 0.6;
export const BAND_LEAN = 0;
/**
 * The band is the richest thing on a chat's stage: where it is at its fullest, outside the text (beside
 * the column and in its foot), its cells are this much clearer, so its peak is the stage's peak
 * (about rgb(26,66,50) at the default; flat, the band was a dim strip).
 */
export const BAND_LIFT = 0.9;
/** Where the lifted band's light bends over (0..1). */
export const BAND_TOP = 0.56;
/**
 * The column's edge inside the band wanders: the column is up to this many canvas heights wider, row by
 * row on a slow noise, so no straight line of cells stands beside the text (at 1920 the dark column
 * was a soft rectangle between the gutters' light and the void's).
 */
export const BAND_WANDER = 0.14;
/** The third tone: how far up its ramp a cell at the band's peak takes its colour, where the second hue's pools lie highest. */
export const HUE3_TOP = 204;
export const BAND_SHIFT = 0;
export const BAND_SIDE = 0.5;
/**
 * The band's light beside the column falls off with the distance from the column's edge (canvas heights:
 * at this distance it keeps half), so its crest stands in the open stage beside and under the dock and
 * never against the stage's sides: lit at full past the feather, a narrow stage's flanks were two pillars
 * on the sheet's edges (round 8).
 */
export const BAND_REACH = 0.15;
/**
 * While the chat waits on the person the band's reach beside the column is this share of `BAND_REACH` (eased with
 * the palette): the amber stood as two coarse hot blocks in the stage's lower corners, louder than anything on
 * screen (r24 X-plan, X-question); it is a light under the dock now, its corners a fifth of its middle.
 */
export const WAIT_REACH = 0.6;
/** The faint field above the band (Look.upper): its share at the stage's top against its foot. */
export const UPPER_TOP = 0.62;
/**
 * Faint light fades by value: where a cell would hold under this many of its steps, the steps get finer
 * (up to twice as many), so the band's upper edge and the faint field are a dim weave, never a checker of
 * dark holes. The mean light is the same (the dither is unbiased); only the texture changes.
 */
export const FAINT_STEPS = 2;
const FAINT_INV = 1 / FAINT_STEPS;
/** The faint field's feather beside the column against the band's (Look.upper). */
export const UPPER_FEATHER = 0.4;
/** The faint field's share behind the reading column (tone there), and in the gaps between its patches. */
export const UPPER_IN = 0.8;
export const UPPER_PATCH = 0.55;
/** How much of the band beside the column the gaps between the faint field's patches take. */
export const FLANK_PATCH = 0.2;
/**
 * The hollow round the send key in a chat's ground: the key's centre in half-columns from the stage's
 * centre (right) and from its lower edge (up), the hollow's radius in half-columns and how much light it
 * takes at its centre. The key is the composer's right end: the band's light beside it fought the ivory.
 */
export const KEY_AT: readonly [number, number] = [0.92, 0.1];
export const KEY_HOLLOW = 0.42;
export const KEY_DEPTH = 0.7;
/**
 * The waiting tone's steps beside the column against the weave's (see the renderer's `waitTone`). At a fifth
 * the band was a checker of clear cells and holes, read as squares coarser than the green field's weave
 * beside it (the review of desk round 10); at two fifths it is a finer weave of the field's own cells that
 * still reads amber, never the brown of the weave's full steps.
 */
export const WAIT_STEPS = 0.6;

/**
 * The band's low arm (round 8): from under the dock a little right of the middle (`ARM_FROM`, a share of the
 * width) it rises to the left to `ARM_RISE` canvas heights over the lower edge, `ARM_W` thick each way, at
 * `ARM` of the band's light and thinning as it goes. Off since round 13: it was the left gutter's smudge, the
 * light leaning out of the column (the r20 critic, D02 to D05); the band under the dock carries the light.
 */
export const ARM = 0;
export const ARM_FROM = 0.64;
export const ARM_RISE = 0.48;
export const ARM_W = 0.12;

/**
 * The waiting band (round 9): while the chat waits on the person the ground's light beside the dock is one dense
 * low band, whole up to `WAIT_FLAT` of its height and then a soft edge to nothing `WAIT_RISE` stage heights over
 * the lower edge, so the ordered dither thins it out as a soft upper edge. The resting band's long tail and its
 * arm, at the waiting tone's few clear steps, were lone 8 px squares rising in columns far above the band.
 */
export const WAIT_RISE = 0.17;
export const WAIT_FLAT = 0.42;
/** The edge's last light is let go of: below a fifth the ordered dither lit single cells far apart above the band. */
export const WAIT_FLOOR = 0.2;

/**
 * A picture's dither step wider than this many even shares of the light (1/lv) is taken in two halves: at eight levels
 * the top three of them (11, 13 and 15 of 64), where a bright region dithers (the owner's moon, between 25/64 and 36/64).
 */
export const PICTURE_WIDE = 1.25;

/**
 * The two levels a picture's cell of light `m` (0..1) is dithered between at `lv` levels even in the square root
 * of the light (the renderer's picture branch), a step wider than PICTURE_WIDE / lv of the light taken in two halves
 * (round 14: the upper steps, where a bright region dithers). Pure, for the tests.
 */
export function pictureStep(m: number, lv: number): [number, number] {
  const k0 = (Math.sqrt(m) * lv) | 0;
  let lo = (k0 * k0) / (lv * lv);
  let hi = ((k0 + 1) * (k0 + 1)) / (lv * lv);
  if (2 * k0 + 1 > PICTURE_WIDE * lv) {
    const mid = (lo + hi) * 0.5;
    if (m < mid) hi = mid;
    else lo = mid;
  }
  return [lo, hi];
}

/**
 * Where a chat's ground reads its pattern at `x` (in stage units, `aspect` wide): the right half as it is, the
 * left half its mirror image. The person's pattern runs on its own course across the stage, so one gutter stood
 * brighter than the other by chance (0.85 left to right at the dock in r21 D03, 1.35 in r20 D03e): the reading
 * column is centred, its light is too (round 14). Behind the text only a share of it shows, as tone.
 */
export function mirrorX(x: number, aspect: number): number {
  const c = aspect * 0.5;
  const d = x < c ? c - x : x - c;
  // Within MIRROR_SOFT of the axis the fold is rounded (C1: level at the axis, its own slope at the edge): a plain
  // fold put a kink on the axis, and where the pattern rose away from it that kink was a dark V under the dock's
  // middle, a notch between two lobes (r27 D03 at x 860: 16 against 28 either side, round 16).
  return d < MIRROR_SOFT ? c + (d * d) / (2 * MIRROR_SOFT) + MIRROR_SOFT * 0.5 : c + d;
}
/** How far from the stage's centre (canvas heights) the mirror's fold is rounded (`mirrorX`). */
export const MIRROR_SOFT = 0.16;
/**
 * The band behind the dock is one light (round 16): where it is (`groundBand`), the pattern's own swing is held
 * this much toward its middle (`BAND_MID`), so its drift is texture in the light, never two lobes and a gap.
 */
export const BAND_EVEN = 0.6;
export const BAND_MID = 0.52;
/**
 * A beat's lift of the whole band shows above the composer, never through its glass (round 16, r27 S06b: the `done`
 * beat lifted the horizon behind the pane, and its landing swell sat on the pane's top edge, a green stain 16 to 48
 * through the glass's middle): from this far over the horizon's crest (band heights) to `GLASS_TO` under it it goes.
 */
export const GLASS_FROM = -0.04;
export const GLASS_TO = 0.12;
/** Where the glass begins in the column's foot on a chat's ground (shares of the foot's height from its top). */
export const GLASS_FOOT = 0.2;
/** How much of a beat reaches what lies at band height `by` (the composer stands under the crest). Pure, for the tests. */
export function overGlass(by: number): number {
  const u = (by - HORIZON_APEX - GLASS_FROM) / (GLASS_TO - GLASS_FROM);
  return u <= 0 ? 1 : u >= 1 ? 0 : 1 - u * u * (3 - 2 * u);
}

/**
 * A chat's picture behind the reading column (round 18): its bright parts are calmed where text is read, its dark
 * parts kept, so a horizon of light that crosses the column (r27 and r32 D05: an ember band behind a list) stays in
 * the margins as the picture has it and is a quiet tone behind the words. Over `CALM_KNEE` of the picture's own
 * luminance the light rises at `CALM_SLOPE` of its pace; the framing is never changed (0.3.14). `Field.calmAt` says
 * where: from `CALM_FROM` of the column's hold to whole at `CALM_WHOLE` (with the wash's feather, about 20 px
 * outside the text's edge to 50 px inside it).
 */
export const CALM_KNEE = 0.18;
export const CALM_SLOPE = 0.2;
export const CALM_FROM = 0.2;
export const CALM_WHOLE = 0.75;
/** The calmed luminance of a picture's colour of luminance `l` (0..1). Pure, for the tests. */
export function pictureCalm(l: number): number {
  return l <= CALM_KNEE ? l : CALM_KNEE + (l - CALM_KNEE) * CALM_SLOPE;
}

/**
 * The band on a chat's ground falls off before the stage's lower edge (round 18): `groundBand` and the column's deep
 * foot both peak on the last row, and between the pane's lower edge and the stage's foot (18 px) that light stood as a
 * thin line brighter than the band above it (r31 T02 and T03, green 56 against 25 to 36). Over the lowest `FOOT_FALL` of
 * the column's foot (60 px of 180) it eases down to `FOOT_KEEP` of itself, so its peak lies behind the pane.
 */
export const FOOT_FALL = 0.34;
export const FOOT_KEEP = 0.4;
/** What the band keeps `u` column feet over the stage's lower edge (0 the edge). Pure, for the tests. */
export function footEdge(u: number): number {
  if (!(u < FOOT_FALL)) return 1;
  const s = u <= 0 ? 0 : u / FOOT_FALL;
  return FOOT_KEEP + (1 - FOOT_KEEP) * s * s * (3 - 2 * s);
}

/** How much light the waiting band has at height `y` (0 the stage's top, 1 its lower edge). */
export function waitBand(y: number): number {
  const u = (1 - y) / WAIT_RISE;
  if (u >= 1) return 0;
  if (u <= WAIT_FLAT) return 1;
  const s = (u - WAIT_FLAT) / (1 - WAIT_FLAT);
  const v = 1 - s * s * (3 - 2 * s);
  return v <= WAIT_FLOOR ? 0 : (v - WAIT_FLOOR) / (1 - WAIT_FLOOR);
}

/** How much of a pattern's light the chat's band keeps at (x, y), both 0..1 from the top left, on a stage `aspect` wide. */
export function groundBand(x: number, y: number, aspect: number): number {
  const sx = (x - 0.5 - BAND_SHIFT) * 2;
  const rise = Math.min(BAND_RISE, BAND_RISE_WIDE * aspect) * (1 - BAND_LEAN * sx);
  const u = (1 - y) / rise;
  if (u >= 1) return 0;
  const f = 1 - u * u;
  const side = sx * sx;
  const b = f * f * (1 - BAND_SIDE * (side > 1 ? 1 : side));
  // A low arm rises from the band toward the upper left, where the app's light comes from (ARM_*).
  const xr = (ARM_FROM - x) / ARM_FROM;
  if (xr <= 0) return b;
  const ua = (y - 1 + ARM_RISE * (xr > 1 ? 1 : xr)) / ARM_W;
  if (ua <= -1 || ua >= 1) return b;
  const q = 1 - ua * ua;
  const arm = ARM * q * q * (xr < 0.25 ? xr / 0.25 : 1) * (1 - 0.45 * (xr > 1 ? 1 : xr));
  return b > arm ? b : arm;
}

/**
 * The bloom's top is a soft hill, never one flat arc (round 19): three times as wide as tall, its ellipse put a
 * straight top on the light over a short answer, and the dither's threshold drew it as a line (r35 S03b and S06b: a
 * soft green rectangle with a straight top at y 590). Above its centre its height at `ex` (-1..1 across it) is the
 * ellipse's times this: a broad crest over the middle, falling to a low shoulder at three fifths of the way out, the
 * ends a little over it, mirrored about the centre as the ground is. `BLOOM_HILL` is how far the crest rises over the
 * plain ellipse. (A narrower wave, 2.5 turns across, stood as a spike on a flat top.)
 */
export const BLOOM_HILL = 0.24;
export function bloomHill(ex: number): number {
  const a = ex < 0 ? -ex : ex;
  return 1 + BLOOM_HILL * fcos(a * Math.PI * 1.6);
}

/** How much of its saturation a picture gives up when it is drawn in its own colours. */
export const IMAGE_CALM = 0.25;

/**
 * A picture's two sides in a chat (Look.imageSides): the brighter one is held to at most this many
 * times the other's mean light, so the gutters show one picture, not a lit strip beside a dark one.
 */
export const IMAGE_SIDES = 1.45;

/**
 * A picture under a spot (home's Reach) keeps at least this share of its light at any distance: Reach still
 * gathers the light round the focus, but never takes a picture to black at the stage's edge (round 11: home's
 * left edge stood at 13 of 255 where a chat on the same picture runs to its side at 35).
 */
export const SPOT_PICTURE_FLOOR = 0.5;

/**
 * The gain of each side of a picture in a chat (left, right) that keeps its brighter side within
 * `IMAGE_SIDES` of the other: the darker side as it is, the brighter one brought down.
 */
export function sideGains(P: { w: number; h: number; lum: Float32Array }): [number, number] {
  const band = Math.max(1, Math.round(P.w * 0.3));
  let l = 0;
  let r = 0;
  for (let y = 0; y < P.h; y++) {
    const row = y * P.w;
    for (let x = 0; x < band; x++) {
      l += P.lum[row + x];
      r += P.lum[row + P.w - 1 - x];
    }
  }
  const lo = Math.min(l, r);
  const hi = Math.max(l, r);
  if (!(hi > 0) || hi <= lo * IMAGE_SIDES) return [1, 1];
  const k = Math.max(0.35, (lo * IMAGE_SIDES) / hi);
  return l > r ? [k, 1] : [1, k];
}

/**
 * Rows an image is sampled at: finer than the fine cells a picture is drawn in (a chat's 160,000 cells
 * are about 350 rows on a laptop's stage), so no cell sees a sample's edge. At 240 a dark picture's
 * gradients stood as stair-stepped blocks in a chat's flanks (round 9).
 */
const IMAGE_ROWS = 480;
/** The widest a picture is sampled (a 21:9 stage at IMAGE_ROWS). */
const IMAGE_COLS = 1200;
/** The least time between two samples of one picture while the stage's shape keeps changing. */
const IMAGE_RESAMPLE_MS = 150;

function rasterize(src: CanvasImageSource & { width: number; height: number }, aspect: number): ImagePixels | null {
  const h = IMAGE_ROWS;
  const w = Math.max(2, Math.min(IMAGE_COLS, Math.round(h * aspect)));
  const c = scratch(w, h);
  const ctx = context(c, { willReadFrequently: true });
  if (!ctx || !src.width || !src.height) return null;
  // Cover: the image fills the stage, cropped evenly on the long side.
  const k = Math.max(w / src.width, h / src.height);
  const dw = src.width * k;
  const dh = src.height * k;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, (w - dw) / 2, (h - dh) / 2, dw, dh);
  const d = ctx.getImageData(0, 0, w, h).data;
  const lum = new Float32Array(w * h);
  const rgb = new Float32Array(w * h * 3);
  for (let i = 0, o = 0; i < w * h; i++, o += 4) {
    const r = d[o] / 255;
    const g = d[o + 1] / 255;
    const b = d[o + 2] / 255;
    const l = r * 0.2126 + g * 0.7152 + b * 0.0722;
    // The picture's own colours, a quarter quieter: it stands behind an interface, on home and in a chat alike.
    rgb[i * 3] = r + (l - r) * IMAGE_CALM;
    rgb[i * 3 + 1] = g + (l - g) * IMAGE_CALM;
    rgb[i * 3 + 2] = b + (l - b) * IMAGE_CALM;
    lum[i] = l;
  }
  // A soft blur of a sample's radius, once: the 8-bit steps of a dark gradient and a photo's grain are
  // tone the fine cells' dither carries, never a step or a block at a cell's edge.
  return { w, h, aspect, lum: blurred(lum, w, h, 1), rgb: blurredRgb(rgb, w, h) };
}

/** `blurred` for each of an image's three channels (radius 1). */
function blurredRgb(rgb: Float32Array, w: number, h: number): Float32Array {
  const one = new Float32Array(w * h);
  const out = new Float32Array(w * h * 3);
  for (let j = 0; j < 3; j++) {
    for (let i = 0; i < w * h; i++) one[i] = rgb[i * 3 + j];
    const b = blurred(one, w, h, 1);
    for (let i = 0; i < w * h; i++) out[i * 3 + j] = b[i];
  }
  return out;
}

// ── noise tables (built once per thread, shared by every field) ──

const N = 256;
const MASK = N - 1;
let tables: [Float32Array, Float32Array] | null = null;

function buildNoise(seed: number): Float32Array {
  // Tileable value-noise fbm: each octave is a wrapped lattice, so the table repeats seamlessly.
  let s = seed >>> 0;
  const rand = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  const out = new Float32Array(N * N);
  let amp = 0.5;
  let total = 0;
  for (let period = 4; period <= 64; period *= 2) {
    const lattice = new Float32Array(period * period);
    for (let i = 0; i < lattice.length; i++) lattice[i] = rand();
    const scale = period / N;
    for (let y = 0; y < N; y++) {
      const fy = y * scale;
      const y0 = Math.floor(fy);
      const ty = fy - y0;
      const sy = ty * ty * (3 - 2 * ty);
      const ya = (y0 % period) * period;
      const yb = ((y0 + 1) % period) * period;
      for (let x = 0; x < N; x++) {
        const fx = x * scale;
        const x0 = Math.floor(fx);
        const tx = fx - x0;
        const sx = tx * tx * (3 - 2 * tx);
        const xa = x0 % period;
        const xb = (x0 + 1) % period;
        const top = lattice[ya + xa] + (lattice[ya + xb] - lattice[ya + xa]) * sx;
        const bot = lattice[yb + xa] + (lattice[yb + xb] - lattice[yb + xa]) * sx;
        out[y * N + x] += (top + (bot - top) * sy) * amp;
      }
    }
    total += amp;
    amp *= 0.5;
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}

function getTables() {
  return (tables ??= [buildNoise(7), buildNoise(1913)]);
}

/** Bilinear sample; one unit of (x, y) spans the whole table. */
function sample(tex: Float32Array, x: number, y: number): number {
  const fx = x * N;
  const fy = y * N;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const tx = fx - x0;
  const ty = fy - y0;
  const xa = x0 & MASK;
  const xb = (x0 + 1) & MASK;
  const ya = (y0 & MASK) * N;
  const yb = ((y0 + 1) & MASK) * N;
  const top = tex[ya + xa] + (tex[ya + xb] - tex[ya + xa]) * tx;
  const bot = tex[yb + xa] + (tex[yb + xb] - tex[yb + xa]) * tx;
  return top + (bot - top) * ty;
}

const BAYER = (() => {
  const m = new Float32Array(64);
  const b2 = [0, 2, 3, 1];
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 8; x++) {
      let v = 0;
      for (let bit = 0; bit < 3; bit++) {
        const xx = (x >> bit) & 1;
        const yy = (y >> bit) & 1;
        // The finest spatial bit carries the most weight: that is what makes the pattern fine-grained.
        v += b2[yy * 2 + xx] / 4 ** (bit + 1);
      }
      m[y * 8 + x] = v - 0.5;
    }
  return m;
})();

const sstep = (a: number, b: number, x: number) => {
  const t = x <= a ? 0 : x >= b ? 1 : (x - a) / (b - a);
  return t * t * (3 - 2 * t);
};

/** One step of `now` toward `to` by `k`, landing on it once within a hair (an eased value that settles exactly). */
const eased = (now: number, to: number, k: number) => {
  const v = now + (to - now) * k;
  return Math.abs(to - v) < 0.002 ? to : v;
};

/**
 * The steps a ground's dither cell is quantized in (the renderer's `lv`): `lv` as the column's tone and the foot
 * give it, finer where the cell's light `m` would hold under FAINT_STEPS of them (a dim weave, never a checker of
 * holes), and while the chat waits (`wait`, the field's eased `waitK`) fewer and clearer beside the column
 * (WAIT_STEPS; `tone` the column's own levels at the cell, `levels` the pattern's). Pure: the renderer and
 * tests/ground-contrast.test.ts read it.
 */
export function ditherSteps(lv: number, m: number, tone: number, levels: number, wait: number): number {
  const st = m * lv;
  const faint = st < FAINT_STEPS ? lv * (2 - st * FAINT_INV) : lv;
  if (wait <= 0) return faint;
  const held = lv * (WAIT_STEPS + ((1 - WAIT_STEPS) * (tone - levels)) / (GROUND_IMAGE_LEVELS - levels));
  return wait >= 1 ? held : faint + (held - faint) * wait;
}

/**
 * A glyph's ink against the light above the ground (`m`, its brightest channel; `v` the cell's light): lifted so
 * a dim glyph still reads (a full-bleed backdrop less), and behind a reading column (`inside`, 1 under the text,
 * 0 beside it) never above the light itself: at the lift's floor a faint glyph under the text stood at 12:1 in
 * mint. Pure: the glyph renderer and tests/ground-contrast.test.ts read it.
 */
export function glyphLift(v: number, m: number, full: boolean, inside = 0): number {
  const lift = (full ? 0.3 + 0.48 * Math.sqrt(v) : 0.42 + 0.58 * Math.sqrt(v)) / m;
  if (inside <= 0 || lift <= 1) return lift;
  return lift + (1 - lift) * (inside >= 1 ? 1 : inside);
}

const TAU = 6.28318;

/** How long each beat lasts, ms. */
const BEAT_MS: Record<FieldBeat, number> = { send: 1800, pulse: 1400, done: 1250, fail: 1100 };
/** The `done` beat's trough behind its crest (0.22 until round 18: a band of ink between the landing crest and the composer). */
export const DONE_TROUGH = 0;
const MAX_BEATS = 3;
/** Fronts drawn per frame: a beat draws up to three (its crest, an echo, a flash or settle at its origin). */
const MAX_FRONTS = 9;
/** Floats per front: cx, cy, radius, lead, tail, amp, push, disk, multiply, trough. */
const FS = 10;
/** The pointer's light: reach (field heights), strength, and the spring it follows the pointer on. */
const LIGHT_R = 0.4;
const LIGHT_K = 0.34;
const LIGHT_W = 5.2;

/**
 * The spectrum palette's hues: Sable's own spectrum (the working mark's blue, violet, pink,
 * ember and gold) as a closed loop, held a little below full saturation so a whole stage of
 * it stays a wash of light rather than a rainbow.
 */
const HUE_N = 512;
const HUES = (() => {
  const stops = ['#5b8cf0', '#9a78f2', '#e46aa4', '#f07a48', '#eaa850', '#e46aa4', '#9a78f2'].map(hex);
  const t = new Float32Array(HUE_N * 3);
  for (let i = 0; i < HUE_N; i++) {
    const f = (i / HUE_N) * stops.length;
    const k = Math.floor(f);
    const u = sstep(0, 1, f - k);
    const a = stops[k % stops.length];
    const b = stops[(k + 1) % stops.length];
    const rgb = [0, 1, 2].map((j) => (a[j] + (b[j] - a[j]) * u) / 255);
    const grey = rgb[0] * 0.3 + rgb[1] * 0.55 + rgb[2] * 0.15;
    for (let j = 0; j < 3; j++) t[i * 3 + j] = grey + (rgb[j] - grey) * 0.82;
  }
  return t;
})();
/** cos(x) by table, for per-cell waves: 1024 steps around the circle are far finer than a cell. */
const COS_N = 1024;
const COS = (() => {
  const t = new Float32Array(COS_N);
  for (let i = 0; i < COS_N; i++) t[i] = Math.cos((i / COS_N) * Math.PI * 2);
  return t;
})();
const COS_K = COS_N / (Math.PI * 2);
const fcos = (x: number) => COS[((x * COS_K) | 0) & (COS_N - 1)];
/** The session's horizon, in band heights: where its crest is (from the top), how far it sinks to the
    stage's edges, how far its glow rises, how thick the bright edge is, and the light left below it. */
const HORIZON_APEX = 0.47;
const HORIZON_SAG = 0.6;
const HORIZON_GLOW = 0.36;
const HORIZON_RIM = 0.08;
const HORIZON_GROUND = 0.24;
/**
 * What the band's upward fade leaves of the light at `by` band heights from its top (0 top, 1
 * bottom): the stops of the old overlay in the stage colour, 0 / 0.1 / 0.7 / 1 of ink at 0 / 52 /
 * 80 / 100 % up from the bottom. Above the band nothing is left.
 */
export function bandFade(by: number): number {
  const u = 1 - by;
  if (u <= 0) return 1;
  if (u >= 1) return 0;
  const ink = u <= 0.52 ? (0.1 * u) / 0.52 : u <= 0.8 ? 0.1 + (0.6 * (u - 0.52)) / 0.28 : 0.7 + (0.3 * (u - 0.8)) / 0.2;
  return 1 - ink;
}
const STREAK_COS = Math.cos(-0.6);
const STREAK_SIN = Math.sin(-0.6);
/** Streaks run along a 35° diagonal, rising to the right on screen (y grows downward). */
const STREAKS_COS = Math.cos((35 * Math.PI) / 180);
const STREAKS_SIN = Math.sin((35 * Math.PI) / 180);

/** Tubes: grid pitch (in field heights), and how far the light reaches from the focus. */
const TUBE_G = 0.2;
/** A full-bleed field of tubes is a finer, regular grid. */
const TUBE_G_FULL = 0.1;
const TUBE_REACH = 0.92;
/** Past this distance the brightest rim, after the falloff, stays under the black floor: never evaluated. */
const TUBE_SPAN = 0.8;
/** The travelling wave: radians per tube along its direction, and its angular speed (a 4.2 s period). */
const WAVE_K = 0.9;
const WAVE_W = TAU / 4.2;
/** Full bleed: one long, slow sweep crossing the stage (about 20 tubes per wavelength, an 11 s period). */
const WAVE_K_FULL = 0.32;
const WAVE_W_FULL = TAU / 11;
/** Tiles: a plane seen from above at a slight angle. Horizon (field heights above the top), scales across and along. */
const TILE_H = -2.2;
const TILE_SU = 25;
const TILE_SV = 92;
const TILE_REACH = 0.88;
const TILE_SPAN = 0.84;
/** Tile body: half size and corner radius in cell units, and the width of the lit edge. */
const TILE_HALF = 0.4;
const TILE_R = 0.16;
const TILE_RIM = 0.075;
/** Full bleed: the soft darkening behind the centre column (field heights) and how deep it goes. */
const HOLLOW_Y = 0.45;
const HOLLOW_RX = 0.62;
const HOLLOW_RY = 0.4;
const HOLLOW = 0.64;
/** The stage shape the hollow's size is meant for; a narrower stage gets a smaller hollow. */
const HOLLOW_ASPECT = 1.25;
/** Full bleed: light above this knee rolls off toward KNEE + ROLL, so the brightest cells stay well below white. */
const KNEE = 0.4;
const ROLL = 0.24;
/** Full bleed: how strongly each variant shows, so they sit at the same calm level. */
const FULL_GAIN: Partial<Record<DitherVariant, number>> = { streaks: 2.1, aurora: 1.3, tubes: 0.85, tiles: 0.85 };

// ── the field (shared by both textures) ──

/**
 * The eased look and clock of one field, and the per-point evaluation. `step` once per
 * frame, then `shade` every cell inside `span`. Coordinates are in units of the field's
 * height: px in 0..aspect left to right, py in 0..1 top to bottom.
 */
export class Field {
  /** Palette ramp, 256 entries of rgb in 0..1. `lut[0..2]` is the ground colour. */
  readonly lut = new Float32Array(256 * 3);
  private readonly A: Float32Array;
  private readonly B: Float32Array;
  // Eased state, so palette / gain / focus changes cross-fade instead of snapping.
  private readonly colors: RGB[];
  private spectrum: number;
  private readonly focusNow: number[];
  private readonly par = [0, 0];
  /** The band as eased (see Look.band): stage width share, band height share, noise unit share. */
  private readonly bandNow = [1, 1, 1];
  private banded = false;
  /** Per frame: the horizon's half width and its band's height and top, in canvas heights; the noise's scale and the band's strength. */
  private hA = 0.5;
  private hH = 1;
  private hTop = 0;
  private hN = 1;
  private hK = 1;
  private gainNow: number;
  private fullNow: number;
  private clock: number;
  private last = 0;
  private first = true;
  // Per-frame constants read by shade().
  private t = 0;
  private aspect = 1;
  private fx = 0;
  private fy = 0;
  /** The vanishing point: the focus, nudged toward the pointer. */
  private vx = 0;
  private vy = 0;
  private reach = Infinity;
  private full = false;
  private mode: DitherVariant = 'bloom';
  private sd = 0;
  private wc = 1;
  private ws = 0;
  private l1x = 0;
  private l1y = 0;
  private l2x = 0;
  private l2y = 0;
  private breath = 1;
  private fullK = 1;
  private hollowK = 0;
  private tubeG = TUBE_G;
  private waveK = WAVE_K;
  private waveW = WAVE_W;
  // Per-cell cache: tubes and tiles are evaluated once per tube or tile, not once per pixel.
  private ci = 1e9;
  private cj = 1e9;
  private c0 = 0;
  private c1 = 0;
  private c2 = 0;
  private c3 = 0;
  private c4 = 0;
  private c5 = 0;
  private c6 = 0;
  // Per-row cache for tiles.
  private ry = -1;
  private rh = 0;
  private riz = 0;
  private riv = 0;
  private rlv = 0;
  /** The hue the variant chose for this point (spectrum palette). */
  private hue = 0;
  // Per-row cache for the hollow.
  private hy = -1;
  private hq = 0;
  // Beats: one-shot disturbances travelling through the cells (see FieldBeat). Each frame they are
  // turned into a few fronts (rings or soft disks); `fn` is how many are live, so a quiet field pays
  // one test per cell. Per point, `wave` leaves the light to add, the factor to multiply by and how
  // far the pattern is pushed.
  private readonly beats: { kind: FieldBeat; x: number; y: number; t0: number; s: number }[] = [];
  private fn = 0;
  private readonly pf = new Float32Array(MAX_FRONTS * FS);
  private lift = 0;
  private wadd = 0;
  private wmul = 1;
  private wdx = 0;
  private wdy = 0;
  /** Under load the governor sheds the costly parts first: no bending, no echo, no pointer light. */
  lite = false;
  // Eased speed: working drifts faster, waiting and rest ease to a standstill instead of snapping.
  private speedNow: number;
  private restK = 1;
  /** True once nothing moves: no drift, no beat, no light easing (the engine stops drawing). */
  still = false;
  // The pointer's light: a critically damped follower, and how present it is (fades in and out).
  private plx = 0;
  private ply = 0;
  private pvx = 0;
  private pvy = 0;
  private plI = 0;
  private plOn = false;
  /** Per-frame: the light's centre in field units and its strength (0 when off). */
  private lx = 0;
  private ly = 0;
  private lI = 0;

  /** How strongly beats show (Look.react). */
  private react = 1;

  /** Starts a beat at (nx, ny), each 0..1 across the field. */
  beat(kind: FieldBeat, nx: number, ny: number, strength: number, now: number) {
    if (this.beats.length >= MAX_BEATS) this.beats.shift();
    this.beats.push({ kind, x: nx, y: ny, t0: now, s: strength < 0 ? 0 : strength > 1.6 ? 1.6 : strength });
    this.still = false;
  }

  /** True while a beat is travelling (the engine draws faster meanwhile). */
  get pulsing() {
    return this.beats.length > 0;
  }

  /** Rest: the drift eases to a standstill (and back when woken). */
  setRest(rest: boolean) {
    this.restK = rest ? 0 : 1;
    if (!rest) this.still = false;
  }

  // The spot (Look.spot), eased: centre in stage units (0..1 both ways) and reach.
  private readonly spotNow = [0.5, 0.5, 1];
  private spotOn = false;
  private spX = 0.5;
  private spY = 0.5;
  private spR = 1;
  private spIn = 0;
  private spEven = 0;
  /** The least of a picture's light the spot leaves anywhere (SPOT_PICTURE_FLOOR; 0 for a pattern). */
  private spFloor = 0;
  /** Look.rise, or 0. */
  private rise = 0;
  /** Look.hue2, or 0 (a picture never). */
  private hue2 = 0;
  /** Look.clear, or 0 (a picture never); eased like the gain, so the switch to waiting and back is no step. */
  private clearK = 0;
  /** Look.upper, or 0 (a picture never); eased like the gain. */
  private upper = 0;
  /** The faint field's patches in the band beside the column (FLANK_PATCH): 1 while a faint field is asked for, eased. */
  private patchK = 0;
  /**
   * The waiting tone's steps (the renderer's WAIT_STEPS): 1 while the look is the amber band that is clearer
   * where nothing is read, eased with the palette, so the cells beside the column change texture as the
   * colour changes and never in one frame.
   */
  waitK = 0;
  /**
   * The renderer draws glyphs (ASCII, Halftone): set by the engine each frame. A glyph is drawn whole at a
   * floor of brightness however faint its light, so for glyphs the faint field stays beside the column
   * and never behind it (UPPER_IN), and behind the column a glyph's ink is its own light (`glyphLift`).
   */
  glyphs = false;
  /** Where the second hue lies at the cell just shaded (streaks: its broad light's drift), or -1 to sample it. */
  private pool = -1;
  // The reading column (Look.column): half width, feather and depth, and whether it takes all the light.
  private colH = 0;
  private colF = 1;
  private colD = 0;
  private colAll = false;
  // The column's foot: where it begins (0..1 down the canvas), its height, and the depth at the bottom.
  private colFootY = 2;
  private colFootH = 1;
  private colFootD = 0;
  /** The column's depth on the row just shaded (it eases to the foot's). */
  private colRowY = -1;
  private colRowD = 0;
  /** How far down the foot the row just shaded is (0 above it, 1 at the bottom). */
  private colRowFoot = 0;
  /** How much wider the column is on this row (BAND_WANDER; a pattern only). */
  private colWob = 0;
  /** The chat's band at the cell being shaded (0 without one): the third tone lies at its peak. */
  private bandK = 0;
  /** Look.imageTop, or 0. */
  private imgTop = 0;
  /** Look.imageLift (1: none) and Look.imageTone (the tone's levels), read by the dither's renderer. */
  imgLift = 1;
  imgTone = GROUND_IMAGE_LEVELS;
  /** Look.imageSides: whether the sides are evened out, their gains (left, right), and how much colour goes. */
  private sides = 0;
  private sideL = 1;
  private sideR = 1;
  private sidesOf: ImagePixels | null = null;
  private hollowS = 1;
  /** The bloom as eased (Look.bloom): centre from the top, vertical radius, strength, centre right of the middle, horizontal radius. */
  private readonly bloomNow = [0.5, 0.2, 0, 0, 0.4];
  /** The bloom's tilt (cos, sin) and the reach of its tilted ellipse above and below its centre. */
  private blC = 1;
  private blS = 0;
  private blReach = 0.2;
  /** Streak direction (cos, sin). */
  private sc = STREAKS_COS;
  private ss = STREAKS_SIN;
  // The image that replaces the pattern, and its pixels for the current aspect.
  private imageSrc: (CanvasImageSource & { width: number; height: number }) | null = null;
  private px: ImagePixels | null = null;
  /** When `px` was sampled (the field's clock). */
  private pxAt = 0;
  /** The sample drawn is of another shape than the stage's: a new one is due (see `step`). */
  stalePicture = false;
  /** Ms until a stale picture may be sampled again (0: at the next step; Infinity: none is stale). */
  resampleIn(now: number): number {
    if (!this.stalePicture) return Infinity;
    return now < this.pxAt ? 0 : Math.max(0, this.pxAt + IMAGE_RESAMPLE_MS - now);
  }
  private imgColour = false;
  /** Strength of the moving pattern over an image (Look.overlay). */
  private overlay = 0;
  /** The image colour at the point just shaded (image colours only). */
  private ir = 0;
  private ig = 0;
  private ib = 0;
  private ilum = 0;

  /** The image to draw instead of the pattern (null: the pattern). Rasterized on the next step. */
  setImage(src: (CanvasImageSource & { width: number; height: number }) | null) {
    this.imageSrc = src;
    this.px = null;
    this.only = '';
  }

  /**
   * Set by `step`: the rows (canvas heights from the top) outside of which this frame is the last
   * one again, because nothing but the bloom moved; null when the whole frame must be drawn. A still
   * picture in fine cells is some 130,000 cells, and the bloom under a short conversation eases over
   * a dozen frames with every few lines written: only its own rows are drawn again then.
   */
  bloomSpan: [number, number] | null = null;
  /** What the last frame was drawn with, apart from what eases (a change there is a whole frame). */
  private only = '';
  private calm = false;

  get hasImage() {
    return this.imageSrc != null;
  }

  /** Even light in place of the pattern (the soft image's light mask: the image itself is drawn as it is). */
  flat = false;

  /** The field's clock (s, scaled by speed) and the pointer's eased lean, for renderers that move on their own. */
  get clockNow() {
    return this.clock;
  }

  get parallax(): readonly number[] {
    return this.par;
  }

  constructor(look: Look) {
    [this.A, this.B] = getTables();
    this.colors = paletteOf(look).map((c) => [...c]) as RGB[];
    this.spectrum = look.palette === 'spectrum' ? 1 : 0;
    this.focusNow = look.full ? [0.5, 0.5] : [...look.focus];
    this.gainNow = look.gain;
    this.fullNow = look.full ? 1 : 0;
    this.clock = look.seed * 10;
    this.speedNow = look.speed;
    if (look.spot) [this.spotNow[0], this.spotNow[1], this.spotNow[2]] = look.spot;
    if (look.band) [this.bandNow[0], this.bandNow[1], this.bandNow[2]] = look.band;
  }

  step(s: Look, now: number, aspect: number) {
    const fresh = this.first;
    const dt = this.first ? 0 : Math.min(0.25, (now - this.last) / 1000);
    this.last = now;
    // Speed eases (about half a second): a turn starting quickens the drift, waiting and rest still it.
    const sp = s.speed * this.restK;
    const was = this.speedNow;
    this.speedNow += (sp - this.speedNow) * (this.first ? 1 : Math.min(1, dt * 2.2));
    if (Math.abs(sp - this.speedNow) < 0.004 * Math.max(0.05, s.speed)) this.speedNow = sp;
    this.clock += dt * (was + this.speedNow) * 0.5;
    const k = this.first ? 1 : Math.min(1, dt * 3);
    const kp = this.first ? 1 : Math.min(1, dt * 2.2);
    this.first = false;
    // How much the eased look still moves this frame (the engine stops drawing once nothing does).
    let moved = Math.abs(this.speedNow) + Math.abs(sp - this.speedNow);
    const target = paletteOf(s);
    const colors = this.colors;
    for (let i = 0; i < 4; i++)
      for (let j = 0; j < 3; j++) {
        const d = target[i][j] - colors[i][j];
        colors[i][j] += d * k;
        moved += Math.abs(d) * 0.004;
      }
    this.spectrum += ((s.palette === 'spectrum' ? 1 : 0) - this.spectrum) * k;
    const focus = s.full ? [0.5, 0.5] : s.focus;
    moved += Math.abs(focus[0] - this.focusNow[0]) + Math.abs(focus[1] - this.focusNow[1]) + Math.abs(s.gain - this.gainNow);
    this.focusNow[0] += (focus[0] - this.focusNow[0]) * k;
    this.focusNow[1] += (focus[1] - this.focusNow[1]) * k;
    this.gainNow += (s.gain - this.gainNow) * k;
    this.fullNow += ((s.full ? 1 : 0) - this.fullNow) * k;
    const p = s.pointer;
    const parX = p ? p[0] * 0.07 : 0;
    const parY = p ? p[1] * 0.05 : 0;
    moved += Math.abs(parX - this.par[0]) + Math.abs(parY - this.par[1]);
    this.par[0] += (parX - this.par[0]) * kp;
    this.par[1] += (parY - this.par[1]) * kp;
    // The pointer's light (full stages only): follows on a critically damped spring, so it trails
    // the pointer by a fraction of a second and comes to rest without overshoot.
    const lightOn = !!p && s.full && !this.lite && (s.react ?? 1) > 0;
    if (lightOn && p) {
      const tx = (p[0] + 0.5) * aspect;
      const ty = p[1] + 0.5;
      if (!this.plOn) {
        this.plx = tx;
        this.ply = ty;
        this.pvx = this.pvy = 0;
      }
      const n = Math.max(1, Math.ceil(dt / 0.016));
      for (let i = 0; i < n; i++) {
        const h = dt / n;
        this.pvx += (LIGHT_W * LIGHT_W * (tx - this.plx) - 2 * LIGHT_W * this.pvx) * h;
        this.pvy += (LIGHT_W * LIGHT_W * (ty - this.ply) - 2 * LIGHT_W * this.pvy) * h;
        this.plx += this.pvx * h;
        this.ply += this.pvy * h;
      }
      moved += Math.abs(this.pvx) + Math.abs(this.pvy);
    }
    this.plOn = lightOn;
    const li = lightOn ? 1 : 0;
    moved += Math.abs(li - this.plI);
    this.plI += (li - this.plI) * Math.min(1, dt * 1.6);
    if (Math.abs(li - this.plI) < 0.01) this.plI = li;
    this.lx = this.plx;
    this.ly = this.ply;
    this.lI = this.plI * LIGHT_K;
    this.react = s.react ?? 1;
    // The spot eases like the focus, so dragging it in Settings glides.
    const spot = s.spot ?? null;
    const sn = this.spotNow;
    const ks = this.first ? 1 : Math.min(1, dt * 6);
    sn[0] += ((spot ? spot[0] : 0.5) - sn[0]) * ks;
    sn[1] += ((spot ? spot[1] : 0.5) - sn[1]) * ks;
    sn[2] += ((spot ? spot[2] : 1) - sn[2]) * ks;
    moved += Math.abs((spot ? spot[0] : 0.5) - sn[0]) + Math.abs((spot ? spot[1] : 0.5) - sn[1]) + Math.abs((spot ? spot[2] : 1) - sn[2]);
    if (Math.abs(sn[2] - (spot ? spot[2] : 1)) < 0.002) sn[2] = spot ? spot[2] : 1;
    // The band glides to the stage's width and the dock's height (a time constant of about 70 ms:
    // with the sidebar's own ease-out it lands within its 260 ms); its first value is taken as it is.
    const band = s.band ?? null;
    const bn = this.bandNow;
    const kb = !this.banded && band ? 1 : Math.min(1, dt * 14);
    this.banded = !!band;
    for (let i = 0; i < 3; i++) {
      const to = band ? band[i] : 1;
      const d = to - bn[i];
      if (Math.abs(d) < 0.0005) bn[i] = to;
      else {
        bn[i] += d * kb;
        moved += Math.abs(d) * 4;
      }
    }
    // Reach → falloff radius (in stage units, so the light spreads as an ellipse matching the
    // stage); near full reach the falloff blends into even light.
    const reach = sn[2];
    this.spotOn = reach < 0.999;
    this.spX = sn[0];
    this.spY = sn[1];
    this.spR = 0.1 + 1.8 * reach ** 1.3;
    this.spIn = 0;
    this.spEven = sstep(0.86, 1, reach);
    this.spFloor = this.imageSrc ? SPOT_PICTURE_FLOOR : 0;
    this.rise = s.rise && s.rise > 0 && !s.column ? Math.min(1, s.rise) : 0;
    this.hue2 = s.hue2 && s.hue2 > 0 && !this.imageSrc ? Math.min(1, s.hue2) : 0;
    // The clearer band, the faint field and the waiting steps ease with the palette (k): taken at once, the
    // switch to waiting put the upper stage out and changed the flanks' texture in one frame (and back).
    const clearTo = s.clear && s.clear > 0 && !this.imageSrc ? Math.min(1, s.clear) : 0;
    const upperTo = s.upper && s.upper > 0 && !this.imageSrc && s.full && s.column ? Math.min(1, s.upper) : 0;
    const waitTo = s.palette === 'amber' && clearTo > 0 ? 1 : 0;
    moved += Math.abs(clearTo - this.clearK) + Math.abs(upperTo - this.upper) + Math.abs((upperTo > 0 ? 1 : 0) - this.patchK) + Math.abs(waitTo - this.waitK);
    this.clearK = eased(this.clearK, clearTo, k);
    this.upper = eased(this.upper, upperTo, k);
    this.patchK = eased(this.patchK, upperTo > 0 ? 1 : 0, k);
    this.waitK = eased(this.waitK, waitTo, k);
    const col = s.full ? (s.column ?? null) : null;
    this.colH = col ? col[0] : 0;
    this.colF = col ? Math.max(0.001, col[1]) : 1;
    this.colD = col ? Math.min(1, Math.max(0, col[2])) : 0;
    const foot = col && col[3] != null && col[3] > 0 && col[4] != null && col[4] < this.colD;
    this.colFootH = foot ? Math.min(1, col![3]!) : 1;
    this.colFootY = foot ? 1 - this.colFootH : 2;
    this.colFootD = foot ? Math.max(0, col![4]!) : this.colD;
    this.colRowY = -1;
    this.colAll = this.colD >= 1 && !foot;
    // The bloom comes and goes in about a quarter of a second; where it stands is taken at once while it is out.
    const bloom = col && s.bloom && s.bloom[2] > 0 ? s.bloom : null;
    const bl = this.bloomNow;
    const kq = dt === 0 ? 1 : Math.min(1, dt * 5);
    const to = bloom ? bloom[2] : 0;
    // Where the bloom stood in the last frame, and how much of this frame's movement is its own.
    const b0 = bl[0];
    const b1 = bl[1];
    const b2 = bl[2];
    const b3 = bl[3];
    const b4 = bl[4];
    const r0 = this.blReach;
    const before = moved;
    if (bloom) {
      const at = bl[2] < 0.004 ? 1 : kq;
      // Absent, the shift is none and the horizontal radius the column's own reach (the first bloom's shape).
      const bx = bloom[3] ?? 0;
      const brx = bloom[4] ?? (this.colH + this.colF) * 1.3;
      bl[0] += (1 - bloom[0] - bl[0]) * at;
      bl[1] += (Math.max(0.01, bloom[1]) - bl[1]) * at;
      bl[3] += (bx - bl[3]) * at;
      bl[4] += (Math.max(0.01, brx) - bl[4]) * at;
      moved += (Math.abs(1 - bloom[0] - bl[0]) + Math.abs(bloom[1] - bl[1]) + Math.abs(bx - bl[3]) + Math.abs(brx - bl[4])) * 4;
      const tilt = ((bloom[5] ?? 0) * Math.PI) / 180;
      this.blC = Math.cos(tilt);
      this.blS = Math.sin(tilt);
    }
    // Its crest rises BLOOM_HILL over the plain ellipse (`bloomHill`).
    this.blReach = Math.sqrt(bl[1] * bl[1] * this.blC * this.blC + bl[4] * bl[4] * this.blS * this.blS) * (1 + BLOOM_HILL);
    if (Math.abs(to - bl[2]) < 0.004) bl[2] = to;
    else {
      bl[2] += (to - bl[2]) * kq;
      moved += Math.abs(to - bl[2]) * 4;
    }
    const bloomMoved = moved - before;
    const bloomChanged = b0 !== bl[0] || b1 !== bl[1] || b2 !== bl[2] || b3 !== bl[3] || b4 !== bl[4];
    const ang = s.angle == null ? null : (s.angle * Math.PI) / 180;
    this.sc = ang == null ? STREAKS_COS : Math.cos(ang);
    this.ss = ang == null ? STREAKS_SIN : Math.sin(ang);
    this.imgColour = !!s.imageColour;
    this.imgTop = s.imageTop && s.imageTop > 0.5 && s.imageTop < 1 ? s.imageTop : 0;
    this.imgLift = s.imageLift && s.imageLift > 1 ? s.imageLift : 1;
    this.imgTone = s.imageTone && s.imageTone > GROUND_IMAGE_LEVELS ? Math.min(255, Math.round(s.imageTone)) : GROUND_IMAGE_LEVELS;
    this.overlay = s.overlay && s.overlay > 0 ? Math.min(1, s.overlay) : 0;
    this.ogFrame = (this.ogFrame + 1) >>> 0 || 1;
    // A picture is sampled again for a new shape at most every IMAGE_RESAMPLE_MS: a window dragged wider
    // changes the aspect every frame, and each sample is a few tens of ms in this thread. Meanwhile the old
    // sample is drawn stretched to the stage (`image` reads it in 0..1), and the loop keeps drawing until
    // the shape it settled on is sampled (`stalePicture`).
    const due = this.imageSrc && (!this.px || Math.abs(this.px.aspect - aspect) > 0.01);
    if (due && (!this.px || now - this.pxAt >= IMAGE_RESAMPLE_MS || now < this.pxAt)) {
      this.px = rasterize(this.imageSrc!, aspect);
      this.pxAt = now;
    }
    this.stalePicture = !!this.imageSrc && !!this.px && Math.abs(this.px.aspect - aspect) > 0.01;
    this.sides = this.imageSrc && s.imageSides && s.imageSides > 0 ? Math.min(1, s.imageSides) : 0;
    if (this.sides && this.px && this.sidesOf !== this.px) {
      this.sidesOf = this.px;
      [this.sideL, this.sideR] = sideGains(this.px);
      this.px.soft ??= blurred(this.px.lum, this.px.w, this.px.h, Math.max(2, Math.round(this.px.h / 14)));
    }
    if (!this.sides) this.sideL = this.sideR = 1;

    const lut = this.lut;
    for (let i = 0; i < 256; i++) {
      const t = i / 255;
      const a = sstep(0, 0.4, t);
      const b = sstep(0.28, 0.74, t);
      const c = sstep(0.7, 1, t);
      for (let j = 0; j < 3; j++) {
        let v = colors[0][j] + (colors[1][j] - colors[0][j]) * a;
        v += (colors[2][j] - v) * b;
        v += (colors[3][j] - v) * c;
        lut[i * 3 + j] = v / 255;
      }
      // A picture in a chat is a little quieter in colour than on home (its ground, lut[0], stays the sheet's).
      if (this.sides && i > 0) {
        const o = i * 3;
        const l = lut[o] * 0.2126 + lut[o + 1] * 0.7152 + lut[o + 2] * 0.0722;
        for (let j = 0; j < 3; j++) lut[o + j] += (l - lut[o + j]) * this.sides;
      }
    }

    const t = this.clock;
    this.t = t;
    this.aspect = aspect;
    this.hH = bn[1];
    this.hTop = 1 - bn[1];
    this.hA = bn[0] * aspect * 0.5;
    this.hN = 1 / bn[2];
    // A tall pane is no tall fire: past its reference height the band's light falls off.
    const tall = bn[1] / bn[2];
    this.hK = tall <= 1 ? 1 : 1 / Math.sqrt(tall);
    this.full = s.full;
    this.fx = this.focusNow[0] * aspect;
    this.fy = this.focusNow[1];
    this.vx = (this.focusNow[0] + this.par[0]) * aspect;
    this.vy = this.focusNow[1] + this.par[1];
    this.mode = s.variant;
    this.sd = s.seed * 0.137;
    this.reach = s.full ? Infinity : s.variant === 'tubes' ? TUBE_SPAN : s.variant === 'tiles' ? TILE_SPAN : Infinity;
    this.tubeG = s.full ? TUBE_G_FULL : TUBE_G;
    this.fullK = this.gainNow * (FULL_GAIN[s.variant] ?? 1);
    this.hollowK = HOLLOW * this.fullNow;
    // The hollow is sized for a wide stage; on an upright one (a tablet held upright) it took the whole
    // field with it. It keeps its share of the stage's width there.
    this.hollowS = aspect < HOLLOW_ASPECT ? Math.max(0.4, aspect / HOLLOW_ASPECT) : 1;
    this.waveK = s.full ? WAVE_K_FULL : WAVE_K;
    this.waveW = s.full ? WAVE_W_FULL : WAVE_W;
    // The wave's direction turns slowly: a full turn in about two minutes.
    // With an angle it holds that direction, swaying a little.
    const dir = ang == null ? t * 0.05 + this.sd * 7 : ang + 0.22 * Math.sin(t * 0.05);
    this.wc = Math.cos(dir);
    this.ws = Math.sin(dir);
    // A gentle breath, so a full stage of light is never quite still.
    this.breath = 0.92 + 0.08 * Math.sin(t * 0.42);
    // Two lights glide under the tiles on slow, unrelated loops; a full stage spreads them across its width.
    if (s.full) {
      this.l1x = aspect * (0.3 + 0.2 * Math.sin(t * 0.21 + this.sd * 9));
      this.l1y = 0.35 + 0.25 * Math.sin(t * 0.17 + 1.7);
      this.l2x = aspect * (0.7 + 0.2 * Math.sin(t * 0.15 + 3.1));
      this.l2y = 0.6 + 0.25 * Math.cos(t * 0.19);
    } else {
      this.l1x = this.fx - 0.3 + 0.24 * Math.sin(t * 0.45 + this.sd * 9);
      this.l1y = this.fy - 0.22 + 0.15 * Math.sin(t * 0.31 + 1.7);
      this.l2x = this.fx - 0.1 + 0.16 * Math.sin(t * 0.27 + 3.1);
      this.l2y = this.fy - 0.44 + 0.12 * Math.cos(t * 0.39);
    }
    this.ci = 1e9;
    this.cj = 1e9;
    this.ry = -1;
    this.hy = -1;

    this.planBeats(now, aspect);
    this.still = moved < 2e-4 && this.fn === 0 && !this.stalePicture;
    // Nothing but the bloom moved since a frame in which nothing else moved either: its rows alone
    // differ from that frame (where it stood then, and where it stands now).
    const calm = moved - bloomMoved < 2e-4 && this.fn === 0;
    const only = JSON.stringify([s.variant, s.full, s.column ?? 0, s.angle ?? 0, s.seed, s.imageColour ?? 0, s.imageTop ?? 0, s.imageSides ?? 0, s.imageLift ?? 0, s.imageTone ?? 0, s.rise ?? 0, s.hue2 ?? 0, s.clear ?? 0, s.upper ?? 0, s.overlay ?? 0, s.react ?? 1, aspect, this.restK, this.lite, this.flat, this.px ? 1 : 0]);
    this.bloomSpan = !fresh && calm && this.calm && only === this.only ? (bloomChanged ? [Math.min(b0 - r0, bl[0] - this.blReach), Math.max(b0 + r0, bl[0] + this.blReach)] : [1, 0]) : null;
    this.calm = calm;
    this.only = only;
  }

  /** Writes one front into the per-frame table (dropped when the table is full). */
  private front(cx: number, cy: number, r: number, lead: number, tail: number, amp: number, push: number, disk: boolean, mul: boolean, trough: number) {
    if (this.fn >= MAX_FRONTS) return;
    const o = this.fn++ * FS;
    const pf = this.pf;
    pf[o] = cx;
    pf[o + 1] = cy;
    pf[o + 2] = r;
    pf[o + 3] = lead;
    pf[o + 4] = tail;
    pf[o + 5] = amp;
    pf[o + 6] = this.lite ? 0 : push;
    pf[o + 7] = disk ? 1 : 0;
    pf[o + 8] = mul ? 1 : 0;
    pf[o + 9] = trough;
  }

  /**
   * The beats as this frame's fronts. Shapes are tuned in field heights, so a wave looks the same
   * on any stage; it always runs out past the farthest corner from where it started.
   */
  private planBeats(now: number, aspect: number) {
    this.fn = 0;
    let lift = 0;
    for (let i = this.beats.length - 1; i >= 0; i--) {
      const b = this.beats[i];
      const u = (now - b.t0) / BEAT_MS[b.kind];
      if (u >= 1 || u < -0.05) {
        this.beats.splice(i, 1);
        continue;
      }
      if (u < 0) continue;
      const cx = b.x * aspect;
      const cy = b.y;
      const fx = Math.max(cx, aspect - cx);
      const fy = Math.max(cy, 1 - cy);
      const far = Math.sqrt(fx * fx + fy * fy);
      const s = b.s;
      if (b.kind === 'send' || b.kind === 'pulse') {
        // The crest decelerates as it spreads (fast off the key, gliding out past the edges), thins
        // with distance like a ring on water, and widens behind as it goes.
        const e = 1 - (1 - u) ** 1.8;
        const r = 0.02 + e * far * 1.08;
        const env = (u < 0.04 ? u / 0.04 : 1) * (1 - sstep(0.35, 1, u));
        const amp = (s * env * (b.kind === 'send' ? 1 : 0.62)) / (1 + 0.3 * r);
        const lead = 0.014 + 0.026 * e;
        const tail = 0.06 + 0.2 * e;
        // Bends the pattern by up to ~7% of the field's height at the crest.
        this.front(cx, cy, r, lead, tail, amp, 0.07, false, false, 0.34);
        lift += amp;
        // A weaker echo rides behind the crest.
        if (u > 0.07 && !this.lite) this.front(cx, cy, r * 0.62, lead * 1.4, tail * 0.8, amp * 0.36, 0.012, false, false, 0.2);
        // The key flashes as the wave leaves it.
        if (b.kind === 'send' && u < 0.2) {
          const f = 1 - u / 0.2;
          this.front(cx, cy, 0.015 + 0.06 * (u / 0.2), 0.07, 0, s * 1.15 * f * f, 0, true, false, 0);
        }
      } else if (b.kind === 'done') {
        // The turn settles: one wide, nearly flat crest of light comes down through the band from
        // above its top and lands on the point (the composer's top edge), across the whole width,
        // so it is seen beside and above the composer rather than behind it. It is the top of a
        // very large ring centred far below the point, so it bows gently, its ends a little ahead.
        // It decelerates as it lands, and the light there swells once and fades.
        const R = Math.max(3, aspect * 1.6);
        const travel = cy + 0.2;
        const e = 1 - (1 - u) ** 2.4;
        const r = R + travel * (1 - e);
        const env = (u < 0.08 ? u / 0.08 : 1) * (1 - sstep(0.62, 1, u));
        const amp = s * 1.25 * env;
        // The soft side trails above, the crisp side leads below. No trough behind the crest (round 18): it ran
        // ahead of the landing as a band of ink between the crest and the composer, so the crest floated as a
        // stripe in mid-air over a dark gap (r31 S03b, 0.7 s after the end: 43 at the crest, 24 under it, 29 on
        // the pane's top); the light under it is the band's own, down to the pane.
        this.front(cx, cy + R, r, 0.26, 0.06, amp, -0.02, false, false, DONE_TROUGH);
        lift += amp * 0.5;
        if (u > 0.55) {
          const q = Math.sin((Math.PI * (u - 0.55)) / 0.45);
          this.front(cx, cy, 0.08 + 0.1 * q, 0.22, 0, s * 0.32 * q, 0, true, false, 0);
        }
      } else {
        // fail: the light dips, the dimming spreading from the point within a third of the beat,
        // then recovers slowly. Multiplied, so dark stays dark.
        const g = Math.min(1, u / 0.3);
        const r = 0.04 + (1 - (1 - g) ** 3) * far * 1.05;
        const env = u < 0.07 ? u / 0.07 : (1 - (u - 0.07) / 0.93) ** 1.7;
        this.front(cx, cy, r, 0.4, 0, -0.52 * Math.min(1, s) * env, 0, true, true, 0);
      }
    }
    this.lift = lift > 1 ? 1 : lift;
  }

  /**
   * The beats at (px, py): light to add (`wadd`), a factor (`wmul`) and how far to push the
   * pattern (`wdx`, `wdy`, in field units). Only called while a beat is live.
   */
  private wave(px: number, py: number) {
    const pf = this.pf;
    let add = 0;
    let mul = 1;
    let dx = 0;
    let dy = 0;
    for (let o = 0, end = this.fn * FS; o < end; o += FS) {
      const ox = px - pf[o];
      const oy = py - pf[o + 1];
      const d2 = ox * ox + oy * oy;
      const r = pf[o + 2];
      const lead = pf[o + 3];
      const outer = r + lead;
      if (d2 > outer * outer) continue;
      if (pf[o + 7] !== 0) {
        // A soft disk: full inside, its edge falling away over `lead`.
        let f = 1;
        if (d2 > r * r) {
          const q = 1 - (Math.sqrt(d2) - r) / lead;
          f = q * q;
        }
        if (pf[o + 8] !== 0) mul *= 1 + pf[o + 5] * f;
        else add += pf[o + 5] * f;
        continue;
      }
      const tail = pf[o + 4];
      const trough = pf[o + 9];
      const inner = r - tail * (trough > 0 ? 1.75 : 1);
      if (inner > 0 && d2 < inner * inner) continue;
      const d = Math.sqrt(d2);
      const sd = d - r;
      let crest = 0;
      let low = 0;
      if (sd >= 0) {
        const q = 1 - sd / lead;
        crest = q * q;
      } else {
        const q = -sd / tail;
        if (q < 1) crest = (1 - q) * (1 - q) * (1 - q);
        // Behind the crest the light thins for a moment: the trough that makes the crest read.
        if (trough > 0 && q > 0.55 && q < 1.75) low = trough * fcos(((q - 1.15) / 1.2) * Math.PI);
      }
      const amp = pf[o + 5];
      add += amp * (crest - low);
      const push = pf[o + 6] * amp * crest;
      if (push !== 0 && d > 1e-4) {
        dx += (ox / d) * push;
        dy += (oy / d) * push;
      }
    }
    this.wadd = add;
    this.wmul = mul;
    this.wdx = dx;
    this.wdy = dy;
  }

  /**
   * The part of row `py` that can be lit, as px from out[0] to out[1] (empty when out[0] > out[1]).
   * Outside it the light has fallen to nothing, so those cells are ground and are not evaluated.
   */
  /** A band in a taller canvas: row `py` lies above it (a margin for a beat's bend), so it is ground. */
  aboveBand(py: number): boolean {
    return this.banded && this.mode === 'streak' && (py - this.hTop) / this.hH < -0.2;
  }

  span(py: number, out: Float32Array) {
    if (this.aboveBand(py)) {
      out[0] = 1;
      out[1] = 0;
      return;
    }
    if (this.reach === Infinity) {
      out[0] = -1e9;
      out[1] = 1e9;
      // The spot leaves everything past its radius dark (unless it blends into even light). A picture under a spot
      // keeps a floor of its light everywhere (SPOT_PICTURE_FLOOR), so no row is culled: home over a picture with a
      // moving effect and a short Reach shades the whole canvas every frame. That is bounded (the canvas is the
      // window's cells, as with even light) and is what the governor sheds first under load.
      if (this.spotOn && this.spEven <= 0 && this.floorNow <= 0) {
        const dy = py - this.spY;
        const r2 = this.spR * this.spR - dy * dy;
        if (r2 <= 0) {
          out[0] = 1;
          out[1] = 0;
          return;
        }
        const r = Math.sqrt(r2);
        out[0] = (this.spX - r) * this.aspect;
        out[1] = (this.spX + r) * this.aspect;
      }
      return;
    }
    const dy = py - this.fy;
    const r2 = this.reach * this.reach - dy * dy;
    if (r2 <= 0) {
      out[0] = 1;
      out[1] = 0;
      return;
    }
    const r = Math.sqrt(r2);
    out[0] = this.fx - r;
    out[1] = this.fx + r;
  }

  /** Writes the colour (rgb in 0..1) into out[0..2] and the light level (0 = unlit) into out[3]. */
  shade(px: number, py: number, out: Float32Array) {
    // One small method per variant (`pattern`): each stays monomorphic and cheap for the JIT.
    this.hue = 0;
    this.pool = -1;
    this.bandK = 0;
    if (this.fn !== 0) {
      // A passing crest bends the pattern: it is read from a little closer to the beat's origin,
      // so the streaks and tiles visibly ripple outward with the light.
      this.wave(px, py);
      px -= this.wdx;
      py -= this.wdy;
    }
    // Behind the reading column nothing is lit: ground, without evaluating the pattern
    // (a beat's crest and the pointer's light stay out of it too).
    if (this.colAll) {
      const ax = px - this.aspect * 0.5;
      if ((ax < 0 ? -ax : ax) <= this.colH) {
        out[0] = this.lut[0];
        out[1] = this.lut[1];
        out[2] = this.lut[2];
        out[3] = 0;
        return;
      }
    }
    let w = 1;
    if (this.spotOn) {
      w = this.spotAt(px, py);
      if (w <= 0) {
        // Past the spot: ground, without evaluating the pattern.
        out[0] = this.lut[0];
        out[1] = this.lut[1];
        out[2] = this.lut[2];
        out[3] = 0;
        return;
      }
    }
    // A chat's ground (a pattern beside a reading column) and its band are read mirrored about the stage's centre
    // (`mirrorX`; the band's canvas is centred on the stage): two gutters of one light, never a brighter side.
    const sx = (this.colD > 0 || this.banded) && !this.px && !this.flat ? mirrorX(px, this.aspect) : px;
    const v = this.overlay > 0 && (this.flat || this.px)
      ? this.overlaid(this.flat ? 0.62 : this.image(px, py), px, py)
      : this.flat
      ? 0.62
      : this.px
        ? this.image(px, py)
        : this.pattern(sx, py);
    this.finish(v, px, py, out, w);
  }

  /** The moving pattern's light at (px, py). */
  private pattern(px: number, py: number): number {
    const mode = this.mode;
    return mode === 'streaks' ? this.streaks(px, py) : mode === 'tubes' ? this.tubes(px, py) : mode === 'tiles' ? this.tiles(px, py) : this.broad(px, py);
  }

  /**
   * Tone levels at `px`: a ground's light behind its reading column is tone, many levels of it (at a
   * few levels what is left there was single lit cells under the text), easing over the feather to the
   * dither's own few beside it. `base` where there is no column.
   */
  levelsAt(px: number, base: number): number {
    if (this.colD <= 0) return base;
    const k = this.columnAt(px);
    return base + (GROUND_IMAGE_LEVELS - base) * (1 - k) * (1 - k);
  }

  /**
   * How much of (px, py) lies behind the composer's glass on a chat's ground: inside the reading column (the pane is as
   * wide as it) and low in its foot, from `GLASS_FOOT` of the foot's height on (the dock's top at rest). 0 elsewhere.
   */
  glassAt(px: number, py: number): number {
    if (py <= this.colFootY) return 0;
    const u = ((py - this.colFootY) / this.colFootH - GLASS_FOOT) / 0.18;
    const down = u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u);
    return down * (1 - this.columnAt(px));
  }

  /**
   * The bloom's shape at (px, py): 1 at its centre, 0 at its edge and outside (Look.bloom). A tilted
   * ellipse, wide and low, whose right end lies lower: light from the top left, where it falls.
   */
  bloomShape(px: number, py: number): number {
    const bl = this.bloomNow;
    if (!(bl[2] > 0)) return 0;
    const dy = py - bl[0];
    if (dy > this.blReach || dy < -this.blReach) return 0;
    const dx = px - this.aspect * 0.5 - bl[3];
    const ex = (dx * this.blC + dy * this.blS) / bl[4];
    let ey = (dy * this.blC - dx * this.blS) / bl[1];
    // Above its centre the top is a soft hill (bloomHill), never a straight edge.
    if (ey < 0 && ex > -1 && ex < 1) ey /= bloomHill(ex);
    const q = 1 - ex * ex - ey * ey;
    return q > 0 ? q : 0;
  }

  /**
   * Tone levels inside the bloom: the field's own few (`base`), so the light there is cells as beside
   * the column, crisp at the field's cell size; tone (`tone`, the column's) only at its very edge.
   */
  bloomLevels(px: number, py: number, tone: number, base: number): number {
    const q = this.bloomShape(px, py);
    if (q <= 0) return tone;
    const k = q >= 0.3 ? 1 : q / 0.3;
    return tone + (base - tone) * k;
  }

  /** The rows (0..1 from the top) the bloom can reach, or null without one. */
  bloomRows(): [number, number] | null {
    const bl = this.bloomNow;
    return bl[2] > 0 ? [bl[0] - this.blReach, bl[0] + this.blReach] : null;
  }

  /**
   * Tone levels of the session's band on row `py`: tone above its crest, where the composer's top edge
   * is (at a few levels the glow there was loose cells on and over the pane's rim), easing just under
   * the crest to the weave the ground has beside the column, so the stage has one scale of cells.
   */
  bandLevels(py: number, base: number): number {
    if (!this.banded || this.mode !== 'streak') return base;
    const u = ((py - this.hTop) / this.hH - HORIZON_APEX - 0.04) / 0.2;
    const k = u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u);
    return GROUND_IMAGE_LEVELS + (GROUND_LEVELS - GROUND_IMAGE_LEVELS) * k;
  }

  /**
   * How far row `py` is into the column's foot (0 above it, 1 at the stage's lower edge): there the dock
   * stands and nothing is read, so a pattern's light is the field's own cells, not the column's tone
   * (a smooth smear over the composer beside crisp cells).
   */
  footAt(py: number): number {
    if (this.colD <= 0 || py <= this.colFootY) return 0;
    const u = (py - this.colFootY) / this.colFootH;
    return u >= 1 ? 1 : u * u * (3 - 2 * u);
  }

  /**
   * The share of a pattern's full levels a cell of row `py` takes over the column's tone (the renderer's
   * `tones[x] + (levels - tones[x]) * k`): crisp cells only deep in the foot, as the band's clear light
   * (`deep` in `finish`). Eased in from the dock's top, the last lines above the composer were drawn at a
   * finer level, a step brighter at worst (tests/ground-contrast.test.ts reads this too).
   */
  footCrisp(py: number): number {
    const k = this.footAt(py);
    return k * k * k;
  }

  /** How far (px) stands inside the reading column: 1 behind the text, 0 past its feather and without a column. */
  inColumn(px: number): number {
    return this.colD > 0 ? 1 - this.columnAt(px) : 0;
  }

  /**
   * How much of a chat's picture at (px, py) has its bright parts calmed (`pictureCalm`): behind the text, from
   * where the column holds `CALM_FROM` of itself to whole at `CALM_WHOLE` (the margins, and the column's feather out
   * there, keep the picture as it is), not in the foot under the dock nor in the void under a short conversation,
   * and only on a chat's ground (home has no column). 0 elsewhere.
   */
  calmAt(px: number, py: number): number {
    if (!(this.sides > 0) || this.colD <= 0 || !this.px) return 0;
    let w = sstep(CALM_FROM, CALM_WHOLE, 1 - this.columnAt(px));
    if (w <= 0) return 0;
    w *= 1 - this.footAt(py);
    if (w > 0 && this.bloomNow[2] > 0) {
      const q = this.bloomShape(px, py);
      if (q > 0) w *= 1 - Math.min(1, q * 1.6);
    }
    return w;
  }

  /** How far (px) stands outside the reading column: 0 inside it, 1 past its feather, eased between. */
  private columnAt(px: number, wider = 0): number {
    const d = px - this.aspect * 0.5;
    const u = ((d < 0 ? -d : d) - this.colH - wider) / this.colF;
    return u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u);
  }

  /** How much of the light the spot lets through at (px, py): 1 at its centre, 0 past its reach. */
  private spotAt(px: number, py: number): number {
    const dx = px / this.aspect - this.spX;
    const dy = py - this.spY;
    const d = Math.sqrt(dx * dx + dy * dy);
    // A glow: brightest at the centre and thinning out all the way to the edge (no flat top, no rim).
    const u = d <= this.spIn ? 0 : d >= this.spR ? 1 : (d - this.spIn) / (this.spR - this.spIn);
    const q = 1 - u * u;
    let f = q * q;
    if (this.rise > 0) {
      // The same falloff RISE_REACH times as far: what it adds is given a low share (Look.rise).
      const r = this.spR * RISE_REACH;
      const ut = d >= r ? 1 : d / r;
      const qt = 1 - ut * ut;
      const ft = qt * qt;
      if (ft > f) f += (ft - f) * this.rise;
    }
    const floor = this.floorNow;
    const even = this.spEven > floor ? this.spEven : floor;
    return f + (1 - f) * even;
  }

  /**
   * The spot's floor now: none under even light (`flat`: Soft's mask, and the Dither style's picture, which
   * takes Soft's mask, round 13). Kept a picture's ASCII and halftone off black at home's edges; over a picture
   * in the Dither style it lifted the whole stage into a fog half again as bright as the picture.
   */
  private get floorNow() {
    return this.flat ? 0 : this.spFloor;
  }

  /**
   * The moving pattern as light over an image's brightness `v`: the image steps back a little and
   * the pattern lifts it where it passes, brightest over the image's own light.
   */
  private overlaid(v: number, px: number, py: number): number {
    // The pattern is read from a grid at half the cell rows, each node worked out once per frame
    // and interpolated between (as the soft variants draw themselves), so the light over an image
    // costs about what the pattern alone does.
    const rows = this.cellRows > 0 ? Math.max(8, Math.ceil(this.cellRows / 2)) : 96;
    const cols = Math.ceil(this.aspect * rows) + 3;
    const n = (rows + 3) * cols;
    if (this.ogRows !== rows || this.ogCols !== cols) {
      this.ogRows = rows;
      this.ogCols = cols;
      if (this.og.length < n) {
        this.og = new Float32Array(n);
        this.ogStamp = new Uint32Array(n);
      } else this.ogStamp.fill(0);
    }
    let gx = px * rows;
    let gy = py * rows;
    gx = gx < 0 ? 0 : gx > cols - 2 ? cols - 2 : gx;
    gy = gy < 0 ? 0 : gy > rows + 1 ? rows + 1 : gy;
    const i = gx | 0;
    const j = gy | 0;
    const tx = gx - i;
    const ty = gy - j;
    const a = this.ogAt(i, j, rows, cols);
    const b = this.ogAt(i + 1, j, rows, cols);
    const c = this.ogAt(i, j + 1, rows, cols);
    const d = this.ogAt(i + 1, j + 1, rows, cols);
    const top = a + (b - a) * tx;
    const p = top + (c + (d - c) * tx - top) * ty;
    const k = this.overlay;
    return v * (1 - 0.35 * k) + k * (p > 0 ? p : 0) * (0.3 + 0.7 * v);
  }

  /** The pattern at grid node (i, j) this frame (see `overlaid`). */
  private ogAt(i: number, j: number, rows: number, cols: number): number {
    const idx = j * cols + i;
    if (this.ogStamp[idx] === this.ogFrame) return this.og[idx];
    const x = i / rows;
    const y = j / rows;
    const mode = this.mode;
    const p = mode === 'streaks' ? this.streaks(x, y) : mode === 'tubes' ? this.tubes(x, y) : mode === 'tiles' ? this.tiles(x, y) : this.broad(x, y);
    this.og[idx] = p;
    this.ogStamp[idx] = this.ogFrame;
    return p;
  }

  /** An image with a moving effect over it. */
  get overlaying() {
    return this.overlay > 0 && this.imageSrc != null;
  }

  /** Rows of cells the renderer draws this frame (sets the overlay grid's spacing; 0 unknown). */
  cellRows = 0;
  private og = new Float32Array(0);
  private ogStamp = new Uint32Array(0);
  private ogFrame = 1;
  private ogRows = 0;
  private ogCols = 0;

  /**
   * The picture's own colour at (px, py) as the plain picture style (Soft) draws it, before its light (out: r, g,
   * b, 0..1): in its own colours (a quarter quieter, as sampled), or tinted as Soft tints it, the light stop's hue
   * over the picture's luminosity (the 'color' composite, `softImageRenderer`). Behind a chat's reading column the
   * picture's light is its own blurred wide and its sides are evened out, as `image` reads it. The Dither style
   * draws a picture as this colour at Soft's strength under the field's light and dithers that (round 13, `ditherRenderer`):
   * through the palette's ramp a tinted picture turned an olive mosaic a quarter brighter than the picture, and
   * the chat's calm drained a sunset to brown dots.
   */
  pictureAt(px: number, py: number, out: Float32Array) {
    const P = this.px;
    if (!P) {
      out[0] = this.lut[0];
      out[1] = this.lut[1];
      out[2] = this.lut[2];
      return;
    }
    const z = this.imgTop;
    let u = 0.5 + (px / this.aspect - 0.5) * (z || 0.95) - this.par[0] * 0.6;
    let v = (z ? 0.01 + py * z : 0.5 + (py - 0.5) * 0.95) - this.par[1] * 0.6;
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    v = v < 0 ? 0 : v > 1 ? 1 : v;
    const fx = u * (P.w - 1);
    const fy = v * (P.h - 1);
    const x0 = fx | 0;
    const y0 = fy | 0;
    const x1 = x0 + 1 < P.w ? x0 + 1 : x0;
    const y1 = y0 + 1 < P.h ? y0 + 1 : y0;
    const tx = fx - x0;
    const ty = fy - y0;
    const a = y0 * P.w + x0;
    const b = y0 * P.w + x1;
    const c = y1 * P.w + x0;
    const d = y1 * P.w + x1;
    const L = P.lum;
    const top = L[a] + (L[b] - L[a]) * tx;
    const sharp = top + (L[c] + (L[d] - L[c]) * tx - top) * ty;
    let lum = sharp;
    const S = this.sides && this.colD > 0 ? P.soft : undefined;
    if (S) {
      let k = 1 - this.columnAt(px);
      if (k > 0 && this.bloomNow[2] > 0) {
        const q = this.bloomShape(px, py);
        if (q > 0) k *= 1 - Math.min(1, q * 1.6);
      }
      if (k > 0) {
        const st = S[a] + (S[b] - S[a]) * tx;
        lum += (st + (S[c] + (S[d] - S[c]) * tx - st) * ty - lum) * k;
      }
    }
    if (this.sides) {
      const x = px / this.aspect;
      lum *= x < 0.5 ? 1 + (this.sideL - 1) * sstep(0.5, 0.82, 1 - x) : 1 + (this.sideR - 1) * sstep(0.5, 0.82, x);
    }
    const R = P.rgb;
    const mix = (j: number) => {
      const t0 = R[a * 3 + j] + (R[b * 3 + j] - R[a * 3 + j]) * tx;
      return t0 + (R[c * 3 + j] + (R[d * 3 + j] - R[c * 3 + j]) * tx - t0) * ty;
    };
    // The colour follows the light read here (blurred behind the column, evened at the sides).
    const k = sharp > 0.02 ? Math.min(3, lum / sharp) : 1;
    let r = mix(0);
    let g = mix(1);
    let bl = mix(2);
    // The picture's own colours as Soft draws them, not the quarter quieter ones sampled (IMAGE_CALM toward the
    // colour's own luminance, so the calm is undone exactly: its luminance is unchanged).
    const lc = r * 0.2126 + g * 0.7152 + bl * 0.0722;
    r = ((r - lc * IMAGE_CALM) / (1 - IMAGE_CALM)) * k;
    g = ((g - lc * IMAGE_CALM) / (1 - IMAGE_CALM)) * k;
    bl = ((bl - lc * IMAGE_CALM) / (1 - IMAGE_CALM)) * k;
    if (!this.imgColour) {
      // Soft's tint: the light stop's hue and saturation over the picture's luminosity (W3C SetLum, ClipColor).
      const lut = this.lut;
      const l = 0.3 * r + 0.59 * g + 0.11 * bl;
      const sr = lut[600];
      const sg = lut[601];
      const sb = lut[602];
      const dl = l - (0.3 * sr + 0.59 * sg + 0.11 * sb);
      r = sr + dl;
      g = sg + dl;
      bl = sb + dl;
      const n = Math.min(r, g, bl);
      const m = Math.max(r, g, bl);
      if (n < 0) {
        const f = l / (l - n);
        r = l + (r - l) * f;
        g = l + (g - l) * f;
        bl = l + (bl - l) * f;
      }
      if (m > 1) {
        const f = (1 - l) / (m - l);
        r = l + (r - l) * f;
        g = l + (g - l) * f;
        bl = l + (bl - l) * f;
      }
    }
    // Behind the text a bright part of the picture is calmed, its hue kept (`pictureCalm`, `calmAt`), for Soft and Dither alike.
    const calm = this.calmAt(px, py);
    if (calm > 0) {
      const l = r * 0.2126 + g * 0.7152 + bl * 0.0722;
      if (l > CALM_KNEE) {
        const f = 1 - calm * (1 - pictureCalm(l) / l);
        r *= f;
        g *= f;
        bl *= f;
      }
    }
    out[0] = r < 0 ? 0 : r > 1 ? 1 : r;
    out[1] = g < 0 ? 0 : g > 1 ? 1 : g;
    out[2] = bl < 0 ? 0 : bl > 1 ? 1 : bl;
  }

  /** An image's brightness, with a slow drift of the threshold so a moving field is never quite still. */
  private image(px: number, py: number): number {
    const P = this.px!;
    // Zoomed in a little, so the pointer can shift it without showing an edge.
    const z = this.imgTop;
    let u = 0.5 + (px / this.aspect - 0.5) * (z || 0.95) - this.par[0] * 0.6;
    let v = (z ? 0.01 + py * z : 0.5 + (py - 0.5) * 0.95) - this.par[1] * 0.6;
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    v = v < 0 ? 0 : v > 1 ? 1 : v;
    const fx = u * (P.w - 1);
    const fy = v * (P.h - 1);
    const x0 = fx | 0;
    const y0 = fy | 0;
    const x1 = x0 + 1 < P.w ? x0 + 1 : x0;
    const y1 = y0 + 1 < P.h ? y0 + 1 : y0;
    const tx = fx - x0;
    const ty = fy - y0;
    const a = y0 * P.w + x0;
    const b = y0 * P.w + x1;
    const c = y1 * P.w + x0;
    const d = y1 * P.w + x1;
    const L = P.lum;
    const top = L[a] + (L[b] - L[a]) * tx;
    let lum = top + (L[c] + (L[d] - L[c]) * tx - top) * ty;
    // Behind a chat's reading column the picture is its own light blurred wide: what is left of it
    // under text is a glow with no edge in it (a ridge's line ran under body text).
    const S = this.sides && this.colD > 0 ? P.soft : undefined;
    if (S) {
      let k = 1 - this.columnAt(px);
      // In the void under a short conversation (the bloom) no text is read: there the picture keeps
      // its own drawing, its trees and its ridges, where it shows through the column.
      if (k > 0 && this.bloomNow[2] > 0) {
        const q = this.bloomShape(px, py);
        if (q > 0) k *= 1 - Math.min(1, q * 1.6);
      }
      if (k > 0) {
        const st = S[a] + (S[b] - S[a]) * tx;
        lum += (st + (S[c] + (S[d] - S[c]) * tx - st) * ty - lum) * k;
      }
    }
    if (this.imgColour) {
      const R = P.rgb;
      const mix = (j: number) => {
        const t0 = R[a * 3 + j] + (R[b * 3 + j] - R[a * 3 + j]) * tx;
        return t0 + (R[c * 3 + j] + (R[d * 3 + j] - R[c * 3 + j]) * tx - t0) * ty;
      };
      this.ir = mix(0);
      this.ig = mix(1);
      this.ib = mix(2);
    }
    this.ilum = lum;
    const t = this.t;
    const n = sample(this.A, px * 0.32 + t * 0.012 + this.sd, py * 0.32 - t * 0.009);
    // Its sides evened out in a chat: each side's gain eases in from the middle.
    let g = 1;
    if (this.sides) {
      const x = px / this.aspect;
      g = x < 0.5 ? 1 + (this.sideL - 1) * sstep(0.5, 0.82, 1 - x) : 1 + (this.sideR - 1) * sstep(0.5, 0.82, x);
    }
    const out = lum * g * (0.84 + 0.32 * n);
    this.imgLevel = out;
    return out;
  }

  /** The picture's own level the last `image` read (before the field's light): `ditherRenderer`'s mask divides by it. */
  imgLevel = 0;

  private streaks(px: number, py: number): number {
    const A = this.A;
    const B = this.B;
    const t = this.t;
    const sd = this.sd;
    const full = this.full;
    let v: number;
    // Long soft bands of light along a diagonal, like a slow exposure of sunlit leaves: two
    // stretched noise layers of different widths, drifting along the streak, under a broad
    // light that is brightest toward the top right and leaves dark pockets.
    const a = px * this.sc - py * this.ss;
    const c = px * this.ss + py * this.sc;
    const drift = t * 0.011;
    const n1 = sample(A, a * 0.045 + drift + sd, c * 0.42);
    const n2 = sample(B, a * 0.085 + drift * 1.7, c * 1.25 + 0.37);
    const n3 = sample(A, a * 0.16 - drift * 0.6 + 0.5, c * 2.2 + sd);
    const bands = n1 * 0.6 + n2 * 0.42 + n3 * 0.16;
    const lit = sstep(0.22, 0.82, bands);
    const L = sample(B, px * 0.16 + sd * 0.5 + t * 0.0016, py * 0.16 - t * 0.0012);
    // Toward the top right on home; beside a chat's reading column the same on both sides (the wide flanks
    // leaned right, 17.6 against 14.5 of 255), so only its rise toward the top stays.
    const corner = (this.colD > 0 ? 0.5 : px / this.aspect) * 0.55 + (1 - py) * 0.45;
    v = lit * (0.5 + 0.6 * sstep(0.25, 0.75, L)) * (0.38 + 0.95 * corner) * this.breath;
    this.hue = a * 0.12 + n1 * 0.6 + t * 0.006;
    // The broad light's own drift is where the second hue lies (Look.hue2): where the light pools.
    this.pool = L;
    return v;
  }

  private tubes(px: number, py: number): number {
    const A = this.A;
    const B = this.B;
    const t = this.t;
    const sd = this.sd;
    const full = this.full;
    let v: number;
    if (!full) {
      // Tubes never get brighter than ~1.7: where the falloff keeps even that under the floor, it is ground.
      const dx = px - this.fx;
      const dy = py - this.fy;
      if ((1 - sstep(0.12, TUBE_REACH, Math.sqrt(dx * dx + dy * dy))) * this.gainNow * 1.7 < 0.09) return 0;
    }
    // A grid of glowing tubes seen from above. Each leans away from the vanishing point,
    // more so the further out it stands. A wave of light travels across the grid along a
    // slowly turning direction: the rims catch it first, then the bores fill.
    const g = this.tubeG;
    const ix = Math.floor(px / g);
    const iy = Math.floor(py / g);
    const cx = (ix + 0.5) * g;
    const cy = (iy + 0.5) * g;
    if (ix !== this.ci || iy !== this.cj) {
      this.ci = ix;
      this.cj = iy;
      const ox = cx - this.vx;
      const oy = cy - this.vy;
      const od = Math.sqrt(ox * ox + oy * oy) || 1;
      const lean = Math.min(0.3, od * (full ? 0.22 : 0.34)) * g;
      this.c0 = (ox / od) * lean;
      this.c1 = (oy / od) * lean;
      const ph = ((cx * this.wc + cy * this.ws) / g) * this.waveK - t * this.waveW;
      const body = 0.5 + 0.5 * Math.cos(ph);
      const rim = 0.5 + 0.5 * Math.cos(ph - 0.75);
      const n = sample(A, ix * 0.07 + t * 0.03 + sd, iy * 0.07 - t * 0.022);
      if (full) {
        // A calm sweep: softer peaks, so the whole grid glows and the wave passes through it.
        this.c2 = 0.42 + 0.36 * n + 0.6 * body * body;
        this.c3 = 0.6 + 0.26 * n + 0.5 * rim * rim;
      } else {
        this.c2 = 0.34 + 0.4 * n + 0.95 * body * body * body;
        this.c3 = 0.52 + 0.28 * n + 0.8 * rim * rim * rim;
      }
      this.c4 = ix * 0.045 + iy * 0.03 + t * 0.045 + n * 0.5;
    }
    const lx = this.c0;
    const ly = this.c1;
    const R = g * 0.4;
    const rimW = g * 0.07;
    const tx = px - (cx + lx);
    const ty = py - (cy + ly);
    const dTop2 = tx * tx + ty * ty;
    const bx = px - cx;
    const by = py - cy;
    const ll = lx * lx + ly * ly || 1e-6;
    let u = (bx * lx + by * ly) / ll;
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    const ex = bx - lx * u;
    const ey = by - ly * u;
    const dBody2 = ex * ex + ey * ey;
    // Squared distances decide the region; a root is taken only where a distance is needed.
    const Ri = R - rimW;
    let depth = 0;
    if (dTop2 < Ri * Ri) {
      // Looking down the bore: its floor sits toward the vanishing point.
      const hx = px - (cx - lx * 0.9);
      const hy = py - (cy - ly * 0.9);
      const dh = Math.sqrt(hx * hx + hy * hy) / R;
      const lum = 0.05 + 0.82 * sstep(0.2, 1.25, dh);
      depth = 1 - lum;
      v = lum * this.c2;
    } else if (dTop2 < R * R) {
      v = this.c3;
    } else if (dBody2 < R * R) {
      v = (0.2 + 0.5 * u) * this.c2;
      depth = 0.8 - 0.8 * u;
    } else {
      // The halo, spent after a few decay lengths.
      const m2 = dTop2 < dBody2 ? dTop2 : dBody2;
      // Past this the halo is under the floor anyway (sooner on a full stage, where it is dimmer): skip the exp.
    const far = R + g * (full ? 0.14 : 0.3);
      v = m2 > far * far ? 0 : 0.2 * Math.exp(-(Math.sqrt(m2) - R) / (g * 0.09)) * this.c2;
    }
    this.hue = this.c4 + depth * 0.16;
    return v;
  }

  private tiles(px: number, py: number): number {
    const A = this.A;
    const B = this.B;
    const t = this.t;
    const sd = this.sd;
    const full = this.full;
    const fy = this.fy;
    let v: number;
    // Softly rounded frosted keys on a plane seen at a slight angle, lit from underneath by
    // two lights that glide about: faces glow, and the edges facing a light catch it.
    // Everything that depends only on the row is worked out once per row.
    if (py !== this.ry) {
      this.ry = py;
      const H = TILE_H + (this.vy - fy) * 2;
      this.rh = H;
      this.riz = (1 / (py - H)) * TILE_SU;
      const w = TILE_SV / (py - H);
      this.riv = Math.floor(w);
      // Rows run up the screen as w grows, so screen-down within a tile is -w.
      this.rlv = this.riv + 0.5 - w;
    }
    const H = this.rh;
    const iv = this.riv;
    const lv = this.rlv;
    const u = (px - this.vx) * this.riz;
    const iu = Math.floor(u);
    if (iu !== this.ci || iv !== this.cj) {
      this.ci = iu;
      this.cj = iv;
      // The tile's centre on screen.
      const cyy = TILE_SV / (iv + 0.5);
      const cy = cyy + H;
      const cx = this.vx + ((iu + 0.5) * cyy) / TILE_SU;
      const ax = this.l1x - cx;
      const ay = this.l1y - cy;
      const bx = this.l2x - cx;
      const by = this.l2y - cy;
      const a2 = ax * ax + ay * ay;
      const b2 = bx * bx + by * by;
      // A full stage spreads the lights wide, so every key is lit and the lights are broad swells.
      const ia = full ? Math.exp(-a2 / 0.3) : Math.exp(-a2 / 0.12);
      const ib = full ? 0.8 * Math.exp(-b2 / 0.24) : 0.65 * Math.exp(-b2 / 0.07);
      const n = sample(B, iu * 0.13 + sd, iv * 0.13 + t * 0.012);
      // Every key glows a little; the lights passing underneath make it bloom.
      this.c2 = ((full ? 0.42 : 0.32) + ia + ib) * (0.8 + 0.45 * n);
      // Direction toward the light, weighted by how much each light gives.
      const la = Math.sqrt(a2) || 1;
      const lb = Math.sqrt(b2) || 1;
      const mx = (ax / la) * ia + (bx / lb) * ib;
      const my = (ay / la) * ia + (by / lb) * ib;
      const ml = Math.sqrt(mx * mx + my * my) || 1;
      this.c5 = mx / ml;
      this.c6 = my / ml;
      this.c4 = iu * 0.05 + iv * 0.045 + t * 0.06 + n * 0.35;
    }
    const lu = u - iu - 0.5;
    const qx = Math.abs(lu) - (TILE_HALF - TILE_R);
    const qy = Math.abs(lv) - (TILE_HALF - TILE_R);
    const ox = qx > 0 ? qx : 0;
    const oy = qy > 0 ? qy : 0;
    const d = Math.sqrt(ox * ox + oy * oy) + Math.min(qx > qy ? qx : qy, 0) - TILE_R;
    const I = this.c2;
    if (d > 0) {
      // The gap: dark, with a thin halo where light leaks past the edge.
      v = d > (full ? 0.05 : 0.1) ? 0 : I * 0.22 * Math.exp(-d / 0.035);
    } else {
      // Frosted face, brighter on the side toward the light.
      const toward = lu * this.c5 + lv * this.c6;
      v = I * (0.44 + 0.34 * toward);
      if (d > -TILE_RIM) {
        // The edge, catching the light where it faces it.
        const facing = toward > 0 ? toward / (Math.sqrt(lu * lu + lv * lv) || 1) : 0;
        const e = 1 + d / TILE_RIM;
        v += I * e * e * (0.3 + facing);
      }
    }
    this.hue = this.c4;
    return v;
  }

  /** The broad fields: bloom, streak (the session's floor of light) and aurora. */
  private broad(px: number, py: number): number {
    const A = this.A;
    const B = this.B;
    const t = this.t;
    const sd = this.sd;
    const full = this.full;
    const mode = this.mode;
    const dx = px - this.fx;
    const dy = py - this.fy;
    const dist = Math.sqrt(dx * dx + dy * dy);
    let v: number;
    if (mode === 'bloom') {
      const ang = Math.atan2(dy, dx);
      const wob = sample(A, dx * 0.42 + sd + t * 0.008, dy * 0.42 + t * 0.006);
      const petals = 0.5 + 0.5 * Math.cos(ang * 5 + t * 0.07 + wob * 5.2);
      const shape = 1 - sstep(0, 0.6, dist - 0.16 - 0.36 * petals);
      const core = 1 - sstep(0, 0.42, dist);
      const grain = sample(B, px * 0.6 - t * 0.01, py * 0.6 + sd);
      v = shape * (0.34 + 0.6 * grain) + core * 0.3;
    } else if (mode === 'streak') {
      // In reference band heights: the pattern keeps its scale whatever the band measures.
      const nx = px * this.hN;
      const ny = py * this.hN;
      const qx = (nx * STREAK_COS - ny * STREAK_SIN) * 0.085 + sd;
      const qy = (nx * STREAK_SIN + ny * STREAK_COS) * 0.9;
      const n = sample(A, qx + t * 0.011, qy);
      const n2 = sample(B, qx * 0.5 - t * 0.007, qy * 2.3 + 0.31);
      // Over a floor: the horizon's edge stays one line, and the noise breaks its brightness, not its shape.
      v = 0.62 + 0.38 * sstep(0.3, 0.74, n * 0.62 + n2 * 0.46);
    } else {
      const qx = px * 0.3 + sd;
      const qy = py * 0.3;
      const w1 = sample(A, qx, qy + t * 0.008);
      const w2 = sample(B, qx + 0.52, qy - t * 0.006);
      const n = sample(A, qx + w1 * 0.42 + t * 0.004, qy + w2 * 0.42);
      // A full stage keeps a faint floor of light everywhere, so no part of it goes empty.
      v = full ? 0.24 + 0.62 * sstep(0.22, 0.76, n) : sstep(0.34, 0.72, n);
    }
    return v;
  }

  /**
   * The session's horizon (the streak's falloff): the edge of a wide circle that crests at the
   * middle of the band, where the composer's top edge is, and sinks to the stage's lower corners.
   * Brightest on the edge itself, a glow that thins out above it, a dim ground below it; all of it
   * strongest under the composer and fading towards the sides. The streak's noise is multiplied
   * into it, so the line is drawn in broken dither, not as a stroke.
   */
  private horizon(px: number, py: number): number {
    // In band heights: the band is the stage's width and the dock's height inside a canvas of a
    // fixed size (Look.band; without one the band is the canvas and these are the identity).
    const h = this.hH;
    const by = (py - this.hTop) / h;
    const a = this.hA / h;
    const r = (a * a + HORIZON_SAG * HORIZON_SAG) / (2 * HORIZON_SAG);
    const ex = (px - this.aspect * 0.5) / h;
    const ey = by - HORIZON_APEX - r;
    // Above the edge: positive.
    const d = Math.sqrt(ex * ex + ey * ey) - r;
    const side = ex / a;
    // Under and behind the pane: gone before the stage's sides (at 1 - 0.74 side² a line of cells ran
    // out sideways from behind the pane at its mid height on a wide stage).
    const rs = 1 - side * side;
    if (rs <= 0) return 0;
    const reach = rs * rs * rs;
    // In a band of its own, the upward fade into the stage's ink (what `.session-light::after` was).
    const k0 = this.banded ? this.hK * bandFade(by) : 1;
    if (k0 <= 0) return 0;
    if (d >= 0) {
      const g = 1 - d / HORIZON_GLOW;
      return g <= 0 ? 0 : g * g * 0.8 * reach * k0;
    }
    const k = -d / HORIZON_RIM;
    return (k >= 1 ? HORIZON_GROUND : 1 - (1 - HORIZON_GROUND) * k * k * (3 - 2 * k)) * reach * k0;
  }

  /** Falloff (or, full bleed, the sweep, hollow and roll-off), the floor, the palette and the spectrum's hues. */
  private finish(v: number, px: number, py: number, out: Float32Array, spot = 1) {
    const lut = this.lut;
    const img = this.px != null || this.flat;
    // A crest or the pointer's light can light even an unlit cell of a full stage.
    const lit = this.full && ((this.fn !== 0 && this.wadd > 0) || this.lI > 0);
    if (v <= 0 && !lit) {
      // Unlit (the gaps between tubes and tiles): ground, with nothing more to work out.
      out[0] = lut[0];
      out[1] = lut[1];
      out[2] = lut[2];
      out[3] = 0;
      return;
    }
    const B = this.B;
    const t = this.t;
    const sd = this.sd;
    const full = this.full;
    const mode = this.mode;
    const hue = this.hue;
    const dx = px - this.fx;
    const dy = py - this.fy;
    const dist = full ? 0 : Math.sqrt(dx * dx + dy * dy);
    // The reading column's share of the light here (Look.column), or -1 without one.
    let colK = -1;
    // The column's share before the bloom opens it (a beat lifts what the column lets through without it, below).
    let colBeat = -1;
    if (full) {
      // Even light edge to edge. A long, slow sweep crosses the stage (tubes carry their own wave),
      // and a soft, wide hollow behind the centre column keeps the headline and composer on calm ground.
      // An image keeps its own light: no sweep, a shallower hollow and a higher knee.
      if (mode !== 'tubes' && !img) {
        // Mirrored with the pattern beside a reading column (`mirrorX`): a slanted sweep lit one gutter more.
        const wx = this.colD > 0 ? mirrorX(px, this.aspect) : px;
        const sweep = 0.5 + 0.5 * fcos((wx * this.wc + py * this.ws) * 2.2 - t * 0.55);
        v *= mode === 'streaks' ? 0.84 + 0.22 * sweep : 0.74 + 0.36 * sweep;
      }
      if (py !== this.hy) {
        this.hy = py;
        const ey = (py - HOLLOW_Y) / (HOLLOW_RY * this.hollowS);
        this.hq = ey * ey;
      }
      // The session's ground: the light thins out toward the reading column instead of home's hollow.
      // The light keeps its strength until the end (below the floor): thinned out before the floor it
      // stood whole a few pixels from where it began and read as a wall beside the column.
      if (this.colD > 0) {
        if (py !== this.colRowY) {
          this.colRowY = py;
          const u = py <= this.colFootY ? 0 : (py - this.colFootY) / this.colFootH;
          this.colRowFoot = u >= 1 ? 1 : u * u * (3 - 2 * u);
          // The column lets go of the light late in its foot (squared): the foot's upper part still
          // holds the last lines above the composer, and eased in at once they stood at 14:1 on a
          // narrow or upright stage while the chat waited (tests/ground-contrast.test.ts).
          this.colRowD = this.colD + (this.colFootD - this.colD) * this.colRowFoot * this.colRowFoot;
          // Two slow waves of noise down the stage, outward only: the text's air is never less.
          this.colWob = img ? 0 : BAND_WANDER * (0.65 * sample(this.A, py * 2.3 + this.sd, 0.37) + 0.35 * sample(B, py * 7.1, this.sd + 0.11));
        }
        const depth = this.colRowD;
        let open = 0;
        const bl = this.bloomNow;
        if (bl[2] > 0) {
          // The bloom: the column lets more through in a low, tilted ellipse where nothing is read.
          const q = this.bloomShape(px, py);
          if (q > 0) open = bl[2] * q * q;
        }
        const out = this.columnAt(px, this.colWob);
        colK = 1 - depth * (1 - out);
        // A pattern is one band low on the stage (`groundBand`); a picture has its own light.
        if (!img) {
          // The band gathers beside and under the dock: past the column's edge it falls off with the distance.
          const ax = px - this.aspect * 0.5;
          const rd = ((ax < 0 ? -ax : ax) - this.colH) / (BAND_REACH * (1 - (1 - WAIT_REACH) * this.waitK));
          const near = rd <= 0 ? 1 : 1 / (1 + rd * rd);
          const rest = groundBand(px / this.aspect, py, this.aspect);
          // Waiting: one dense low band with a soft upper edge (waitBand), eased with the palette. It falls off before
          // the stage's lower edge (footEdge): at its fullest there it was a bright line under the pane (r31 T02, T03).
          const band = (this.waitK > 0 ? rest + (waitBand(py) - rest) * this.waitK : rest) * near * footEdge((1 - py) / this.colFootH);
          // One light behind the dock: the pattern's swing held toward its middle where the band is (BAND_EVEN).
          v = BAND_MID + (v - BAND_MID) * (1 - BAND_EVEN * (rest < 1 ? rest : 1));
          // Clearer only where nothing is read: beside the column, and deep in its foot (the foot's upper
          // part still holds the last lines above the composer, tests/ground-contrast.test.ts).
          const deep = this.colRowFoot * this.colRowFoot * this.colRowFoot;
          const clear = out > deep ? out : deep;
          this.bandK = band * clear;
          colK *= band * (1 + BAND_LIFT * band * clear) * (1 + this.clearK * band * clear);
          // The faint field over the rest of the stage (Look.upper): in slow patches of the pattern's own drift,
          // lower on the stage a little more, and behind the column a share of it (UPPER_IN), so no edge of it
          // follows the column: a uniform tint beside the column read as two stripes framing the text.
          if (this.patchK > 0) {
            const uu = ((ax < 0 ? -ax : ax) - this.colH - this.colWob) / (this.colF * UPPER_FEATHER);
            const ou = uu <= 0 ? 0 : uu >= 1 ? 1 : uu * uu * (3 - 2 * uu);
            // Mirrored as the pattern is (`mirrorX`): the same patches on both sides.
            const n = sample(B, (this.aspect * 0.5 + (ax < 0 ? -ax : ax)) * 0.55 + sd * 0.9 + t * 0.0009, py * 0.7 - t * 0.0006);
            const patch = n <= 0.32 ? 0 : n >= 0.68 ? 1 : sstep(0.32, 0.68, n);
            // The band beside the column breaks into the same patches: lit whole, a flank was one slab with a straight inner edge.
            colK *= 1 - FLANK_PATCH * this.patchK * out * (1 - patch);
            // Glyphs: none of it behind the column (Field.glyphs).
            const inK = this.glyphs ? 0 : UPPER_IN;
            const up = this.upper * (UPPER_PATCH + (1 - UPPER_PATCH) * patch) * (UPPER_TOP + (1 - UPPER_TOP) * (py < 1 ? py : 1)) * (inK + (1 - inK) * ou);
            if (colK < 1) colK += up * (1 - colK);
          }
          // The send key stands in no light: a hollow round it at the column's right end (KEY_HOLLOW), and the same
          // at its left end, where the attach disc stands: with the left lit whole, the light under the pane's left
          // end was a spill at the sheet's corner on a narrow stage (T02, T03, round 14).
          const kx = ((ax < 0 ? -ax : ax) - this.colH * KEY_AT[0]) / (this.colH * KEY_HOLLOW);
          const ky = (py - 1 + this.colH * KEY_AT[1]) / (this.colH * KEY_HOLLOW);
          const kq = 1 - kx * kx - ky * ky;
          if (kq > 0) colK *= 1 - KEY_DEPTH * kq * kq;
        }
        colBeat = colK;
        if (open > 0) colK += (1 - colK) * open;
      }
      if (colK >= 0) {
        v *= img ? this.gainNow * 1.15 : this.fullK;
      } else {
        const ex = (px - this.aspect * 0.5) / (HOLLOW_RX * this.hollowS);
        const q = ex * ex + this.hq;
        // A spot already keeps light off most of the stage, so the hollow eases off with it.
        const hollow = this.hollowK * (img ? 0.6 : 1) * (this.spotOn ? 0.35 + 0.65 * this.spEven : 1);
        v *= (1 - hollow / (1 + q * q)) * (img ? this.gainNow * 1.15 : this.fullK);
      }
      const knee = img ? 0.72 : KNEE;
      if (v > knee) {
        const x = v - knee;
        v = knee + x / (1 + x / ROLL);
      }
      if (v < 0) v = 0;
      // Beside a reading column no part of a pattern is a hot spot: the top of its light is held down.
      // A tinted picture is light in the palette's ramp as a pattern is, and is held the same way; only
      // a picture in its own colours keeps its whole range (its colours carry their own darkness).
      else if (colK >= 0 && !this.imgColour && v > GROUND_CAP) v = GROUND_CAP + (v - GROUND_CAP) * 0.4;
      // The pointer's light: a broad, faint lift that trails the pointer.
      if (this.lI > 0) {
        const ex2 = px - this.lx;
        const ey2 = py - this.ly;
        const q = 1 - (ex2 * ex2 + ey2 * ey2) / (LIGHT_R * LIGHT_R);
        if (q > 0) v += this.lI * q * q * (0.45 + v) * (colK >= 0 ? colK : 1);
      }
      // A beat lifts what it passes, lit cells most (and may push past the knee for its moment), or dims it.
      if (this.fn !== 0) {
        // Not through the composer's glass: the column's foot under the dock's top keeps no beat (Field.glassAt). Nor
        // through the bloom's opening (round 18): the done crest lit the whole bloom as it passed, a glowing bar in mid-air
        // over the dock (r31 S03b); the void keeps its resting light and the crest shows beside the column and round the pane.
        const k = this.wadd * this.react * (colK >= 0 ? (colBeat >= 0 ? colBeat : colK) : 1) * (this.colD > 0 ? 1 - this.glassAt(px, py) : 1);
        if (k !== 0) v += k * (0.18 + 0.6 * v);
        if (v < 0) v = 0;
        // Past the light stop the crest bends over, so it never goes white.
        else if (v > 0.68) v = 0.68 + (v - 0.68) / (1 + (v - 0.68) / 0.14);
        v *= this.wmul;
      }
    } else {
      // Light falls away from the focus, leaving a dark ground for text.
      // Tubes and tiles fade out completely with distance so they never sit behind the reading area.
      // A streak is the session's horizon: an arc of light that crests under the composer.
      const fall =
        mode === 'tubes'
          ? 1 - sstep(0.12, TUBE_REACH, dist)
          : mode === 'tiles'
            ? 1 - sstep(0.18, TILE_REACH, dist)
            : mode === 'streak'
              ? this.horizon(px, py)
              : 0.1 + 0.9 * (1 - sstep(0.05, 1.3, dist));
      v *= fall * this.gainNow;
      // The band under the dock lifts as a whole while a front crosses it, most where the front is,
      // and the crest itself shows as a line of light travelling along the band.
      if (this.fn !== 0) {
        // Above the composer only: what lies under the crest is seen through its glass (overGlass).
        const k = this.banded && mode === 'streak' ? this.react * overGlass((py - this.hTop) / this.hH) : this.react;
        const v0 = v;
        v = (v * (1 + k * (0.35 * this.lift + 1.1 * this.wadd)) + k * 0.6 * this.wadd * fall * this.gainNow) * this.wmul;
        if (v < 0) v = 0;
        // The crest bends over before the palette's pale end, so it reads as light, not as grey.
        else if (v > v0 && v > 0.6) v = Math.max(v0, 0.6 + (v - 0.6) / (1 + (v - 0.6) / 0.12));
      }
    }
    // The spot's falloff, before the floor and quantization, so its edge dithers away like the rest.
    v *= spot;
    // A floor, so the dark side is clean ground rather than a scatter of stray cells.
    v = v < 0.09 ? 0 : (v - 0.09) * 1.099;
    // Beside the reading column what is left of the light falls off evenly across the feather, after
    // the floor, so the quantization thins it out cell by cell: an edge that dissolves, never a line.
    if (colK >= 0) {
      v *= colK;
      // The lifted band bends over too: its peak is the stage's richest light, never a hot spot.
      if (this.bandK > 0 && v > BAND_TOP) v = BAND_TOP + (v - BAND_TOP) * 0.3;
    }
    if (this.px && this.imgColour) {
      // The image's own colour at this point, scaled by what happened to its brightness (in a chat a little quieter).
      const k = v <= 0 ? 0 : Math.min(1.6, v / (this.ilum > 0.03 ? this.ilum : 0.03));
      let ir = this.ir;
      let ig = this.ig;
      let ib = this.ib;
      if (this.sides) {
        const l = ir * 0.2126 + ig * 0.7152 + ib * 0.0722;
        ir += (l - ir) * this.sides;
        ig += (l - ig) * this.sides;
        ib += (l - ib) * this.sides;
      }
      out[0] = lut[0] + (ir - lut[0]) * k;
      out[1] = lut[1] + (ig - lut[1]) * k;
      out[2] = lut[2] + (ib - lut[2]) * k;
      out[3] = v;
      return;
    }
    const vi = v <= 0 ? 0 : v >= 1 ? 765 : ((v * 255) | 0) * 3;
    let r = lut[vi];
    let g = lut[vi + 1];
    let b = lut[vi + 2];

    // Under HUE2_FLOOR of light a dither cell is drawn a few 255ths over the ground, where a turn of its hue cannot
    // be seen: those cells (most of the faint field) skip it. A glyph is drawn at a floor of brightness, so it keeps it.
    if (this.hue2 > 0 && v > (this.glyphs ? 0 : HUE2_FLOOR) && !img) {
      // The second hue (Look.hue2): a wide drift that moves at a tenth of the pattern's pace decides
      // where; the ramp's colour a step up, brought to this cell's brightness, decides what.
      // Streaks have it already (their broad light's drift, so the clearer tone lies where the light
      // pools, and no noise is read twice); other patterns read the same drift here.
      const n = this.pool >= 0 ? this.pool : sample(B, px * 0.16 + sd * 1.7 + t * 0.0016, py * 0.16 - t * 0.0011);
      const p = n <= 0.36 ? 0 : (n >= 0.7 ? 1 : sstep(0.36, 0.7, n)) * this.hue2;
      const i0 = vi / 3;
      if (p > 0.01 && i0 < HUE2_TOP) {
        // The third tone: at the band's peak, in the highest pools, the colour comes from further up the ramp.
        const k3 = this.bandK > 0.45 && n > 0.58 ? (this.bandK >= 0.8 ? 1 : (this.bandK - 0.45) / 0.35) * (n >= 0.72 ? 1 : (n - 0.58) / 0.14) : 0;
        const top = HUE2_TOP + (HUE3_TOP - HUE2_TOP) * k3;
        const step = HUE2_STEP * (1 + 0.6 * k3);
        const vj = ((i0 + step > top ? top : i0 + step) | 0) * 3;
        const l0 = lut[0] * 0.2126 + lut[1] * 0.7152 + lut[2] * 0.0722;
        const l1 = r * 0.2126 + g * 0.7152 + b * 0.0722 - l0;
        const l2 = lut[vj] * 0.2126 + lut[vj + 1] * 0.7152 + lut[vj + 2] * 0.0722 - l0;
        const k = l2 > 1e-4 ? (l1 > 0 ? l1 / l2 : 0) : 0;
        r += (lut[0] + (lut[vj] - lut[0]) * k - r) * p;
        g += (lut[1] + (lut[vj + 1] - lut[1]) * k - g) * p;
        b += (lut[2] + (lut[vj + 2] - lut[2]) * k - b) * p;
      }
    }

    const spectrum = img ? 0 : this.spectrum;
    if (spectrum > 0.01 && v > 0) {
      const hueAt =
        mode === 'tubes' || mode === 'tiles' || mode === 'streaks'
          ? hue
          : sample(B, px * 0.21 + sd + t * 0.003, py * 0.21) * 1.7 + px * 0.22 - py * 0.2 + t * 0.008;
      const mix = sstep(0.1, 0.6, v) * (full ? 0.72 : 0.9) * spectrum;
      const lum = 0.14 + v * 1.05;
      const hi = (((hueAt - Math.floor(hueAt)) * HUE_N) | 0) * 3;
      r += (HUES[hi] * lum - r) * mix;
      g += (HUES[hi + 1] * lum - g) * mix;
      b += (HUES[hi + 2] * lum - b) * mix;
    }
    out[0] = r;
    out[1] = g;
    out[2] = b;
    out[3] = v;
  }
}

// ── layout (shared with the host, so it can size the canvas element to match) ──

/** Above this many cells a dither stage gets coarser cells: the frame cost stays flat on big screens. */
const MAX_CELLS = 24000;

export function ditherLayout(width: number, height: number, cell: number, cap = MAX_CELLS) {
  let c = cell;
  let cols = Math.max(2, Math.ceil(width / c));
  let rows = Math.max(2, Math.ceil(height / c));
  while (cols * rows > cap && c < 24) {
    c++;
    cols = Math.max(2, Math.ceil(width / c));
    rows = Math.max(2, Math.ceil(height / c));
  }
  return { cell: c, cols, rows };
}

/** Glyph cell in CSS px (Geist Mono advances ~0.6em, so 12.5px type fills an 8px column). */
const GLYPH_W = 8;
const GLYPH_H = 14;
const GLYPH_FONT = 12.5;
/** Above this stage area (CSS px²) glyphs grow by a quarter: big screens get fewer, larger characters. */
const GLYPH_BIG_AREA = 1.5e6;
/** Dark to bright. Index 0 is never drawn. */
export const RAMP = ' .·:-=+*xo#%@';

/** The dither cell the glyph size is judged against: at this cell, glyphs are their default size. */
const GLYPH_REF_CELL = 5;

/** `cell` (the dither cell asked for) scales the glyphs: finer cells, smaller characters. */
export function asciiLayout(width: number, height: number, dpr: number, cell = GLYPH_REF_CELL) {
  const d = Math.min(3, Math.max(1, dpr || 1));
  // Whole device pixels per cell keep every glyph on the pixel grid: crisp at any ratio.
  const k = Math.min(2.4, Math.max(0.8, cell / GLYPH_REF_CELL));
  const s = (width * height > GLYPH_BIG_AREA ? 1.25 : 1) * k;
  const cw = GLYPH_W * s;
  const ch = GLYPH_H * s;
  const gw = Math.max(1, Math.round(cw * d));
  const gh = Math.max(1, Math.round(ch * d));
  // Counted by the cell as drawn (whole device px), not as asked: 6.4 px cells drawn at 6 left the last 66 px
  // of a 1146 px stage uncovered, a dark band at the right edge (and at the foot).
  return { dpr: d, font: GLYPH_FONT * s, cols: Math.max(2, Math.ceil((width * d) / gw - 1e-6)), rows: Math.max(2, Math.ceil((height * d) / gh - 1e-6)), gw, gh };
}

/** At most this many dots: each is a blit when it changes, like a glyph. */
const MAX_DOTS = 9000;

/** Halftone: square cells a little larger than the dither cell, sized in whole device pixels. */
export function halftoneLayout(width: number, height: number, dpr: number, cell: number) {
  const d = Math.min(2, Math.max(1, dpr || 1));
  let c = Math.max(5, cell * 1.6);
  // Counted by the cell as drawn (whole device px), so the dots always reach the right and lower edges.
  const count = (cc: number) => {
    const g = Math.max(1, Math.round(cc * d));
    return { g, cols: Math.max(2, Math.ceil((width * d) / g - 1e-6)), rows: Math.max(2, Math.ceil((height * d) / g - 1e-6)) };
  };
  let L = count(c);
  while (L.cols * L.rows > MAX_DOTS) {
    c += 1;
    L = count(c);
  }
  return { dpr: d, cols: L.cols, rows: L.rows, gw: L.g, gh: L.g };
}

/** The soft image's canvas resolution: about one device pixel per CSS pixel, capped. */
export function softImageLayout(width: number, height: number, dpr: number) {
  const k = Math.min(1.25, Math.max(0.5, dpr || 1), 1600 / Math.max(1, width));
  return { w: Math.max(2, Math.round(width * k)), h: Math.max(2, Math.round(height * k)) };
}

/**
 * How big the host should make the canvas element (CSS px) for a texture, and for glyphs the
 * atlas it must draw and send.
 */
/**
 * A dither field that lies over another one of the same width standing on the same lower edge and
 * `under` of this one's height tall (the chat's ground over the session's band): it takes that
 * field's cell, whatever its own size would give, and starts its rows `top` above its own box
 * (0 or negative, less than a cell), so every row of its cells is a row of the other's. Nothing
 * here depends on what the field itself was last given: the same window gives the same grid.
 */
export function overLayout(width: number, height: number, cell: number, under: number) {
  const c = ditherLayout(width, height * under, cell).cell;
  const lead = (height - height * under) % c;
  const shift = lead > 0 ? c - lead : 0;
  return { cell: c, cols: Math.max(2, Math.ceil(width / c)), rows: Math.max(2, Math.ceil((height + shift) / c)), top: -shift };
}

export function fieldLayout(
  texture: DitherTexture,
  image: boolean,
  width: number,
  height: number,
  dpr: number,
  cell: number,
  cap?: number,
  under?: number,
): { cssW: number; cssH: number; cell: number; top?: number; atlas?: { gw: number; gh: number; dpr: number; font: number } } {
  if (texture === 'soft' && image) return { cssW: width, cssH: height, cell };
  if (texture === 'ascii') {
    const L = asciiLayout(width, height, dpr, cell);
    return { cssW: (L.cols * L.gw) / L.dpr, cssH: (L.rows * L.gh) / L.dpr, cell, atlas: { gw: L.gw, gh: L.gh, dpr: L.dpr, font: L.font } };
  }
  if (texture === 'halftone') {
    const L = halftoneLayout(width, height, dpr, cell);
    return { cssW: (L.cols * L.gw) / L.dpr, cssH: (L.rows * L.gh) / L.dpr, cell: L.gw / L.dpr };
  }
  if (under) {
    const L = overLayout(width, height, cell, under);
    return { cssW: L.cols * L.cell, cssH: L.rows * L.cell, cell: L.cell, top: L.top };
  }
  const L = ditherLayout(width, height, cell, cap);
  return { cssW: L.cols * L.cell, cssH: L.rows * L.cell, cell: L.cell };
}

// ── renderers ──

type Surface = HTMLCanvasElement | OffscreenCanvas;
type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
type Source = CanvasImageSource;

function context(el: Surface, opts?: CanvasRenderingContext2DSettings): Ctx | null {
  return (el as HTMLCanvasElement).getContext('2d', opts) as Ctx | null;
}

function scratch(w: number, h: number): Surface {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

interface Renderer {
  resize(m: Metrics): void;
  /** False when nothing could be drawn yet (glyphs before their atlas arrives). */
  draw(field: Field, look: Look, now: number): boolean;
  setAtlas?(atlas: Source): void;
  setImage?(image: ImageSource | null): void;
}

type ImageSource = CanvasImageSource & { width: number; height: number };

const LEVELS = 4;
/** Tone levels of an image drawn as a chat's ground. */
export const GROUND_IMAGE_LEVELS = 32;
/**
 * Tone levels of a picture in the Dither style on a full stage: the pattern's own few and two more, so the
 * picture is visibly dithered as a pattern is (the owner, 7 Dec: at 128 levels and fine smoothed cells the
 * Dither style showed no dither on a picture at all; Soft is the picture without cells). Behind a chat's
 * reading column it is tone (GROUND_IMAGE_LEVELS), faded into across the column's feather (the renderer's `pic`).
 */
export const IMAGE_LEVELS = 8;
/**
 * A picture's dither gives way to tone in its darkest light: between these two (the light in steps of
 * IMAGE_LEVELS) the cells' steps fade into tone, and under the first the light is tone. Below half a step the
 * dither was lone lit cells far apart on the dark, specks rather than a picture.
 */
export const IMAGE_DOT_FLOOR: readonly [number, number] = [0.12, 0.5];
const DOT_A = IMAGE_DOT_FLOOR[0];
const DOT_B = IMAGE_DOT_FLOOR[1];
const DOT_K = 1 / (DOT_B - DOT_A);
/** A picture's tone steps per dither step (GROUND_IMAGE_LEVELS over IMAGE_LEVELS), and its inverse. */
const TONE_K = GROUND_IMAGE_LEVELS / IMAGE_LEVELS;
const TONE_INV = IMAGE_LEVELS / GROUND_IMAGE_LEVELS;
/** Tone levels of a pattern beside a chat's reading column. */
export const GROUND_LEVELS = 12;
const NONE: [number, number] = [1, 0];
const FULL_ROW: [number, number] = [0, 1e9];

/** The first and last column of a `cols`-wide row that the light can reach (none when first > last). */
function litColumns(field: Field, py: number, aspect: number, cols: number, sp: Float32Array): [number, number] {
  field.span(py, sp);
  if (sp[0] > sp[1]) return NONE;
  const a = Math.ceil((sp[0] / aspect) * cols - 0.5);
  const b = Math.floor((sp[1] / aspect) * cols - 0.5);
  return [a < 0 ? 0 : a, b > cols - 1 ? cols - 1 : b];
}

/** The most device pixels a still picture's canvas holds (a 4K screen's and a cell over); past it its cells are fewer pixels. */
export const PICTURE_MAX_PX = 4096 * 2304;

/**
 * Device pixels per cell on the canvas of a still picture in the Dither style: the cell as the screen draws it,
 * whole, so the canvas is the screen's own size and nothing scales it. A pattern's canvas holds one pixel per
 * cell and the page scales it up (`image-rendering: pixelated`), which a canvas drawn in the worker does not
 * always get: home's picture stood bilinear-smoothed at every size (flat neighbours 0.40 of pairs, 1,770 colours
 * in a 300 x 200 crop, against 0.88 and 238 in a chat), whatever the canvas's `image-rendering` said.
 */
export function pictureScale(cell: number, dpr: number, cols: number, rows: number): number {
  const k = Math.max(1, Math.round(cell * Math.min(3, Math.max(1, dpr || 1))));
  const fit = Math.floor(Math.sqrt(PICTURE_MAX_PX / Math.max(1, cols * rows)));
  return Math.max(1, Math.min(k, fit));
}

/** The largest lift (at most `c`, at least 1) that keeps a channel `d` under the grey `z` above the sheet's ink. */
function underInk(d: number, z: number, c: number): number {
  if (d >= 0 || z + d * c >= 0) return c;
  const m = -z / d;
  return m > 1 ? m : 1;
}

/** `soft`: the same field without quantization (a whisper of ordered noise keeps gradients from banding). */
function ditherRenderer(el: Surface, soft = false): Renderer | null {
  // One canvas may move between renderers (a texture change), so every renderer asks for the same context.
  const ctx = context(el);
  if (!ctx) return null;
  let w = 0;
  let h = 0;
  let image: ImageData | null = null;
  /** Device pixels per cell a still picture is drawn at (`pictureScale`), and what the canvas holds per cell now. */
  let deep = 1;
  let k = 1;
  /** A still picture's cells, one pixel each, drawn up onto the canvas `k` pixels a cell with no smoothing. */
  let small: Surface | null = null;
  let sctx: Ctx | null = null;
  const c = new Float32Array(4);
  const pc = new Float32Array(3);
  const sp = new Float32Array(2);
  let coarse = new Float32Array(0);
  let coarseW = 0;
  let tones = new Float32Array(0);
  /** The buffer holds a whole frame of this size (see `Field.bloomSpan`). */
  let whole = false;
  /** Drawing a picture: the field's light is even (`Field.flat`) and each cell takes the picture's colour under it (`shadeAt`). */
  let picture = false;
  /**
   * The colour a cell asks for. A picture is exactly what the plain picture style (Soft) shows there: the
   * picture's own colour (`Field.pictureAt`) under Soft's mask, 1.25 of the field's even light with no floor
   * (`floorNow`), so every region of the dithered picture has Soft's mean colour; the dither's steps (below)
   * scale a cell's colour as a whole between two neighbouring levels of it, so no cell turns another hue.
   */
  const shadeAt = (field: Field, px: number, py: number, out: Float32Array) => {
    field.shade(px, py, out);
    if (!picture) return;
    const lut = field.lut;
    const a = out[3] * 1.25;
    if (!(a > 0)) {
      out[0] = lut[0];
      out[1] = lut[1];
      out[2] = lut[2];
      return;
    }
    const k = a > 1 ? 1 : a;
    field.pictureAt(px, py, pc);
    let r = (pc[0] - lut[0]) * k;
    let g = (pc[1] - lut[1]) * k;
    let b = (pc[2] - lut[2]) * k;
    const lift = field.imgLift;
    if (lift > 1 && k < 1) {
      // A chat's picture (Look.imageLift): what the light leaves of its chroma is lifted about its luminance, never
      // past the picture's own (1 / k), and never so far that a channel falls under the sheet's ink.
      const l = r * 0.2126 + g * 0.7152 + b * 0.0722;
      let c = lift * k > 1 ? 1 / k : lift;
      c = underInk(r - l, lut[0] + l, c);
      c = underInk(g - l, lut[1] + l, c);
      c = underInk(b - l, lut[2] + l, c);
      r = l + (r - l) * c;
      g = l + (g - l) * c;
      b = l + (b - l) * c;
    }
    out[0] = lut[0] + r;
    out[1] = lut[1] + g;
    out[2] = lut[2] + b;
  };
  return {
    resize(m) {
      const { cell, cols, rows } = ditherLayout(m.width, m.height, m.cell, m.cap);
      const d = pictureScale(cell, m.dpr, cols, rows);
      if (cols === w && rows === h && d === deep) return;
      w = cols;
      h = rows;
      deep = d;
      k = 1;
      el.width = w;
      el.height = h;
      image = ctx.createImageData(w, h);
      whole = false;
    },
    draw(field, look, now) {
      if (!image) return false;
      const aspect = w / h;
      field.step(look, now, aspect);
      // A still picture fills the canvas at the screen's own pixels (`pictureScale`); anything that moves keeps
      // one pixel per cell (a frame of a moving field costs what it did).
      let want = !soft && field.hasImage && !field.overlaying ? deep : 1;
      if (want > 1 && (!small || small.width !== w || small.height !== h)) {
        small = scratch(w, h);
        sctx = context(small);
      }
      if (!sctx) want = 1;
      if (want !== k) {
        k = want;
        el.width = w * k;
        el.height = h * k;
        whole = false;
      }
      const lut = field.lut;
      const r0 = lut[0];
      const g0 = lut[1];
      const b0 = lut[2];
      const data = image.data;
      const R0 = r0 * 255;
      const G0 = g0 * 255;
      const B0 = b0 * 255;
      // The broad, soft variants are evaluated on every other cell and interpolated between:
      // a quarter of the work, and nothing they draw is finer than two cells. Tubes and tiles
      // have crisp edges and are evaluated per cell (they cache per tube or tile).
      // An image is sampled per cell: its detail is the point.
      // With a moving effect over an image, the image is read like the soft variants too: the frame
      // then costs what the pattern alone does.
      const smooth = look.variant !== 'tubes' && look.variant !== 'tiles' && (!field.hasImage || field.overlaying);
      field.cellRows = h;
      // A full-bleed backdrop gets a couple more levels: its dim reaches read as soft light, not scattered dots.
      // A picture behind a reading column (the chat's ground) gets many: at six its dark parts were
      // single cells on a regular grid, an LED panel, and what is left of it behind the text must be tone.
      // A picture is tone on every full stage: a photo in a few levels is a binary dither, not a picture.
      // A pattern beside a reading column gets twice a backdrop's: at six its dim reaches were single
      // cells far apart, dust beside the text; at twelve they are a faint weave.
      const levels = look.full ? (field.hasImage ? IMAGE_LEVELS : look.column ? GROUND_LEVELS : LEVELS + 2) : LEVELS;
      // Behind a reading column a pattern is tone too (Field.levelsAt): per column of cells.
      const byX = look.full && !!look.column && !field.hasImage;
      // A picture beside a reading column: dithered beside it, tone behind the text (none of a pattern's
      // weave, wait or bloom steps).
      const picX = look.full && !!look.column && field.hasImage;
      // A picture on a full stage: its dither fades into tone toward the column and in its darkest light (below).
      const pic = look.full && field.hasImage;
      // A picture's tone steps per dither step (Look.imageTone over IMAGE_LEVELS).
      const toneK = field.imgTone / IMAGE_LEVELS;
      if (byX || picX) {
        if (tones.length < w) tones = new Float32Array(w);
        // A picture: how far each column of cells stands out of the reading column (0 behind the text, 1 past the
        // feather), the share of the dither's steps its cells keep over the tone (below).
        if (picX) for (let x = 0; x < w; x++) tones[x] = 1 - field.inColumn(((x + 0.5) / w) * aspect);
        else for (let x = 0; x < w; x++) tones[x] = field.levelsAt(((x + 0.5) / w) * aspect, levels);
      }
      // The waiting tone beside the column: fewer cells, each a clearer step (WAIT_STEPS), so they read as
      // amber; at the weave's steps they were many dim ones, brown. Behind the text it is tone as ever.
      // Eased with the palette (Field.waitK), so the texture turns as the colour does, never in one frame.
      const wait = byX ? field.waitK : 0;
      // A picture (not the Soft texture of a pattern): the picture's colour under the field's light (`shadeAt`).
      picture = !soft && field.hasImage;
      if (picture) field.flat = true;
      if (smooth) {
        const cw = (w >> 1) + 2;
        const ch = (h >> 1) + 2;
        if (coarse.length < cw * ch * 3) coarse = new Float32Array(cw * ch * 3);
        let k = 0;
        for (let j = 0; j < ch; j++) {
          const py = (2 * j + 0.5) / h;
          if (field.aboveBand(py)) {
            // The session's band in its taller canvas: rows above it are ground, never evaluated.
            for (let i = 0; i < cw; i++, k += 3) {
              coarse[k] = r0;
              coarse[k + 1] = g0;
              coarse[k + 2] = b0;
            }
            continue;
          }
          for (let i = 0; i < cw; i++, k += 3) {
            shadeAt(field, ((2 * i + 0.5) / w) * aspect, py, c);
            coarse[k] = c[0];
            coarse[k + 1] = c[1];
            coarse[k + 2] = c[2];
          }
        }
        coarseW = cw;
      }
      // A still picture whose bloom alone moved: the rows the bloom touches, the rest stands as drawn.
      const span = !smooth && whole && field.hasImage ? field.bloomSpan : null;
      // The bloom under a short conversation is the field's own cells, not the column's tone.
      const bloomRows = byX ? field.bloomRows() : null;
      const ya = span ? Math.max(0, Math.floor(span[0] * h) - 1) : 0;
      const yb = span ? Math.min(h - 1, Math.ceil(span[1] * h) + 1) : h - 1;
      let o = ya * w * 4;
      for (let y = ya; y <= yb; y++) {
        const py = (y + 0.5) / h;
        const brow = (y & 7) * 8;
        const rowLv = look.full ? levels : field.bandLevels(py, levels);
        const [xa, xb] = smooth ? FULL_ROW : litColumns(field, py, aspect, w, sp);
        const row0 = (y >> 1) * coarseW * 3;
        const row1 = row0 + coarseW * 3;
        const fy = (y & 1) * 0.5;
        const bloomRow = bloomRows !== null && py >= bloomRows[0] && py <= bloomRows[1];
        const footK = byX ? field.footCrisp(py) : 0;
        for (let x = 0; x < w; x++, o += 4) {
          if (x < xa || x > xb) {
            data[o] = R0;
            data[o + 1] = G0;
            data[o + 2] = B0;
            data[o + 3] = 255;
            continue;
          }
          let r: number;
          let g: number;
          let b: number;
          if (smooth) {
            const a = row0 + (x >> 1) * 3;
            const d = row1 + (x >> 1) * 3;
            if (x & 1) {
              // Halfway between two coarse columns.
              const t0 = (coarse[a] + coarse[a + 3]) * 0.5;
              const t1 = (coarse[a + 1] + coarse[a + 4]) * 0.5;
              const t2 = (coarse[a + 2] + coarse[a + 5]) * 0.5;
              r = t0 + ((coarse[d] + coarse[d + 3]) * 0.5 - t0) * fy;
              g = t1 + ((coarse[d + 1] + coarse[d + 4]) * 0.5 - t1) * fy;
              b = t2 + ((coarse[d + 2] + coarse[d + 5]) * 0.5 - t2) * fy;
            } else {
              r = coarse[a] + (coarse[d] - coarse[a]) * fy;
              g = coarse[a + 1] + (coarse[d + 1] - coarse[a + 1]) * fy;
              b = coarse[a + 2] + (coarse[d + 2] - coarse[a + 2]) * fy;
            }
          } else {
            shadeAt(field, ((x + 0.5) / w) * aspect, py, c);
            r = c[0];
            g = c[1];
            b = c[2];
          }
          // Dither the light above the ground colour, so unlit cells are exactly the stage colour.
          // The cell's brightness is quantized, not each channel on its own, so a cell keeps its
          // hue at every level instead of scattering off-colour specks through dark areas.
          // A picture's colour may lie under the ground in a channel (a tint's dark end, ClipColor): kept signed, so
          // a lit cell keeps the picture's hue; clipped at the ground, a tinted picture lost a quarter of its chroma.
          const lr = r > r0 || picture ? r - r0 : 0;
          const lg = g > g0 || picture ? g - g0 : 0;
          const lb = b > b0 || picture ? b - b0 : 0;
          const m = lr > lg ? (lr > lb ? lr : lb) : lg > lb ? lg : lb;
          if (m < 0.002) {
            data[o] = R0;
            data[o + 1] = G0;
            data[o + 2] = B0;
            data[o + 3] = 255;
            continue;
          }
          if (soft) {
            // Unbroken light reads brighter than the same light dithered: held a little lower.
            const n = BAYER[brow + (x & 7)] * 1.5;
            data[o] = R0 + lr * 204 + n;
            data[o + 1] = G0 + lg * 204 + n;
            data[o + 2] = B0 + lb * 204 + n;
            data[o + 3] = 255;
            continue;
          }
          // Light above the ground is never negative, so truncation is the floor.
          let lv = bloomRow ? field.bloomLevels(((x + 0.5) / w) * aspect, py, tones[x], levels) : byX ? tones[x] + (levels - tones[x]) * footK : rowLv;
          // Faint light in finer steps (FAINT_STEPS): the same mean, a dim weave in place of a checker of holes.
          if (byX) {
            // ditherSteps, its common case written out (no wait): this loop runs for every cell of the stage.
            if (wait > 0) lv = ditherSteps(lv, m, tones[x], levels, wait);
            else {
              const st = m * lv;
              if (st < FAINT_STEPS) lv *= 2 - st * FAINT_INV;
            }
          }
          const s = m * lv;
          const n = BAYER[brow + (x & 7)] + 0.5;
          const inv = 255 / s;
          let q = ((s + n) | 0) * inv;
          if (pic) {
            // A picture is dithered between two neighbouring levels of each cell's own colour, the levels even in the
            // square root of the light (IMAGE_LEVELS of them): dense where the picture is dark, so a dark sky is dark
            // cells a little apart, never lit dots over ink, which is the field's look and lost the picture (round 13;
            // even steps of the full light lit a dark region's cells a whole eighth of the light at a time).
            const g = Math.sqrt(m) * lv;
            const k0 = g | 0;
            let lo = (k0 * k0) / (lv * lv);
            let hi = ((k0 + 1) * (k0 + 1)) / (lv * lv);
            // Steps even in the square root widen toward the light: in a bright region (the owner's moon, r21b, which
            // dithers between 25/64 and 36/64) the cells stood as a checker a third brighter than their neighbours. A
            // step wider than PICTURE_WIDE of an even share of the light (1/lv) is taken in two halves (`pictureStep`), the
            // same mean light; the darker steps, where the picture's dither is, keep theirs.
            if (2 * k0 + 1 > PICTURE_WIDE * lv) {
              const mid = (lo + hi) * 0.5;
              if (m < mid) hi = mid;
              else lo = mid;
            }
            q = ((n < (m - lo) / (hi - lo) ? hi : lo) * 255) / m;
            // A picture's dither gives way to its tone (the column's GROUND_IMAGE_LEVELS) across the reading column's
            // feather and in its darkest light: each cell's step eases from the dither's toward the tone's, so the
            // cells fade into the tone evenly and the light stays the light. Choosing cells for dither or tone by an
            // ordered pattern biased it: on the same 8 x 8 grid as the threshold, the chosen cells round down more
            // often, a dark band down the feather.
            const share = (s <= DOT_A ? 0 : s >= DOT_B ? 1 : (s - DOT_A) * DOT_K) * (picX ? tones[x] : 1);
            if (share < 1) {
              // The same light in the tone's steps (a picture's `lv` is IMAGE_LEVELS): no second division. A chat's
              // picture (Look.imageTone) has finer tone: at 32 levels the column was a regular dot screen of steps
              // 8 / 255 apart behind the text.
              const qt = toneK === TONE_K ? ((s * TONE_K + n) | 0) * inv * TONE_INV : (((s * toneK + n) | 0) * inv) / toneK;
              q = qt + (q - qt) * share;
            }
          }
          data[o] = R0 + lr * q;
          data[o + 1] = G0 + lg * q;
          data[o + 2] = B0 + lb * q;
          data[o + 3] = 255;
        }
      }
      if (picture) field.flat = false;
      picture = false;
      const y0 = span ? ya : 0;
      const n = span ? yb - ya + 1 : h;
      if (k > 1 && small && sctx) {
        if (n > 0) {
          sctx.putImageData(image, 0, 0, 0, y0, w, n);
          // Set on every draw: a canvas's state resets with its size.
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(small, 0, y0, w, n, 0, y0 * k, w * k, n * k);
        }
      } else if (!span) ctx.putImageData(image, 0, 0);
      else if (n > 0) ctx.putImageData(image, 0, 0, 0, ya, w, n);
      whole = true;
      return true;
    },
  };
}

/** Light level that maps to the last glyph of the ramp (broad fields; tubes peak at 1). */
const GLYPH_PEAK = 1.3;
/** A full-bleed backdrop is capped near 0.6, so its glyph ramp tops out there. */
const GLYPH_PEAK_FULL = 0.75;
/** Strength of the soft halo drawn under the characters. */
const GLOW = 0.16;

/** A broad field on every other cell (colour and level), interpolated back: a quarter of the evaluations. */
class Coarse {
  private buf = new Float32Array(0);
  private w = 0;

  fill(field: Field, cols: number, rows: number, aspect: number, c: Float32Array) {
    const cw = (cols >> 1) + 2;
    const ch = (rows >> 1) + 2;
    if (this.buf.length < cw * ch * 4) this.buf = new Float32Array(cw * ch * 4);
    const buf = this.buf;
    let k = 0;
    for (let j = 0; j < ch; j++) {
      const py = (2 * j + 0.5) / rows;
      for (let i = 0; i < cw; i++, k += 4) {
        field.shade(((2 * i + 0.5) / cols) * aspect, py, c);
        buf[k] = c[0];
        buf[k + 1] = c[1];
        buf[k + 2] = c[2];
        buf[k + 3] = c[3];
      }
    }
    this.w = cw;
  }

  at(x: number, y: number, out: Float32Array) {
    const buf = this.buf;
    const a = ((y >> 1) * this.w + (x >> 1)) * 4;
    const d = a + this.w * 4;
    const fy = (y & 1) * 0.5;
    const fx = (x & 1) * 0.5;
    for (let j = 0; j < 4; j++) {
      const top = buf[a + j] + (buf[a + 4 + j] - buf[a + j]) * fx;
      const bot = buf[d + j] + (buf[d + 4 + j] - buf[d + j]) * fx;
      out[j] = top + (bot - top) * fy;
    }
  }
}

/** A ramp of white dots, area proportional to the level, one `g`-px cell each, side by side (like the glyph atlas). */
function dotAtlas(g: number): Source | null {
  const c = scratch(g * RAMP.length, g);
  const ctx = context(c);
  if (!ctx) return null;
  ctx.fillStyle = '#fff';
  const top = RAMP.length - 1;
  for (let i = 1; i <= top; i++) {
    const r = Math.max(0.6, g * 0.5 * 0.96 * Math.sqrt(i / top));
    ctx.beginPath();
    ctx.arc(i * g + g / 2, g / 2, r, 0, Math.PI * 2);
    ctx.fill();
  }
  return c;
}

/** Characters (`ascii`, atlas from the host) or dots (`halftone`, atlas drawn here). */
function asciiRenderer(el: Surface, kind: 'ascii' | 'halftone' = 'ascii'): Renderer | null {
  const ctx = context(el);
  const tint = scratch(2, 2);
  const tctx = context(tint);
  const mask = scratch(2, 2);
  const mctx = context(mask);
  if (!ctx || !tctx || !mctx) return null;
  const dots = kind === 'halftone';
  // Dots carry brightness in their size; a fainter halo keeps them crisp.
  const glow = dots ? 0.07 : GLOW;
  let cols = 0;
  let rows = 0;
  let gw = 0;
  let gh = 0;
  let image: ImageData | null = null;
  let atlas: Source | null = null;
  /** The glyph each cell of the mask holds; 255 forces a redraw. */
  let held = new Uint8Array(0);
  const coarse = new Coarse();
  const c = new Float32Array(4);
  const sp = new Float32Array(2);
  /** A chat's ground: how far each column of glyphs stands inside the reading column (Field.inColumn). */
  let inside = new Float32Array(0);

  return {
    setAtlas(next) {
      if (dots) return;
      atlas = next;
      held.fill(255);
    },
    resize(m) {
      const L = dots ? halftoneLayout(m.width, m.height, m.dpr, m.cell) : asciiLayout(m.width, m.height, m.dpr, m.cell);
      if (L.cols === cols && L.rows === rows && L.gw === gw && L.gh === gh) return;
      if (dots) {
        atlas = dotAtlas(L.gw);
        held.fill(255);
      }
      ({ cols, rows, gw, gh } = L);
      el.width = cols * gw;
      el.height = rows * gh;
      mask.width = cols * gw;
      mask.height = rows * gh;
      tint.width = cols;
      tint.height = rows;
      image = tctx.createImageData(cols, rows);
      held = new Uint8Array(cols * rows).fill(255);
    },
    draw(field, look, now) {
      if (!image || !atlas) return false;
      const aspect = dots ? cols / rows : (cols * GLYPH_W) / (rows * GLYPH_H);
      field.step(look, now, aspect);
      const lut = field.lut;
      const r0 = lut[0];
      const g0 = lut[1];
      const b0 = lut[2];
      const data = image.data;
      const top = RAMP.length - 1;
      // Tubes and tiles are crisp lines and edges of light; they lean on the dense glyphs to read.
      const tubes = look.variant === 'tubes' || look.variant === 'tiles';
      const full = look.full;
      const peak = full ? GLYPH_PEAK_FULL : GLYPH_PEAK;
      const W = cols * gw;
      const H = rows * gh;

      // The broad variants are evaluated on every other glyph and interpolated (see the dither renderer).
      const smooth = !tubes && (!field.hasImage || field.overlaying);
      field.cellRows = rows;
      if (smooth) coarse.fill(field, cols, rows, aspect, c);
      // Behind a chat's reading column a glyph's ink is its own light (glyphLift), crisp again deep in the foot.
      const ground = full && !!look.column && !field.hasImage;
      if (ground) {
        if (inside.length < cols) inside = new Float32Array(cols);
        for (let x = 0; x < cols; x++) inside[x] = field.inColumn(((x + 0.5) / cols) * aspect);
      }

      // 1. Glyph masks: only cells whose glyph changed since the last frame are touched.
      let o = 0;
      let i = 0;
      for (let y = 0; y < rows; y++) {
        const py = (y + 0.5) / rows;
        const brow = (y & 7) * 8;
        const dy = y * gh;
        const [xa, xb] = litColumns(field, py, aspect, cols, sp);
        const open = ground ? 1 - field.footCrisp(py) : 0;
        for (let x = 0; x < cols; x++, o += 4, i++) {
          let gi = 0;
          if (x >= xa && x <= xb) {
            if (smooth) coarse.at(x, y, c);
            else field.shade(((x + 0.5) / cols) * aspect, py, c);
            const v = c[3] > 1 ? 1 : c[3];
            if (v > 0) {
              // Ordered dither between neighbouring glyphs, so the ramp shades smoothly. Tubes are thin
              // lines of light and lean on the dense glyphs to read; the broad fields keep the densest
              // glyphs for their headroom past 1, so bright areas stay a weave instead of a wall of @.
              let gf: number;
              if (tubes) gf = Math.sqrt(v) * top + BAYER[brow + (x & 7)] * 0.9 + 0.5;
              else {
                const level = c[3] >= peak ? 1 : c[3] / peak;
                gf = level * Math.sqrt(level) * top + BAYER[brow + (x & 7)] * 0.9 + 0.5;
              }
              gi = Math.floor(gf);
              // Hysteresis: a cell keeps its glyph until the light has clearly moved on, so slow drift
              // and breathing do not flip glyphs back and forth (each flip is a blit).
              const h = held[i];
              if (h !== 255 && h !== gi && h > 0 && gf > h - 0.15 && gf < h + 1.15) gi = h;
              if (gi > top) gi = top;
              // The light above the ground, keeping its hue and lifted so dim cells still read.
              const lr = c[0] > r0 ? c[0] - r0 : 0;
              const lg = c[1] > g0 ? c[1] - g0 : 0;
              const lb = c[2] > b0 ? c[2] - b0 : 0;
              const m = lr > lg ? (lr > lb ? lr : lb) : lg > lb ? lg : lb;
              if (gi < 0 || m < 0.004) gi = 0;
              else {
                // A full-bleed backdrop is lifted less: characters stay a texture of light, not a wall of type.
                const lift = glyphLift(v, m, full, ground ? inside[x] * open : 0) * 255;
                data[o] = lr * lift;
                data[o + 1] = lg * lift;
                data[o + 2] = lb * lift;
              }
            }
          }
          data[o + 3] = gi > 0 ? 255 : 0;
          if (held[i] !== gi) {
            held[i] = gi;
            mctx.clearRect(x * gw, dy, gw, gh);
            if (gi > 0) mctx.drawImage(atlas, gi * gw, 0, gw, gh, x * gw, dy, gw, gh);
          }
        }
      }
      tctx.putImageData(image, 0, 0);

      // 2. Colour the masks: one cell-sized pixel per glyph, scaled up hard.
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'copy';
      ctx.drawImage(mask, 0, 0);
      ctx.globalCompositeOperation = 'source-in';
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(tint, 0, 0, W, H);
      // 3. A soft halo under the characters: the same colours scaled up smoothly.
      ctx.globalCompositeOperation = 'destination-over';
      ctx.imageSmoothingEnabled = true;
      ctx.globalAlpha = glow;
      ctx.drawImage(tint, 0, 0, W, H);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      // The ground is the host's background (every palette's shadow stop is --sheet).
      return true;
    },
  };
}

/** Cells of the soft image's light mask (CSS px); the mask is scaled up smoothly. */
const SOFT_MASK_CELL = 12;

/**
 * The image itself, cover-fitted and dimmed: drawn from a cached copy (recoloured once for a
 * palette or mono), drifting very slightly and leaning with the pointer, under a light mask
 * from the field (gain, hollow, spot, pulses) that is ordered-dithered before it is scaled up.
 */
function softImageRenderer(el: Surface): Renderer | null {
  const ctx = context(el);
  const mask = scratch(2, 2);
  const mctx = context(mask);
  if (!ctx || !mctx) return null;
  let w = 0;
  let h = 0;
  let mw = 0;
  let mh = 0;
  let src: ImageSource | null = null;
  let cache: Surface | null = null;
  let cacheKey = '';
  let mimg: ImageData | null = null;
  const c = new Float32Array(4);

  /** The image at stage size with a little overscan for drift, recoloured unless it keeps its own colours. */
  function prepare(look: Look, field: Field) {
    if (!src) return null;
    const own = !!look.imageColour;
    const key = `${w}x${h}/${own ? 'own' : `${field.lut[600]},${field.lut[601]},${field.lut[602]}`}`;
    if (cache && key === cacheKey) return cache;
    const cw = Math.round(w * 1.06);
    const ch = Math.round(h * 1.06);
    const out = scratch(cw, ch);
    const o = context(out);
    if (!o) return null;
    const k = Math.max(cw / src.width, ch / src.height);
    o.imageSmoothingQuality = 'high';
    o.drawImage(src, (cw - src.width * k) / 2, (ch - src.height * k) / 2, src.width * k, src.height * k);
    if (!own) {
      // Keep the image's light, take the palette's colour: the light stop's hue over its luminosity.
      const L = field.lut;
      o.globalCompositeOperation = 'color';
      o.fillStyle = `rgb(${Math.round(L[600] * 255)} ${Math.round(L[601] * 255)} ${Math.round(L[602] * 255)})`;
      o.fillRect(0, 0, cw, ch);
      o.globalCompositeOperation = 'source-over';
    }
    cache = out;
    cacheKey = key;
    return out;
  }

  return {
    setImage(next) {
      src = next;
      cache = null;
      cacheKey = '';
    },
    resize(m) {
      const L = softImageLayout(m.width, m.height, m.dpr);
      const nmw = Math.max(2, Math.ceil(m.width / SOFT_MASK_CELL));
      const nmh = Math.max(2, Math.ceil(m.height / SOFT_MASK_CELL));
      if (L.w === w && L.h === h && nmw === mw && nmh === mh) return;
      w = L.w;
      h = L.h;
      el.width = w;
      el.height = h;
      mw = nmw;
      mh = nmh;
      mask.width = mw;
      mask.height = mh;
      mimg = mctx.createImageData(mw, mh);
      cache = null;
    },
    draw(field, look, now) {
      if (!src || !mimg || !w) return false;
      const aspect = w / h;
      field.step(look, now, aspect);
      const img = prepare(look, field);
      if (!img) return false;
      // The light mask: the field's level per cell (an even, bright image gives the strength the
      // gain, hollow and spot leave), dithered so its gradient does not band.
      const d = mimg.data;
      let o = 0;
      field.cellRows = mh;
      for (let y = 0; y < mh; y++) {
        const py = (y + 0.5) / mh;
        const brow = (y & 7) * 8;
        for (let x = 0; x < mw; x++, o += 4) {
          field.shade(((x + 0.5) / mw) * aspect, py, c);
          const a = Math.min(1, c[3] * 1.25) * 255 + BAYER[brow + (x & 7)] * 6;
          d[o] = d[o + 1] = d[o + 2] = 255;
          d[o + 3] = a < 0 ? 0 : a > 255 ? 255 : a;
        }
      }
      mctx.putImageData(mimg, 0, 0);
      // The picture, drifting a hair and leaning with the pointer (the field's own parallax).
      const t = field.clockNow;
      const [lx, ly] = field.parallax;
      const ox = (img.width - w) / 2;
      const oy = (img.height - h) / 2;
      const dx = -ox + Math.sin(t * 0.021) * ox * 0.5 - lx * ox * 6;
      const dy = -oy + Math.cos(t * 0.017) * oy * 0.5 - ly * oy * 6;
      ctx.globalCompositeOperation = 'copy';
      ctx.globalAlpha = 1;
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(img, dx, dy);
      ctx.globalCompositeOperation = 'destination-in';
      ctx.drawImage(mask, 0, 0, w, h);
      ctx.globalCompositeOperation = 'source-over';
      return true;
    },
  };
}

// ── engine: the clock and frame loop, wherever it runs ──

/** Frame interval in ms: ~16 fps for dither cells; glyphs cost a blit per change and a full-size composite, so ~9 fps. */
const FRAME_MS: Record<DitherTexture, number> = { dither: 60, ascii: 110, halftone: 90, soft: 60 };
/** The soft image redraws a stage-sized picture each frame; it moves so slowly that ~12 fps is plenty. */
const SOFT_IMAGE_MS = 84;

/** The renderer of a texture (exported for tests/backdrop-fx.test.ts, which runs it on a fake canvas). */
export function makeRenderer(surface: Surface, texture: DitherTexture, image: boolean): Renderer | null {
  if (texture === 'ascii' || texture === 'halftone') return asciiRenderer(surface, texture);
  if (texture === 'soft' && image) return softImageRenderer(surface);
  return ditherRenderer(surface, texture === 'soft');
}

/** Frame interval while a beat is travelling, per quality level (a beat at full quality draws at ~36 fps). */
const BEAT_FRAME_MS = [28, 44, Infinity, Infinity, Infinity];

/**
 * Adaptive quality. A busy machine is the normal case, so the field watches whether it keeps up
 * and steps down on its own: 0 full, 1 the effects shed (beats lose their bending and echo, no
 * pointer light, beats draw slower), 2 a lower frame rate, 3 also coarser cells (the host re-sizes
 * the stage with QUALITY_CELL), 4 a still frame. It steps back up after a quiet spell.
 *
 * Signals, judged once a second: the field's own frame cost against its interval, how late its
 * timer fires (a late timer means the CPU is contended, wherever the engine runs), and the main
 * thread's load as reported by the host (ms of long animation frames per second, setPressure).
 * Three stressed seconds in a row step down; `quietNeed` quiet ms step up. Bouncing straight back
 * down after a step up doubles `quietNeed` (up to a minute), so a busy machine does not flicker
 * between levels. At level 4 nothing is drawn; a cheap 1 s probe timer keeps judging.
 *
 * Rest: once nothing moves (the drift has eased to a standstill under `setRest`, or a waiting
 * field's speed is 0, and no beat or light is easing) the loop stops entirely: no timer, no frame.
 * Any change (a look, the pointer, a beat, waking) starts it again.
 */
export const QUALITY_INTERVAL = [1, 1, 1.6, 2.4, 2.4];
export const QUALITY_CELL = [1, 1, 1, 1.5, 1.5];
export const MAX_QUALITY = 4;
const STRESS_LATE_MS = 40;
const STRESS_COST = 0.4;
const STRESS_MAIN_MS = 200;
const QUIET_MS = 8000;
/** Stressed seconds in a row before a step down (Windows timers alone are ~16 ms coarse). */
const STRESS_WINDOWS = 3;
const QUIET_MAX_MS = 64_000;
const BOUNCE_MS = 15_000;
const PROBE_MS = 1000;

export interface EngineEvents {
  /** After a frame was drawn: `first` once, and a smoothed frame cost every ~20 frames. */
  frame(first: boolean, ms: number | null): void;
  /** The quality level changed (0 full .. MAX_QUALITY still). */
  quality?(level: number): void;
}

export class FieldEngine {
  private readonly field: Field;
  private renderer: Renderer;
  private texture: DitherTexture;
  private image: ImageSource | null = null;
  private metrics: Metrics | null = null;
  private atlas: Source | null = null;
  private look: Look;
  private running = false;
  private animate = false;
  /** The host says the field is visible (uncovered, in the foreground), whether or not it moves. */
  private visible = false;
  /** One draw for a stale picture in a field that is not drawing (see `restageLater`). */
  private restage: ReturnType<typeof setTimeout> | 0 = 0;
  /** The loop stopped because nothing moved (see `wake`). */
  private halted = false;
  /** A frozen clock (development frame sheets), or null. */
  private fixed: number | null = null;
  private timer: ReturnType<typeof setTimeout> | 0 = 0;
  private settlesLeft = 0;
  private settle: ReturnType<typeof setInterval> | 0 = 0;
  private drawn = false;
  /** The last 20 frame costs; their median is reported, so one stall on a busy machine does not skew it. */
  private readonly costs = new Float32Array(20);
  private count = 0;
  private interval: number;
  // ── governor ──
  private quality = 0;
  /** When the pending timer was due, to measure how late it fired. */
  private due = 0;
  private winStart = 0;
  private winN = 0;
  private winLate = 0;
  private winCost = 0;
  private stressed = 0;
  private quietSince = 0;
  private quietNeed = QUIET_MS;
  private lastUp = -Infinity;
  /** Main-thread load from the host: ms of long frames in the last second. */
  private mainLoad = 0;

  static create(surface: Surface, texture: DitherTexture, look: Look, events: EngineEvents): FieldEngine | null {
    const r = makeRenderer(surface, texture, false);
    return r ? new FieldEngine(surface, r, texture, look, events) : null;
  }

  private constructor(
    private readonly surface: Surface,
    renderer: Renderer,
    texture: DitherTexture,
    look: Look,
    private readonly events: EngineEvents,
  ) {
    this.renderer = renderer;
    this.texture = texture;
    this.look = look;
    this.field = new Field(look);
    this.interval = FRAME_MS[texture];
  }

  /** New size, and for glyphs the atlas drawn for it (sent whenever the glyph cell changes). */
  resize(m: Metrics, atlas?: Source) {
    this.metrics = m;
    if (atlas) this.atlas = atlas;
    this.renderer.resize(m);
    if (atlas) this.renderer.setAtlas?.(atlas);
    this.draw();
    // A resize at rest draws once; a picture whose new shape waits for its sample needs the loop again.
    if (this.field.stalePicture) this.wake();
  }

  /**
   * Another texture on the same canvas (the host re-sizes the element and, for glyphs, sends a
   * new atlas). The clock, eased look and governor carry on.
   */
  setTexture(texture: DitherTexture) {
    if (texture === this.texture) return;
    this.texture = texture;
    this.rebuild();
  }

  /** An image in place of the pattern (null: back to the pattern). */
  setImage(image: ImageSource | null) {
    if (image === this.image) return;
    const was = this.softImage;
    this.image = image;
    this.applyImage();
    if (this.softImage !== was) this.rebuild();
    else {
      this.renderer.setImage?.(image);
      this.draw();
    }
  }

  private get softImage() {
    return this.texture === 'soft' && this.image != null;
  }

  /** The soft image draws the picture itself, under a mask of even light; every other texture samples it. */
  private applyImage() {
    const soft = this.softImage;
    this.field.flat = soft;
    this.field.setImage(soft ? null : this.image);
  }

  private rebuild() {
    const r = makeRenderer(this.surface, this.texture, this.image != null);
    if (!r) return;
    this.renderer = r;
    this.interval = this.softImage ? SOFT_IMAGE_MS : FRAME_MS[this.texture];
    this.applyImage();
    r.setImage?.(this.image);
    if (this.metrics) r.resize(this.metrics);
    if (this.atlas) r.setAtlas?.(this.atlas);
    this.draw();
  }

  setLook(look: Look) {
    this.look = { ...look, pointer: this.look.pointer };
    if (this.animate && this.running && this.quality < MAX_QUALITY) return this.wake();
    // Still mode: run a short burst so the change eases in.
    this.settlesLeft = 15;
    if (this.settle) return;
    this.settle = setInterval(() => {
      this.draw();
      if (--this.settlesLeft === 0 && this.settle) {
        clearInterval(this.settle);
        this.settle = 0;
      }
    }, 70);
  }

  setPointer(p: [number, number] | null) {
    this.look.pointer = p;
    this.wake();
  }

  /** Main-thread load reported by the host: ms spent in long frames during the last second. */
  setPressure(ms: number) {
    this.mainLoad = ms;
  }

  /** A beat from (nx, ny), each 0..1 across the field. Ignored unless the field is moving. */
  beat(kind: FieldBeat, nx: number, ny: number, strength: number) {
    if (!this.animate || !this.running || this.quality >= MAX_QUALITY) return;
    this.field.beat(kind, nx, ny, strength, this.now());
    // Start on the next frame instead of waiting out the current interval.
    this.halted = false;
    this.schedule(0);
  }

  /** Rest (no input and no running turn for a while): the drift eases to a still frame and the loop stops. */
  setRest(rest: boolean) {
    this.field.setRest(rest);
    if (!rest) this.wake();
  }

  /** `animate`: the field moves at all. `running`: the host says it is visible, uncovered and in the foreground. */
  setState(animate: boolean, running: boolean) {
    this.animate = animate;
    this.visible = running;
    const on = animate && running;
    if (on !== this.running) {
      this.running = on;
      this.halted = false;
      this.resetWindow();
      if (on) this.schedule(0);
      else this.stop();
    }
    this.restageLater();
  }

  /**
   * A picture whose new shape waits for its sample (`Field.stalePicture`: it is sampled at most every
   * IMAGE_RESAMPLE_MS) in a field that is not drawing (reduced motion, a still picture) but is visible:
   * one draw when the sample is due, so the old sample does not stay stretched over the stage until
   * something else draws. No loop: once it is sampled nothing is left at rest. A running field draws
   * on by itself until it is sampled (`Field.still`).
   */
  private restageLater() {
    if (this.restage) clearTimeout(this.restage);
    this.restage = 0;
    if (this.running || !this.visible || this.fixed != null || !this.field.stalePicture) return;
    this.restage = setTimeout(() => {
      this.restage = 0;
      this.draw();
    }, Math.min(1000, this.field.resampleIn(this.now())) + 1);
  }

  /** Starts drawing again after the loop stopped because nothing moved. */
  private wake() {
    if (!this.halted || !this.running) return;
    this.halted = false;
    this.resetWindow();
    this.schedule(0);
  }

  /**
   * Development only (frame sheets): `advance` freezes the field's clock (at the current time the
   * first call) and moves it on by that many ms, drawing one frame; null lets it run again.
   */
  clock(advance: number | null) {
    if (advance == null) {
      if (this.fixed == null) return;
      this.fixed = null;
      this.halted = false;
      if (this.running) this.schedule(0);
      return;
    }
    if (this.fixed == null) this.fixed = performance.now();
    this.fixed += advance;
    this.stop();
    this.draw();
  }

  private now() {
    return this.fixed ?? performance.now();
  }

  dispose() {
    this.running = false;
    this.visible = false;
    this.stop();
    if (this.settle) clearInterval(this.settle);
    this.settle = 0;
    this.restageLater();
  }

  private stop() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = 0;
  }

  private schedule(wait: number) {
    this.stop();
    if (this.fixed != null) return;
    this.due = performance.now() + wait;
    this.timer = setTimeout(this.quality >= MAX_QUALITY ? this.probe : this.tick, wait);
  }

  private tick = () => {
    this.timer = 0;
    if (!this.running) return;
    const t0 = performance.now();
    const late = t0 - this.due;
    this.draw();
    const cost = performance.now() - t0;
    // A slow drift needs fewer frames to look just as smooth (beats still draw at their own rate below).
    const slow = this.look.speed < 0.75 ? 1.35 : 1;
    // Light moving over a still image: the picture holds the eye, so fewer frames read as smooth
    // and the frame budget stays that of the pattern alone.
    const base = this.interval * QUALITY_INTERVAL[this.quality] * slow * (this.field.overlaying ? 1.5 : 1);
    this.judge(late, cost, base);
    if (!this.running) return;
    // Nothing moves any more (rest, or a waiting field that has stilled): stop until something changes.
    if (this.field.still && this.quality < MAX_QUALITY) {
      this.halted = true;
      return;
    }
    // While a beat travels the field draws faster, so the front moves smoothly.
    const interval = this.field.pulsing ? Math.min(base, BEAT_FRAME_MS[this.quality]) : base;
    this.schedule(this.quality >= MAX_QUALITY ? PROBE_MS : Math.max(4, interval - cost));
  };

  /** Level 3: nothing is drawn; a timer only checks whether the machine is quiet again. */
  private probe = () => {
    this.timer = 0;
    if (!this.running) return;
    this.judge(performance.now() - this.due, 0, Infinity);
    if (!this.running) return;
    this.schedule(this.quality >= MAX_QUALITY ? PROBE_MS : 0);
  };

  private resetWindow() {
    const now = performance.now();
    this.winStart = now;
    this.winN = this.winLate = this.winCost = 0;
    this.stressed = 0;
    this.quietSince = now;
  }

  private judge(late: number, cost: number, interval: number) {
    this.winN++;
    this.winLate += late > 0 ? late : 0;
    this.winCost += cost;
    const now = performance.now();
    if (now - this.winStart < 1000) return;
    const avgLate = this.winLate / this.winN;
    const avgCost = this.winCost / this.winN;
    this.winStart = now;
    this.winN = this.winLate = this.winCost = 0;
    const stressed = avgLate > STRESS_LATE_MS || avgCost > interval * STRESS_COST || this.mainLoad > STRESS_MAIN_MS;
    if (stressed) {
      this.quietSince = now;
      if (++this.stressed >= STRESS_WINDOWS && this.quality < MAX_QUALITY) {
        this.stressed = 0;
        // Straight back down after a step up: wait longer before the next try.
        if (now - this.lastUp < BOUNCE_MS) this.quietNeed = Math.min(this.quietNeed * 2, QUIET_MAX_MS);
        this.setQuality(this.quality + 1);
      }
      return;
    }
    this.stressed = 0;
    if (now - this.lastUp > 60_000) this.quietNeed = QUIET_MS;
    if (this.quality > 0 && now - this.quietSince >= this.quietNeed) {
      this.lastUp = now;
      this.quietSince = now;
      this.setQuality(this.quality - 1);
    }
  }

  private setQuality(q: number) {
    if (q === this.quality) return;
    this.quality = q;
    this.field.lite = q >= 1;
    this.events.quality?.(q);
  }

  private draw() {
    const t0 = performance.now();
    this.field.glyphs = this.texture === 'ascii' || this.texture === 'halftone';
    if (!this.renderer.draw(this.field, this.look, this.now())) return;
    // A picture left stale by this draw in a field that is not drawing gets its one draw when the sample is due.
    if (!this.running && (this.restage || this.field.stalePicture)) this.restageLater();
    const d = performance.now() - t0;
    this.costs[this.count % 20] = d;
    const first = !this.drawn;
    this.drawn = true;
    if (first) this.events.frame(true, null);
    else if (++this.count % 20 === 0) this.events.frame(false, [...this.costs].sort((a, b) => a - b)[10]);
  }
}
