/**
 * The light at the foot of a screen, as numbers (2.35; calmer in r05 of the design run).
 *
 * Two layers make it. The band (ui/Field.tsx `band`) lies over the conversation near the prompt bar: the
 * conversation goes into ink there and the bar stands on lit ground. The haze (ui/Haze.tsx) lies behind the
 * conversation: a low, even tint of the agent's colour that rises a little from the foot, so the bar never
 * floats over a black void and the band has no hard top edge. Both end well inside the screen's sides
 * (`reach`): no cell or tint stands beside the words or in the margins, and the colour is level across the
 * middle (no hot core). Pure: both layers and the tests read the same numbers.
 */

/** Where the light ends short of a side: never closer to the screen's edge than this (CSS px). */
export const SIDE_CLEAR = 40;
/** How far in from the bar's own ends the light ends (the bar's ends stand on ink, as the margins do). */
export const BAR_INSET = 28;
/** The longest a side's fade may be (CSS px); on a narrow reach a third of it. */
export const SIDE_RAMP = 110;

const smooth = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/**
 * The light's reach across a screen `width` wide, as [left, right] in CSS px: under the bar (`bar`, its left
 * and right edge) less `BAR_INSET` at each end, never closer than `SIDE_CLEAR` to a side. On a tablet the bar
 * is a centred column, so the light is too (never a floor from edge to edge).
 */
export function reach(width: number, bar?: { left: number; right: number } | null): [number, number] {
  let l = SIDE_CLEAR;
  let r = width - SIDE_CLEAR;
  if (bar && bar.right > bar.left) {
    l = Math.max(l, bar.left + BAR_INSET);
    r = Math.min(r, bar.right - BAR_INSET);
  }
  if (r < l) {
    const mid = width / 2;
    return [mid, mid];
  }
  return [l, r];
}

/** How much of the light stands at `x` (CSS px), 0..1: none outside the reach, level in its middle. */
export function side(x: number, [l, r]: [number, number]): number {
  const ramp = Math.min(SIDE_RAMP, (r - l) / 3);
  if (ramp <= 0) return 0;
  return smooth((x - l) / ramp) * smooth((r - x) / ramp);
}

/**
 * r06: the light itself runs from edge to edge (the narrow reach of r05 read as a patch stamped under the
 * bar). `across` is how much of it stands at `x` on a screen `width` wide: whole across the middle, thinning
 * toward both sides to `EDGE` at the screen's very edge, with no place where it ends. The cells follow it by
 * their density, the tint by its cover; `reach` and `side` above remain a beat's bounds over the words.
 */
export const EDGE = 0.3;
/** How far the thinning takes from a side (CSS px): 38% of the width, 230 px at the most (a tablet keeps a wide level middle). */
export const acrossRamp = (width: number) => Math.min(230, width * 0.38);
export function across(x: number, width: number): number {
  const ramp = acrossRamp(width);
  if (ramp <= 0) return 0;
  const d = Math.min(x, width - x);
  return EDGE + (1 - EDGE) * smooth(d / ramp);
}
/** The tint's share across the width: gentler than the cells' (the haze is a ground, it never gathers into a pool). */
export const acrossTint = (x: number, width: number) => Math.sqrt(across(x, width));

/** The haze: how high it rises (a share of the screen's height, at most `HAZE_MAX_UP` px) and how strong it is at the foot. */
export const HAZE_UP = 0.4;
export const HAZE_MAX_UP = 380;
/** Its strength at the bottom edge (a tint's cover of the page's ink): low, so it reads as light, never as a colour. */
export const HAZE_FULL = 0.28;

/** How high the haze rises on a screen `height` tall (CSS px). */
/**
 * r07: on a wide screen (a tablet, 700 px and more) the haze stays low: there the conversation's empty ink above the
 * band read as a murky green wash, and the dithered band alone carries the colour (`HAZE_MAX_UP_WIDE`).
 */
export const HAZE_WIDE = 700;
export const HAZE_MAX_UP_WIDE = 170;
export const HAZE_MAX_UP_WIDE_LIVE = 260;
export const hazeRise = (height: number, width = 0) => Math.min(width >= HAZE_WIDE ? HAZE_MAX_UP_WIDE : HAZE_MAX_UP, height * HAZE_UP);

