import type { BackdropConfig } from '@shared/protocol';

/**
 * The chat's ground (`<Backdrop surface="ground">`): the person's backdrop across a chat's whole stage,
 * with no light behind the reading column. Pure numbers, shared by the field's look, the stylesheet
 * (`session.css`, the screen's mask) and the tests.
 */

/** The reading column's width: the `--column` token (styles/tokens.css). */
export const READING_COLUMN = 760;
/** The air the column's text keeps on each side before any light begins. */
export const GROUND_AIR = 12;
/** Over how many pixels the light comes up beside the column. */
export const GROUND_FEATHER = 110;

/** The column's foot: the lowest part of the stage, where the dock stands and nothing is read. */
export const GROUND_FOOT = 300;
/**
 * How much of the light the column takes: nearly all of it where text is read (what is left is tone,
 * `Field.levelsAt`, never single cells), and far less in its foot, so the light gathers under the
 * composer on every stage, also one with no room beside the column (the side panel open, a tablet).
 */
export const GROUND_DEPTH = 0.82;
export const GROUND_FOOT_DEPTH = 0.18;

/**
 * A stage with no room beside the column (the side panel open, a tablet) has only what the column
 * lets through: more of the tone there, and a taller foot that takes nothing, so the stage has a
 * field of its own, a glow that rises from under the composer, never a row of cells alone.
 */
export const GROUND_NARROW = READING_COLUMN + 2 * GROUND_AIR + 2 * 88;
export const GROUND_COLUMN_NARROW: readonly [number, number, number, number, number] = [READING_COLUMN + 2 * GROUND_AIR, GROUND_FEATHER, 0.72, 420, 0];

/** `DitherField`'s `column`: width, feather, how much of the light the column takes, and its foot. */
export const GROUND_COLUMN: readonly [number, number, number, number, number] = [READING_COLUMN + 2 * GROUND_AIR, GROUND_FEATHER, GROUND_DEPTH, GROUND_FOOT, GROUND_FOOT_DEPTH];

/**
 * A picture is one picture: it passes behind the column, through a feather a little wider than a
 * pattern's, at about a sixth of what it has beside it (the brightest part of a picture lifts the ink
 * under text by a few levels of 255), and the composer stands in its light.
 */
export const GROUND_IMAGE_DEPTH = 0.84;
export const GROUND_IMAGE_FEATHER = 190;
export const GROUND_COLUMN_IMAGE: readonly [number, number, number, number, number] = [READING_COLUMN + 2 * GROUND_AIR, GROUND_IMAGE_FEATHER, GROUND_IMAGE_DEPTH, GROUND_FOOT, 0.45];
/** A picture on a stage with no room beside the column (see GROUND_COLUMN_NARROW). */
export const GROUND_COLUMN_IMAGE_NARROW: readonly [number, number, number, number, number] = [READING_COLUMN + 2 * GROUND_AIR, GROUND_IMAGE_FEATHER, 0.78, 420, 0.3];

/** A picture's cells in a chat, in CSS pixels: tone, fine enough to be a picture (a pattern keeps the person's Detail). */
export const GROUND_IMAGE_CELL = 4;
/** Home shows this share of a picture's height from its top (`Look.imageTop`): its horizon stands under the card, not behind it. */
export const HOME_IMAGE_TOP = 0.86;
/** A still picture is drawn once, so it may have many cells; with a moving effect over it, it keeps the pattern's. */
export const GROUND_IMAGE_CELLS = 160000;

/** The Sessions amount at which the ground is as strong as home at the same Amount (the default's). */
export const GROUND_REFERENCE = 16;

/** The ground against home at the same Amount: the same. The column keeps it off the text, so the margins need no second dimming. */
export const GROUND_CALM = 1;

/**
 * The ground's strength on home's scale: home's Amount, dimmed by a
 * Sessions amount under the default's, so one slider takes the band and the ground down together.
 * Nothing at Sessions 0; never stronger than home.
 */
export function groundAmount(cfg: Pick<BackdropConfig, 'amount' | 'sessionAmount'>): number {
  return cfg.amount * GROUND_CALM * Math.min(1, Math.max(0, cfg.sessionAmount) / GROUND_REFERENCE);
}

/** What is left of the ground's opacity while the chat waits on the person (the band turns amber then). */
export const GROUND_WAITING = 0.6;

/** The Settings miniature: its reading column and the feather beyond it, as shares of its stage's width. */
export const MINI_COLUMN = 0.64;
export const MINI_FEATHER = 0.11;

/** A ground at rest drifts slower than home: it stands beside text. While the chat's turn runs it drifts as home does while anything works. */
export const GROUND_PACE = 0.6;
export const GROUND_PACE_WORKING = 1.45;

/** A picture beside the column against home's at the same Amount: a little more of it, since most of the stage is the column's. */
export const GROUND_IMAGE_GAIN = 1.3;

/** How far the ground opens the person's Reach toward the whole stage. */
export const GROUND_OPEN = 0.88;

/**
 * The ground's reach (0..100): home keeps its light off the middle with a short reach, which the
 * reading column does here by itself, so the light may stand further round the stage. The focus stays
 * the person's: the light still gathers where it does on home.
 */
export function groundReach(reach: number): number {
  return reach + (100 - reach) * GROUND_OPEN;
}

/**
 * The ground's canvas is the whole window, the band's about two thirds of it: with the field's own cap
 * the ground's cells grew coarser first (10 px beside the band's 8 at 1920 x 1080) and the two grids
 * no longer met. Up to this many cells the ground keeps the cell the band has; behind the column none
 * of them is evaluated.
 */
export const GROUND_CELLS = 44000;
