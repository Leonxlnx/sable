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
/*
 * cook r13: the light's own cells rise `cells` px over the bar's top edge (where the ink is whole or nine tenths), so the
 * field passes behind the glass and stands a little over it, feathered (`featherGain`), never a strip under the pane or
 * a row of cells stuck on its rim. Not while the foot holds rows over the bar (the queue tray's words): Field.tsx.
 */
export const CHAT_BAND = { rise: 58, haze: true, cells: 36 } as const;
/**
 * How many rows the band's ink takes to come in: its rise less `INK_SOLID`, 48 px at the most (0: a band with no
 * ink). r07: a whole line's height and more, on an ease (`bandInk`), so a line cut by the solid ink stands there at
 * a tenth or less and a line above it fades whole, never half a glyph at half strength.
 */
export function inkRows(band: { rise: number; ink?: boolean; solid?: number; ramp?: number } | undefined, cell: number): number {
  if (!band || band.ink === false) return 0;
  return Math.max(1, Math.min(band.ramp ?? 48, band.rise - (band.solid ?? INK_SOLID)) / cell);
}
/**
 * cook r14: home's band. A list's last rows went into the band's ink over 48 px while the light's cells stood 36 px
 * over the bar, where the ink is nine tenths: a row passing there was shredded by cells, not faded (critic r24 P01,
 * X05, wide P01). Here the ink comes in over 72 px and is whole for the 44 px over the bar (`solid`), more than the
 * cells' rise: a row is ink before the first cell. (A chat keeps `CHAT_BAND`: its cells never rise over a line,
 * `rimReach`.)
 *
 * cook r15: that band faded whole rows that nothing covers (critic r27 P01, X04, X05: an unread row at half strength 60
 * to 85 px over the bar, on open ground). The fade belongs where rows meet the bar: the ink comes in over the last
 * 24 px and is whole for the 14 px over the bar, the cells rise no higher than the whole ink (12 px), so a row is
 * still ink before the first cell and a row that ends `rise` px over the bar is whole.
 */
/*
 * cook r16: its cells rise 28 px (critic r31 P01, X04, X05: at 12 they were a fringe on the pill's top edge): sparse and
 * dimmed as they rise (`rimCell`, `featherGain`), where a row is seven tenths ink and more, and still 10 px under a
 * row that ends `rise` px over the bar, which stays whole.
 */
/*
 * cook r17: its cells rise the whole 38 px, as a feather (`rimCell`, `rimOver`): none for 12 px over the pill, a low
 * crest, and in the last 10 px under a whole row less than a thirtieth of the cells lit, at a quarter of their colour.
 */
export const HOME_BAND = { rise: 38, haze: true, cells: 38, solid: 14, ramp: 24 } as const;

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
 * Where the band's cells may stand, as a share (0..1) of the light's cells at a point (`px`, `py`, CSS px in the
 * field's own box, `width` x `height`, whose bottom is the screen's). The tint under them is not touched: this shapes
 * the grain only.
 *
 * - Under the home indicator (the last `INDICATOR_H` px, the middle of the width) at most `INDICATOR_KEEP` of the
 *   cells remain: the field's fullest cells never lie under the system's bar; the light peaks off the middle.
 * - cook r13: the pane carves nothing. The light passes behind the glass as on the desktop: beside the pane, over it and
 *   with the keyboard up down to the keys (r07 kept the cells beside the pane under its mid height and none under it
 *   over the keyboard: on a tablet that was a dark box round the pane with a straight top and a one-cell column at its
 *   sides, critic r20, and a black band between the pane and the keys). `pane` is kept for the callers' shape.
 */
export const INDICATOR_H = 48;
export const INDICATOR_HALF = 92;
export const INDICATOR_KEEP = 0.55;
const sm = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
export type PaneBox = { left: number; right: number; top: number; bottom: number };
export function paneCells(px: number, py: number, _pane: PaneBox | null, width: number, height: number, keyboard = false): number {
  if (keyboard) return 1;
  const up = height - py;
  const dx = Math.abs(px - width / 2) / INDICATOR_HALF;
  const low = 1 - sm((up - INDICATOR_H) / 24);
  return 1 - (1 - INDICATOR_KEEP) * sm(1 - dx) * low;
}

