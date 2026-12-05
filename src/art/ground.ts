import type { BackdropConfig } from '@shared/protocol';

/**
 * The chat's ground (`<Backdrop surface="ground">`): the person's backdrop across a chat's whole stage,
 * with no light behind the reading column. Pure numbers, shared by the field's look, the stylesheet
 * (`session.css`, the screen's mask) and the tests.
 */

/** The reading column's width: the `--column` token (styles/tokens.css). */
export const READING_COLUMN = 760;
/** The air the column's text keeps on each side before any light begins. */
export const GROUND_AIR = 20;
/** Over how many pixels the light comes up beside the column. */
export const GROUND_FEATHER = 110;

/** `DitherField`'s `column`: width, feather, and how much of the light the column takes (all of it). */
export const GROUND_COLUMN: readonly [number, number, number] = [READING_COLUMN + 2 * GROUND_AIR, GROUND_FEATHER, 1];

/** The Sessions amount at which the ground is as strong as home at the same Amount (the default's). */
export const GROUND_REFERENCE = 16;

/** Beside text the backdrop is a step calmer than on home. */
export const GROUND_CALM = 0.8;

/**
 * The ground's strength on home's scale: home's Amount, a step calmer, and dimmed further by a
 * Sessions amount under the default's, so one slider takes the band and the ground down together.
 * Nothing at Sessions 0; never stronger than home.
 */
export function groundAmount(cfg: Pick<BackdropConfig, 'amount' | 'sessionAmount'>): number {
  return cfg.amount * GROUND_CALM * Math.min(1, Math.max(0, cfg.sessionAmount) / GROUND_REFERENCE);
}

/** A ground at rest drifts slower than home: it stands beside text. */
export const GROUND_PACE = 0.6;
