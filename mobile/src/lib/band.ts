/**
 * The foot band's rule per cell (ui/Field.tsx `band`), as numbers: what the band draws at one cell, so the
 * tests read what the Field produces, not its source lines. Pure, and cheap enough for the Field's per-cell
 * loop (numbers in, numbers out, nothing allocated per cell).
 *
 * The band lies over the conversation near the prompt bar. From its first row (`cutRow`) down, the page's
 * ink comes in over a few rows and the conversation goes into it; under that ink the light's tint is the
 * ground the bar floats on (the underlight, or the haze's own ground where a Haze lies behind). The light's
 * own cells start `rise` px lower (`cellRow`): over the words near the bar there is ink and tint alone, and
 * only a beat's crest passes there, with its own sparse cells, as it does over the conversation above.
 */
import { BAND_FULL } from './haze';

/** The band's ink is whole for this many px over the bar's top edge (r07). */
export const INK_SOLID = 10;
/**
 * The chat's foot band (Chat.tsx): its light rises this far over the prompt bar, where the conversation goes into ink.
 * r07: the ink fades over 48 px and is whole for the last 10 (`inkRows`); the conversation's own room under its last
 * turn keeps the newest line above it (chat.css `.thread-content`).
 */
export const CHAT_BAND = { rise: 58, haze: true } as const;
/**
 * How many rows the band's ink takes to come in: its rise less `INK_SOLID`, 48 px at the most (0: a band with no
 * ink). r07: a whole line's height and more, on an ease (`bandInk`), so a line cut by the solid ink stands there at
 * a tenth or less and a line above it fades whole, never half a glyph at half strength.
 */
export function inkRows(band: { rise: number; ink?: boolean } | undefined, cell: number): number {
  if (!band || band.ink === false) return 0;
  return Math.max(1, Math.min(48, band.rise - INK_SOLID) / cell);
}

/**
 * The band's light at row `y` before its currents: nothing above `cutRow`, then from nothing at its top
 * (which wanders `top` rows down along the width) to `BAND_FULL` at the screen's foot, held level there (no hot
 * core), times the side fade `side` at that cell.
 */
export function bandLight(y: number, cutRow: number, rows: number, top: number, side: number): number {
  if (y < cutRow) return 0;
  const v = Math.max(0, y - cutRow + 1 - top) / Math.max(1, rows - cutRow);
  // r06: it comes in softly over its first third (the tint under it is its root: a steep start drew a ruled top)
  const t = Math.min(1, v / 0.34);
  return Math.min(BAND_FULL, v ** 1.25) * (t * t * (3 - 2 * t)) * side;
}

/**
 * The ink's share at row `y`: a tenth or less on the band's first row, whole after `inkRise` rows (0: no ink). r07:
 * on an ease-out, so the last 12 px over the solid ink are nine tenths ink and more: a glyph the solid ink cuts
 * shows at about a twentieth, a line higher in the fade fades whole.
 */
export function bandInk(y: number, cutRow: number, inkRise: number): number {
  if (!inkRise) return 0;
  const t = Math.min(1, Math.max(0, y - cutRow + 1) / inkRise);
  return 1 - (1 - t) ** 2.2;
}

/**
 * The underlight's cover at a cell whose light (before its currents) is `light`: the light as a soft tint of the
 * palette's deepest step under its cells, `glow` its strength, `gain` the breath and swell of the moment.
 */
export function underlight(light: number, glow: number, gain = 1): number {
  return glow ? Math.min(0.5, Math.sqrt(light) * glow * 0.5 * gain) : 0;
}

/** The ground's cover where no cell is lit (the canvas alpha, 0..1): the ink, and the underlight `under` where the ink is not whole. */
export function groundCover(ink: number, under: number): number {
  return ink + under * (1 - ink);
}

/**
 * The tint's share of the ground's colour (0: the page's ink, 1: the palette's deepest step). With no haze
 * behind (`haze` null: home) the ground is the underlight, so under the bar the dock floats on lit ground.
 * With a haze behind (a chat) the ink is the haze's own ground, so the two meet with no edge.
 */
export function groundMix(ink: number, under: number, haze: number | null): number {
  const cover = groundCover(ink, under);
  return (haze === null ? under : haze * ink + under * (1 - ink)) / Math.max(0.004, cover);
}

