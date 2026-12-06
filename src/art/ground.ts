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
export const GROUND_FOOT = 180;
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
 * The foot is 180 px, the roomy stage's (240 until round 8 put the light behind the composer's
 * placeholder); at 420 the default's light (since the low end was lifted) stood under the last
 * lines above the composer at 12.3:1 for mint (tests/ground-contrast.test.ts holds 14:1).
 */
export const GROUND_NARROW_FOOT = 180;
/** How far into the feather a stage must reach on each side before the ground counts it as having room (a pattern's 88 of 110). */
export const GROUND_NARROW_SHARE = 0.8;
export const GROUND_NARROW = READING_COLUMN + 2 * (GROUND_AIR + GROUND_NARROW_SHARE * GROUND_FEATHER);
export const GROUND_COLUMN_NARROW: readonly [number, number, number, number, number] = [READING_COLUMN + 2 * GROUND_AIR, GROUND_FEATHER, 0.72, GROUND_NARROW_FOOT, 0];

/** `DitherField`'s `column`: width, feather, how much of the light the column takes, and its foot. */
export const GROUND_COLUMN: readonly [number, number, number, number, number] = [READING_COLUMN + 2 * GROUND_AIR, GROUND_FEATHER, GROUND_DEPTH, GROUND_FOOT, GROUND_FOOT_DEPTH];

/**
 * A picture is one picture: it passes behind the column, through a feather a little wider than a
 * pattern's, at about a sixth of what it has beside it (the brightest part of a picture lifts the ink
 * under text by a few levels of 255), and the composer stands in its light.
 */
export const GROUND_IMAGE_DEPTH = 0.9;
export const GROUND_IMAGE_FEATHER = 190;
/**
 * A picture keeps more air beside the text than a pattern: its brightest part (a ridge, a moon) ran
 * under the words beside the column's edge. From this far outside the text the column is 90% ink, and
 * only then does the picture come up.
 */
export const GROUND_IMAGE_AIR = 40;
/**
 * A picture's foot is the dock's, no taller: lines read just above the composer stood over a quarter
 * of the picture (a ridge ran under body text), and under the glass a picture's colour is a cast.
 */
export const GROUND_IMAGE_FOOT = 190;
export const GROUND_COLUMN_IMAGE: readonly [number, number, number, number, number] = [READING_COLUMN + 2 * GROUND_IMAGE_AIR, GROUND_IMAGE_FEATHER, GROUND_IMAGE_DEPTH, GROUND_IMAGE_FOOT, 0.6];
/** How much of the bloom's opening a picture gets under a short conversation (round 8: the picture's dark shapes stood in the column). */
export const GROUND_IMAGE_BLOOM = 0.55;
/** How much quieter a picture's colour is in a chat than on home (Look.imageSides). */
export const GROUND_IMAGE_CALM = 0.2;
/**
 * A picture on a stage with no room beside the column (see GROUND_COLUMN_NARROW). Its foot is the
 * dock's as on a roomy stage: a stage of up to 1144 px is narrow for a picture (`groundNarrow`), and at
 * 420 the lines above the composer stood over half of the picture there.
 */
export const GROUND_COLUMN_IMAGE_NARROW: readonly [number, number, number, number, number] = [READING_COLUMN + 2 * GROUND_AIR, GROUND_IMAGE_FEATHER, 0.78, GROUND_IMAGE_FOOT, 0.3];

/**
 * The ground for a reading column of another width than the token's default (a tablet's is 600 px,
 * `web.css`): the same air, feather, depth and foot round the column the text really has.
 */
export function groundColumn(column: number, picture: boolean, narrow: boolean): readonly [number, number, number, number, number] {
  const base = picture ? (narrow ? GROUND_COLUMN_IMAGE_NARROW : GROUND_COLUMN_IMAGE) : narrow ? GROUND_COLUMN_NARROW : GROUND_COLUMN;
  return column === READING_COLUMN ? base : [column + 2 * (picture && !narrow ? GROUND_IMAGE_AIR : GROUND_AIR), base[1], base[2], base[3], base[4]];
}

/**
 * The stage width under which the ground has no room beside the column. A narrower column (a tablet's)
 * does not lower it: the feather needs its room too, and a tablet held level, 885 px of stage, had
 * two thin dim strips beside a dark column in place of the glow under the composer. A picture keeps
 * its own air and feather (40 and 190): measured with a pattern's, a stage of 961 px showed it at 31%
 * of its light at the very edge, the two dim strips again.
 */
export const groundNarrow = (column: number, picture = false) =>
  Math.max(column, READING_COLUMN) + 2 * (picture ? GROUND_IMAGE_AIR + GROUND_NARROW_SHARE * GROUND_IMAGE_FEATHER : GROUND_AIR + GROUND_NARROW_SHARE * GROUND_FEATHER);

