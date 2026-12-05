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

/** How many rows the band's ink takes to come in: over 80% of its rise, 32 px at the most (0: a band with no ink). r06: long enough that a line is readable or gone, never half a glyph. */
export function inkRows(band: { rise: number; ink?: boolean } | undefined, cell: number): number {
  if (!band || band.ink === false) return 0;
  return Math.max(1, Math.min(32, band.rise * 0.8) / cell);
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

/** The ink's share at row `y`: a tenth or less on the band's first row, whole after `inkRise` rows (0: no ink). */
export function bandInk(y: number, cutRow: number, inkRise: number): number {
  return inkRise ? Math.min(1, Math.max(0, y - cutRow + 1) / inkRise) : 0;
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