/**
 * cook r13: the light's top is feathered by strength as well as by density. A cell over the bar's top edge is drawn at
 * `featherGain(t)` of its colour (the rest is the page's ink), `t` how far up the light it stands at that column (0 the
 * bar's top edge, 1 the light's top): whole at the bar, `FEATHER_LOW` at the top, on an ease. Thin cells at full
 * colour read as loose cells over black (critic r20: "a pixel histogram, not a soft light"); dimmed as they thin, the top
 * goes into the ink as light does.
 */
export const FEATHER_LOW = 0.26;
export function featherGain(t: number): number {
  return 1 - (1 - FEATHER_LOW) * sm(t);
}

/**
 * cook r13: the light's own cells over the bar (`CHAT_BAND.cells` px of them, where the band's ink is whole or nine
 * tenths): the band's light itself is under its tail there and lit none, so the field stopped at the pane's rim. A cell
 * `up` px over the bar's top edge, the rise `reach` px tall: fullest at the bar (`RIM_FULL`, the band's own fullness),
 * thinning to nothing at the top with no floor (no ragged edge: the top cells are few and `featherGain` dims them), times
 * the grain there (`grain`, about 0..1.5), against the cell's threshold `thr` (0..1). 0 none, else the palette's step.
 */
export const RIM_FULL = 0.42;
/*
 * cook r16: a ramp, not a hem (critic r31 P01, P02, X04, X05: "only a ragged fringe of single cells sits on the pane's
 * top edge, frayed trim, not light"). The cells were fullest right on the edge, with the middle step's brighter cells
 * there, and thinned within a few rows: a dense row hugging the glass. Now the density rises behind the edge: whole
 * `RIM_UNDER` px under it (`up` negative), `RIM_EDGE` of that on the edge, and over it on a shoulder that thins to
 * nothing at the reach, so the light seems to come from behind the pane. Over the edge no cell takes the middle step.
 */
export const RIM_EDGE = 0.66;
export const RIM_UNDER = 18;
/*
 * cook r17: light, not a stitched edge (critic r35 P01, X04, X05: "the seam moved up rather than went: a ruled row of
 * bright speckles 15 to 40 px above the pane, the whole width"). Round 16's shoulder was densest on the pane's edge and
 * gone within 28 px, a band of cells standing on the rim. Now nothing stands on the rim: for `RIM_CALM` px over the
 * edge there is no cell at all (the glow alone, `barGlow`), then the cells come in over the next third of the rise
 * to a low crest (`RIM_CREST` of the edge's fullness) and thin out over the rest of it to nothing at the reach, so
 * the top is a long feather (26 px on home, some 70 device px) and no row of the rise holds more than a seventh lit.
 */
export const RIM_CALM = 12;
/** Under the edge the ramp comes in over this many px (nothing on the edge itself). */
export const RIM_IN = 6;
export const RIM_CREST = 0.4;
/** The share of the crest's fullness `up` px over the edge of a rise `reach` px tall (0..1; pure). */
export function rimOver(up: number, reach: number): number {
  if (reach <= RIM_CALM || up < RIM_CALM || up >= reach) return 0;
  const u = (up - RIM_CALM) / (reach - RIM_CALM);
  return sm(u / 0.25) * (1 - u) ** 1.2;
}
/**
 * cook r17: how far of their rise the light's own cells reach at a column whose hill is `h` (`hill`, 0.4..1): never
 * under `RIM_HILL` of it more, so the feather has room over the calm everywhere (the hill alone took the reach down
 * to 15 px, 3 px of cells over the calm: a dotted line again).
 */
