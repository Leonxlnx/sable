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

/** The haze: how high it rises (a share of the screen's height, at most `HAZE_MAX_UP` px) and how strong it is at the foot. */
export const HAZE_UP = 0.4;
export const HAZE_MAX_UP = 380;
/** Its strength at the bottom edge (a tint's cover of the page's ink): low, so it reads as light, never as a colour. */
export const HAZE_FULL = 0.28;

/** How high the haze rises on a screen `height` tall (CSS px). */
export const hazeRise = (height: number) => Math.min(HAZE_MAX_UP, height * HAZE_UP);

/**
 * The haze's cover at a point `up` px above the screen's bottom edge, on a screen `height` tall, `s` the
 * side factor there (`side`): fullest at the foot, thinning to nothing with no edge where it ends.
 */
export function hazeAt(up: number, height: number, s: number): number {
  const rise = hazeRise(height);
  if (s <= 0 || up >= rise) return 0;
  const k = 1 - Math.max(0, up) / rise;
  return HAZE_FULL * s * k * k * (1.6 - 0.6 * k);
}

/** How full the band gets at its fullest (its last rows, under the bar): held level there, 40% under 2.37's 0.72. */
export const BAND_FULL = 0.44;