/**
 * A beat's own cell where the light's cells do not show (over the conversation, and the band's top above
 * `cellRow`): 0 none, else the palette's step (1 or 2). Sparse: its crest (`crest` 0..1 times the beat's
 * strength `wave`), thinned as it rises (`low`), within the band's reach (`side`), against the cell's dither
 * threshold `bay` (0..1).
 */
export function beatCell(crest: number, wave: number, low: number, side: number, bay: number): number {
  const level = crest * wave * 0.46 * low * low * 3 * side + bay - 0.5;
  return level < 0.5 ? 0 : 1 + Math.min(1, Math.floor(level - 0.5));
}

/**
 * A cell of the band (0: none, else the palette's step 1..3): from `cellRow` down the light's own, from its
 * level `level`; above it only a beat's (`beat`, from `beatCell`), so a beat's ring crosses the band whole.
 */
export function bandCell(y: number, cellRow: number, level: number, beat: number): number {
  return y < cellRow ? beat : Math.max(0, Math.min(3, Math.floor(level + 0.5)));
}

/**
 * The rows a field draws, as [from, to) ranges (the rest of the canvas is never touched): every row any light
 * reaches (`base` above 0 in some column), and with a band's ink every row from its first (`inkFrom`, -1: none)
 * down, since the ink lies across the whole width whatever the light's wandering top does. Gaps under 6 rows join.
 */
export function litRows(base: ArrayLike<number>, cols: number, rows: number, inkFrom = -1): [number, number][] {
  const lit: [number, number][] = [];
  for (let y = 0; y < rows; y++) {
    let on = inkFrom >= 0 && y >= inkFrom;
    for (let x = 0, i = y * cols; x < cols && !on; x++, i++) on = base[i] > 0;
    if (!on) continue;
    const last = lit[lit.length - 1];
    if (last && y - last[1] < 6) last[1] = y + 1;
    else lit.push([y, y + 1]);
  }
  return lit;
}

/**
 * r07 of the design run: where the band's cells may stand against the prompt bar's pane, as a share (0..1) of the
 * light's cells at a point (`px`, `py`, CSS px in the field's own box, `width` x `height`, whose bottom is the
 * screen's). The tint under them is not touched: this shapes the grain only.
 *
 * - Beside the pane (outside its left and right edge) the cells climb from its lower corners no higher than its
 *   mid height, thinning as they rise: a dotted column up a narrow margin read as a border drawn round the pane.
 *   The farther from the pane, the lower they reach (`SIDE_FALL` px out, only under it), so a tablet's wide
 *   margins fall off toward the screen's edges instead of standing as two flat-topped blocks.
 * - Under the home indicator (the last `INDICATOR_H` px, the middle of the width) at most `INDICATOR_KEEP` of the
 *   cells remain: the field's fullest cells never lie under the system's bar; the light peaks off the middle.
 * - With the keyboard up (`keyboard`) the keyboard cuts the field just under the pane: no cell under the pane's
 *   lower edge, and beside it the cells end `KB_CLEAR` px over that edge (never a strip cut flat by the keys).
 */
export const INDICATOR_H = 48;
export const INDICATOR_HALF = 92;
export const INDICATOR_KEEP = 0.55;
export const SIDE_FALL = 170;
export const KB_CLEAR = 10;
const sm = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
export type PaneBox = { left: number; right: number; top: number; bottom: number };
export function paneCells(px: number, py: number, pane: PaneBox | null, width: number, height: number, keyboard = false): number {
  let k = 1;
  if (!keyboard) {
    const up = height - py;
    const dx = Math.abs(px - width / 2) / INDICATOR_HALF;
    const low = 1 - sm((up - INDICATOR_H) / 24);
    k *= 1 - (1 - INDICATOR_KEEP) * sm(1 - dx) * low;
  }
  if (!pane || pane.right <= pane.left || pane.bottom <= pane.top) return k;
  const out = px < pane.left ? pane.left - px : px > pane.right ? px - pane.right : 0;
  const end = keyboard ? pane.bottom - KB_CLEAR : pane.bottom;
  if (out > 0) {
    const mid = (pane.top + pane.bottom) / 2;
    // how high the cells reach here: the pane's mid height beside it, its lower edge SIDE_FALL px out
    const reachTop = mid + (pane.bottom - mid) * Math.min(1, out / SIDE_FALL);
    const span = Math.max(8, pane.bottom + (keyboard ? 0 : 28) - reachTop);
    k *= sm((py - reachTop) / span);
  }
  if (keyboard) k *= 1 - sm((py - (end - 12)) / 12);
  return k;
}