/**
 * The haze's cover at a point `up` px above the screen's bottom edge, on a screen `height` tall, `s` the
 * side factor there (`side`): fullest at the foot, thinning to nothing with no edge where it ends.
 */
export function hazeAt(up: number, height: number, s: number, lift = 0, width = 0): number {
  const rise = hazeRise(height, width) + lift * (hazeRiseUp(height, width) - hazeRise(height, width));
  if (s <= 0 || up >= rise) return 0;
  const k = 1 - Math.max(0, up) / rise;
  // (cook r12 tried a flatter fall while a turn runs, for light under the live line: it also lit the band's ground over
  // the bar behind the queue tray's words, tests/mobile-review-r08 #3. The working band's cells carry that light now.)
  return (HAZE_FULL + lift * (HAZE_FULL_UP - HAZE_FULL)) * s * k * k * (1.6 - 0.6 * k);
}

/**
 * While a turn runs the haze stands higher and a little fuller (`lift` 1 in `hazeAt`): to just over half the
 * screen, so with the bar's own height taken off it shows over about a third of it, low in contrast.
 */
export const HAZE_UP_SHARE = 0.56;
export const HAZE_MAX_UP_LIVE = 560;
export const HAZE_FULL_UP = 0.4;
export const hazeRiseUp = (height: number, width = 0) => Math.min(width >= HAZE_WIDE ? HAZE_MAX_UP_WIDE_LIVE : HAZE_MAX_UP_LIVE, height * HAZE_UP_SHARE);

/** How full the band gets at its fullest (its last rows, under the bar): held level there, 40% under 2.37's 0.72. */
export const BAND_FULL = 0.44;

/**
 * r06: a beat (the send's crest, the ring of a finished turn) keeps to the band under the bar. Its own sparse
 * cells used to pass over the conversation for about a second: on the device they stood on the words of the
 * answer being read, which is exactly the cell beside a line of text the field must never show.
 */
export const BEAT_OVER_WORDS = false;

/**
 * r08: the field over a sheet. Behind a sheet the screen steps far back (the scrim) and the foot's light lies
 * under the sheet itself, so the sheet floated on plain black. A low light of the screen's colour stands right
 * over the sheet's top edge and moves with it: a tint that thins upward over `SHEET_LIGHT_UP` px, and in the
 * `SHEET_CELLS_UP` px over the edge (where the shade above a sheet is whole, so no word reads there) a few of the
 * field's cells, thinning with height. Low: it is seen through no scrim, so its own strength is the whole of it.
 */
/* cook r11, part two: the tint rises higher, so the field reads over the scrim beyond the foot (it went black a
   short way over a sheet, critic r16 #1); its cells a little fuller in the strip where the shade is whole */
export const SHEET_LIGHT_UP = 340;
export const SHEET_LIGHT_FULL = 0.3;
export const SHEET_CELLS_UP = 56;
export const SHEET_CELLS_FULL = 0.2;
/** The tint's cover `up` px over the sheet's edge at `x` across a sheet `width` wide. */
export function sheetTint(up: number, x: number, width: number): number {
  if (up >= SHEET_LIGHT_UP) return 0;
  const k = 1 - Math.max(0, up) / SHEET_LIGHT_UP;
  return SHEET_LIGHT_FULL * k * k * k * acrossTint(x, width);
}
/**
 * The cells' density there (0 over `SHEET_CELLS_UP`). cook r16: none on the edge itself; they come in over the
 * `SHEET_EDGE` px over it, so the field falls off before the sheet's edge instead of being cut by it (critic r31
 * X06-mode, P04b, P05: "a hard band of dots ending exactly at its top edge"); the tint still reaches the edge.
 */
export const SHEET_EDGE = 24;
export function sheetCells(up: number, x: number, width: number): number {
  if (up >= SHEET_CELLS_UP || up <= 0) return 0;
  const k = 1 - up / SHEET_CELLS_UP;
  return SHEET_CELLS_FULL * k ** 1.5 * smooth(up / SHEET_EDGE) * across(x, width);
}