export const RIM_HILL = 0.6;
export function rimHill(h: number): number {
  return RIM_HILL + (1 - RIM_HILL) * h;
}
export function rimCell(up: number, reach: number, grain: number, thr: number): 0 | 1 | 2 {
  if (reach <= 0 || up >= reach) return 0;
  if (up < 0) {
    // (cook r17: and none on the edge itself: the ramp behind the pane comes in over its first `RIM_IN` px, or the
    // cells' row that stands a pixel over the glass drew a dotted line along the rim once the cells over it had gone)
    const d = RIM_FULL * (RIM_EDGE + (1 - RIM_EDGE) * sm(-up / RIM_UNDER)) * sm(-up / RIM_IN) * grain;
    return d > thr ? (thr < d * 0.05 && up <= -RIM_UNDER ? 2 : 1) : 0;
  }
  const d = RIM_FULL * RIM_CREST * rimOver(up, reach) * grain;
  return d > thr ? 1 : 0;
}

/**
 * cook r13: how high the light's own cells rise over the bar (CSS px, at most `cells`) with the content's end `end` px
 * over the bar's top edge (negative: under it; Infinity: no content followed). Never over a line: with the end over the
 * bar they stop `FREE_GAP` under it, as the free cells do, and with the end under the bar (a reader further up, or the
 * conversation's last lines for the length of a keyboard's glide: review r08 #2) there are none; the light stays beside,
 * behind and under the pane.
 */
export function rimReach(cells: number, end: number): number {
  // (as the free cells, `freeReach`: under FREE_MIN px of room nothing; a content that jumps under the bar in a keyboard's
  // first frame then finds no cell drawn just under its last line)
  const room = end - FREE_GAP;
  return room >= FREE_MIN ? Math.min(cells, room) : 0;
}

/**
 * cook r13: a glow of the palette's deepest step in the band's ink over the bar, as a share added to the ground's tint
 * `up` px over the bar's top edge (the ink's rise `rise` px): whole at the bar and behind it, gone at the ink's top. The
 * light stands over the glass as tint alone where no cell may (a reader further up a long chat: the words there go into
 * this ink), so the field never vanishes at rest. Times the ink's own share, so it meets the haze above with no edge.
 */
export const BAR_GLOW = 0.09;
export function barGlow(up: number, rise: number): number {
  if (up <= 0) return BAR_GLOW;
  if (rise <= 0 || up >= rise) return 0;
  return BAR_GLOW * (1 - up / rise) ** 1.5;
}

/**
 * cook r13: the free ink's own tint (a cover of the palette's deepest step, 0..1) `up` px over the bar's top edge, the
 * free cells reaching `reach` px there: the light the cells stand in, so their top fades into a glow and never stops on
 * plain black. It comes in over `TINT_IN` px above the band's own ink (`from`, its rise: below that the band's ink is the
 * ground and carries the haze), and thins to nothing at the reach. Low: it is seen through no scrim.
 */