/**
 * A picture's cells, in CSS pixels, at the default Detail (`backdropCell` of `DEFAULT_BACKDROP.detail`):
 * tone, fine enough to be a picture. The person's Detail sets them, finer or coarser round this.
 */
export const GROUND_IMAGE_CELL = 4;
/** Home shows this share of a picture's height from its top (`Look.imageTop`): its horizon stands under the card, not behind it. */
export const HOME_IMAGE_TOP = 0.86;
/**
 * A still picture is drawn once at rest (it follows no pointer, on home either), so it may have many
 * cells; with a moving effect over it, it keeps the pattern's. What does draw it again: a beat (a
 * send, a turn's end), and in a chat the bloom under a short conversation, which draws only its own
 * rows again (`Field.bloomSpan`).
 */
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
/**
 * A waiting pattern's band where nothing is read (field.ts `Look.clear`): fewer cells are lit
 * (`GROUND_WAITING` on the gain) and those beside the column and deep in its foot are clearer, so the
 * band reads as `--amber` at a calm strength. At the pattern's own light alone its peak was an olive
 * brown; the canvas at 1.5 times its opacity (round 7) was as clear, but lifted the cells behind the
 * text as much and took the last line above the composer under 14:1 (tests/ground-contrast.test.ts).
 */
export const GROUND_WAITING_CLEAR = 0.6;

/**
 * The faint field over the rest of a chat's stage (field.ts Look.upper): outside the reading column the
 * upper stage carries this share of the pattern's light, about a third of the band's under the dock, so
 * a chat is never a sheet of flat ink above a lit foot (round 8). Behind the text only a share of it, as tone
 * (field.ts `UPPER_IN`; tests/ground-contrast.test.ts holds 14:1 with it). While the chat waits on the person
 * the waiting tone keeps to the band's shape alone: faint light in its crisp amber cells was loose specks over the stage.
 * Of two strengths side by side (0.46 and 0.62, cook stills r10 strength-sheet) this one: at 0.62 the flanks of a wide
 * stage stood as a lit frame round a dark column again.
 */
export const GROUND_UPPER = 0.46;
export const GROUND_UPPER_WAITING = 0;

/** The Settings miniature: its reading column and the feather beyond it, as shares of its stage's width. */
export const MINI_COLUMN = 0.64;
export const MINI_FEATHER = 0.11;

/** A ground at rest drifts slower than home: it stands beside text. While the chat's turn runs it drifts as home does while anything works. */
export const GROUND_PACE = 0.6;
export const GROUND_PACE_WORKING = 1.45;

/**
 * A picture in its own colours beside the column against home's at the same Amount: a little more of it,
 * since most of the stage is the column's. A picture tinted in a chosen colour gets none: a tint has no
 * dark colours of its own, so more light in is a luminous wall beside the text (see `groundImageGain`).
 */
export const GROUND_IMAGE_GAIN = 1.3;

/** The gain of a picture's ground against home's: `GROUND_IMAGE_GAIN` in its own colours, home's when tinted. */
export const groundImageGain = (ownColours: boolean) => (ownColours ? GROUND_IMAGE_GAIN : 1);

/** How far the ground opens the person's Reach toward the whole stage. */
export const GROUND_OPEN = 0.88;

/**
 * The ground's reach (0..100): home keeps its light off the middle with a short reach, which the
 * reading column does here by itself, so the light may stand further round the stage. The focus stays
 * the person's: the light still gathers where it does on home. A picture reaches the whole stage (the
 * owner, 6 Dec): the column already keeps it quiet behind the text, and the person's Reach only darkened
 * the flanks, the one place it shows, toward the stage's sides and foot (with Reach 70, half its light in
 * the lower corners, where the field's floor then took the dark of an ink picture to black). On home the
 * Reach stays the person's.
 */
export function groundReach(reach: number, picture = false): number {
  return picture ? 100 : reach + (100 - reach) * GROUND_OPEN;
}

/**
 * The band's canvas is this share of the window's height (`64vh` in session.css) and the ground's is
 * the whole of it, both on the stage's lower edge. A pattern's ground takes the band's cell and starts
 * its rows on the band's lines (`DitherField` `under`, `overLayout` in field.ts): one grid on the stage
 * at every window size and Detail. With a cap of its own the two came apart (7 px beside 8 at
 * 1920 x 1080 with the default Detail).
 */
export const GROUND_BAND = 0.64;

/**
 * The most cells of a ground that is not laid over the band: a picture with a moving effect, and the
 * Settings miniature. Behind the column they are evaluated like the rest (only a column that takes
 * all of the light, depth 1, is skipped).
 */
export const GROUND_CELLS = 44000;
