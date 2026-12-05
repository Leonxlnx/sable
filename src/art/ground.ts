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
export const GROUND_FEATHER = 130;

/** `DitherField`'s `column`: width, feather, and how much of the light the column takes (all of it). */
export const GROUND_COLUMN: readonly [number, number, number] = [READING_COLUMN + 2 * GROUND_AIR, GROUND_FEATHER, 1];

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
export const GROUND_WAITING = 0.45;

/** The Settings miniature: its reading column and the feather beyond it, as shares of its stage's width. */
export const MINI_COLUMN = 0.64;
export const MINI_FEATHER = 0.11;

/** A ground at rest drifts slower than home: it stands beside text. */
export const GROUND_PACE = 0.6;

/** How far the ground opens the person's Reach toward the whole stage. */
export const GROUND_OPEN = 0.7;

/**
 * The ground's reach (0..100): home keeps its light off the middle with a short reach, which the
 * reading column does here by itself, so the light may stand further round the stage. The focus stays
 * the person's: the light still gathers where it does on home.
 */
export function groundReach(reach: number): number {
  return reach + (100 - reach) * GROUND_OPEN;
}