export const FREE_TINT = 0.09;
export const FREE_TINT_LIVE = 0.13;
export const TINT_IN = 40;
export function freeTint(up: number, reach: number, lift: number, from: number): number {
  if (reach <= 0 || up >= reach || up <= from) return 0;
  const k = 1 - up / reach;
  return (FREE_TINT + (FREE_TINT_LIVE - FREE_TINT) * lift) * k ** 1.6 * sm((up - from) / TINT_IN);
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
/**
 * cook r13: how far up its reach the free cells can stand at all (0..1) with an even grain: above it their density is
 * under the floor. The light's top for `featherGain` (Field.tsx), so the highest cells are the dimmest ones: at rest
 * they end some 60% up their reach, while a turn runs almost at it.
 */
export function freeVisible(lift: number): number {
  const full = FREE_FULL + (FREE_FULL_LIVE - FREE_FULL) * lift;
  const fall = FREE_FALL + (FREE_FALL_LIVE - FREE_FALL) * lift;
  const floor = FREE_FLOOR * (1 - 0.5 * lift);
  return 1 - (floor / full) ** (1 / fall);
}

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

/**
 * cook r14: the light falls to ink before an edge it cannot pass. The field's canvas ends at the keyboard's top (it
 * rides up with the bar) or at the screen's foot; the band's fullest cells stood right on that edge and were cut in a
 * ruled line (critic r24: P04, "the brightest part of the backdrop sits exactly on a hard crop"). `footFade` is the
 * share of the light (cells, their colour and the tint under them) kept `up` px over that edge: nothing on it, whole
 * `KEY_RAMP` px over the keys (the first `KEY_INK` px plain ink) or `FOOT_RAMP` px over the screen's foot, on an ease.
 * So behind the glass the light is fullest at the pane's upper part and gone at the edge, as r20's was, and it still
 * passes behind the pane.
 */
/*
 * cook r15: never to black. r14's fall to plain ink left every pane on a black floor (critic r27: 5 to 7 levels at the
 * edge, "the light comes from nowhere"); r13's full band was cut by the keys in a ruled line. Both hold now: the light
 * comes from below and reaches the edge, dimmer there. At the screen's foot it keeps `FOOT_KEEP` of itself on the edge
 * and is whole `FOOT_RAMP` px over it; at the keys it eases to `KEY_KEEP` over the long `KEY_RAMP` (longer than the
 * pane is tall: no strip of ink under the pane, no bright row against the keys).
 * (`KEY_KEEP` is the higher share: the strip between the pane and the keys lies in the pane's own shade, measured 8 of
 * 255 at 0.5 and 6 with plain ink.)
 */
export const KEY_KEEP = 0.65;
export const KEY_RAMP = 120;
/* cook r16: the screen's foot keeps less (critic r31 P02: under the pane "an even carpet to the screen's edge as bright
 as above it"): 0.4 on the edge, whole 104 px over it, so the strip under the pane is about half the light behind its
 upper part, dimmer under the pane than over it, never black. */
export const FOOT_KEEP = 0.4;
export const FOOT_RAMP = 104;
export function footFade(up: number, keyboard = false): number {
  return keyboard ? KEY_KEEP + (1 - KEY_KEEP) * sm(up / KEY_RAMP) : FOOT_KEEP + (1 - FOOT_KEEP) * sm(up / FOOT_RAMP);
}
/** A cell near that edge is also drawn dimmer (never a few loose cells at full colour over the ink): its colour's share. */
export function footGain(fade: number): number {
  return FEATHER_LOW + (1 - FEATHER_LOW) * fade;
}
/**
 * cook r14: the light's top over the bar is a shaped rise, not an even carpet (critic r24 P04: "texture laid on, not
 * light; give it a crest and a falloff"). `hill` is the share of its reach the light's top stands at across the width
 * (`u` 0..1): a crest right of the middle and a lower shoulder on the left, as r20's hill, never under `HILL_LOW`;
 * `grain` (0..1, the field's own noise along the width) moves it by a tenth, so it is no drawn curve.
 */
export const HILL_LOW = 0.4;
export function hill(u: number, grain = 0.5): number {
  const crest = Math.exp(-(((u - 0.69) / 0.2) ** 2));
  const shoulder = 0.7 * Math.exp(-(((u - 0.24) / 0.19) ** 2));
  return Math.min(1, HILL_LOW + (1 - HILL_LOW) * Math.max(crest, shoulder) * (0.9 + 0.2 * grain));
}
/**
 * cook r14: on a wide screen the pane is a centred column and the margins beside it are empty: the light's cells stay
 * under the content's axis (critic r24 wide P02, P04: "the brightest cells in the gutters where there is nothing to
 * light"). The share of the cells kept at `x`: whole across the pane (`left`..`right`), falling to `GUTTER_KEEP` over
 * the gutter (at most `GUTTER_RAMP` px). A gutter under `GUTTER_MIN` px (a phone) is left as it is.
 */
export const GUTTER_MIN = 60;
export const GUTTER_RAMP = 130;
export const GUTTER_KEEP = 0.22;
export function gutter(x: number, left: number, right: number, width: number): number {
  const room = Math.min(left, width - right);
  if (!(right > left) || room < GUTTER_MIN) return 1;
  const out = x < left ? left - x : x > right ? x - right : 0;
  return 1 - (1 - GUTTER_KEEP) * sm(out / Math.min(GUTTER_RAMP, room));
}
/**
 * cook r14: a screen whose light is looked at whole (pairing) keeps it under the content's axis and off its controls
 * (critic r24 P07b: "the hottest cells in empty gutters or behind the one control"). `axisLight`: the light's share
 * across the width (`u` 0..1), a mound about the middle, `AXIS_SIDE` at the sides. `calmRow`: the share of the cells
 * kept at a row `over` px over the controls' top edge (negative: beside or under them): `CALM_KEEP` from `CALM_GAP` px
 * over them down, whole `CALM_RAMP` px higher, so the crest stands between the words and the controls and each control
 * lies on calm ground.
 */
export const AXIS_SIDE = 0.4;
export function axisLight(u: number): number {
  return AXIS_SIDE + (1 - AXIS_SIDE) * Math.exp(-(((u - 0.5) / 0.34) ** 2));
}
export const CALM_KEEP = 0.45;
export const CALM_GAP = 18;
export const CALM_RAMP = 90;
/** cook r15: the calm lies round the controls only: `under` px under their lower edge (negative: over it) the cells are whole again `CALM_UNDER` px lower. */
export const CALM_UNDER = 70;
export function calmRow(over: number, under = -Infinity): number {
  return CALM_KEEP + (1 - CALM_KEEP) * Math.max(sm((over - CALM_GAP) / CALM_RAMP), sm((under - CALM_GAP) / CALM_UNDER));
}
/**
 * cook r15: an `axis` light has a source (critic r27 P07k: "the light lost its source, brightest red 116 against 230";
 * P07b: "a drawn pyramid: break the crest's symmetry"). `axisSource` is the light's gain at `u` (0..1 across) and `v`
 * (the height over the screen's foot as a share of the screen's): up to `1 + SOURCE_GAIN` low in the frame, a little
 * right of the middle, 1 away from it.
 */
export const SOURCE_GAIN = 0.5;
export const SOURCE_U = 0.57;
export function axisSource(u: number, v: number): number {
  return 1 + SOURCE_GAIN * Math.exp(-(((u - SOURCE_U) / 0.17) ** 2) - (Math.max(0, v) / 0.16) ** 2);
}
/**
 * cook r16: the source is a glow, never a flame (critic r31 P07k: "a near-ivory cone of cells at the bottom centre, the
 * brightest thing on the screen"). `sourceCap`: the light with the source's gain (`light`) eased into `peak`, the
 * light's own peak without the source: whole up to `SOURCE_KNEE` of it, then on an ease that never passes it, so the
 * source widens the brightest part into a soft plateau instead of raising a core above the band. And no cell of an
 * `axis` screen takes the palette's top step (near ivory): `AXIS_TOP_STEP`.
 */
export const SOURCE_KNEE = 0.7;
export const AXIS_TOP_STEP = 2;
export function sourceCap(light: number, peak: number): number {
  if (!(peak > 0)) return light;
  const knee = SOURCE_KNEE * peak;
  if (light <= knee) return light;
  const room = peak - knee;
  return knee + room * (1 - Math.exp(-(light - knee) / room));
}
/**
 * cook r15: a phone on its side. The pool's distances shrank with the short height until a few stray cells were left
 * (critic r27 P07-landscape). There the `axis` light is a band of its own along the bottom: `landBand` is its light
 * `v` up the screen (a share of its height): `LAND_FULL` at the foot, nothing from `LAND_REACH` up (under the words).
 */
export const LAND_REACH = 0.36;
export const LAND_FULL = 0.62;
export function landBand(v: number): number {
  return v >= LAND_REACH ? 0 : LAND_FULL * (1 - Math.max(0, v) / LAND_REACH) ** 1.5;
}