/**
 * r08 of the design run: the field rises into a screen's free space. Where the conversation ends well over the
 * prompt bar (a short chat, the live line of a working one), the empty ink between its end and the bar is the
 * field's: the band's cells go on up into it, sparse, thinning with height until none is left, and the haze
 * behind carries the low light. Never over words: the cells end `FREE_GAP` px under the content's end (the end of the last turn's box, which
 * keeps 22 px of its own under its last line).
 *
 * `freeReach`: how far over the bar's top edge they reach (CSS px) with `free` px of empty ink there on a screen
 * `height` tall: the free ink less the gap, at rest a quarter of the screen at the most, while a turn runs
 * (`lift` 0..1) a third (`FREE_SHARE`). Under `FREE_MIN` px there is nothing worth lighting.
 */
export const FREE_SHARE = 1 / 3;
export const FREE_SHARE_REST = 0.25;
export const FREE_GAP = 10;
export const FREE_MIN = 20;
/** The cells' density at the bar's top edge, at rest and while a turn runs: sparse (the band under the bar is 0.44). */
export const FREE_FULL = 0.3;
export const FREE_FULL_LIVE = 0.35;
/**
 * cook r11: how fast the free cells thin as they rise (the power of what is left of the reach): at rest 2.1, a low calm
 * band; while a turn runs 1.4, so the light reaches the live line instead of fading out 200 px under it (critic r16
 * P03: a black band of 228 px between the live line and the first cells). cook r12: 1.0 while a turn runs (at 1.4 the
 * cells thinned out a hundred px short of the live line: some 300 device px of black under it, r17 P03); thin as they
 * come there, their top still reads as the band's ragged edge, never as a row. cook r12, second start: 0.7 (at 1.0 they
 * reached their floor three quarters of the way up, some 100 CSS px under the live line, r18 P03 first pass): now they
 * thin to it within the last few per cent of the reach, about 40 px under the line, and their top is still the floor's.
 */
export const FREE_FALL = 1.7;
export const FREE_FALL_LIVE = 0.7;
/** The thinnest the free cells come at rest (their density); under it none (half of it while a turn runs). */
export const FREE_FLOOR = 0.07;
export function freeReach(free: number, height: number, lift = 0): number {
  const r = Math.min(free - FREE_GAP, height * (FREE_SHARE_REST + (FREE_SHARE - FREE_SHARE_REST) * lift));
  return r < FREE_MIN ? 0 : r;
}
/**
 * A free cell `up` px over the bar's top edge (0 none, 1 the palette's deepest step, 2 its middle one, a few and
 * only low): its density falls from `FREE_FULL` at the bar to nothing at `reach`, times the grain there (`grain`,
 * about 0..1.5: the side fade and the currents), against the cell's threshold `thr` (0..1).
 */
export function freeCell(up: number, reach: number, lift: number, grain: number, thr: number): 0 | 1 | 2 {
  if (reach <= 0 || up >= reach) return 0;
  const t = Math.max(0, up) / reach;
  const d = (FREE_FULL + (FREE_FULL_LIVE - FREE_FULL) * lift) * (1 - t) ** (FREE_FALL + (FREE_FALL_LIVE - FREE_FALL) * lift) * grain;
  // cook r11, part two: no cell without neighbours. Under this density the ordered dither lit single cells on a grid,
  // a dotted rule over the bar (critic r16 P02, wide/P02); the band's top is now a ragged edge of its own grain.
  // While a turn runs the floor is half as high: the working band's thin top reaches the live line (the drift moves
  // its grain, so no rule of lone cells stands still there).
  if (d < FREE_FLOOR * (1 - 0.5 * lift)) return 0;
  return d > thr ? (thr < d * 0.06 && t < 0.2 ? 2 : 1) : 0;
}
