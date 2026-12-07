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
 * A picture is one picture across the whole stage (round 11: with the column at a tenth of its light and
 * the flanks at all of it, a chat was a lit frame round a black tunnel, the stage's rim its brightest
 * part). It passes behind the column at a little under half of its light, blurred wide (`Field.image`:
 * no ridge's line runs under text), and beside the column it comes up through a soft feather that is
 * done by the flank's middle (`pictureFeather`), so the outer part of a flank is never brighter than
 * its middle. Body text over a picture is full ivory (timeline.css), so it keeps its contrast on the
 * lifted ground (tests/picture-atmosphere.test.ts).
 */
export const GROUND_IMAGE_DEPTH = 0.55;
/** The widest feather a picture comes up through beside the column, and the narrowest. */
export const GROUND_IMAGE_FEATHER = 190;
export const GROUND_IMAGE_FEATHER_MIN = 40;
/** The air beside the text before the picture comes up (the column's full depth reaches this far). */
export const GROUND_IMAGE_AIR = 24;
/**
 * A picture's foot is the dock's, no taller: lines read just above the composer stood over a quarter
 * of the picture (a ridge ran under body text), and under the glass a picture's colour is a cast.
 */
export const GROUND_IMAGE_FOOT = 190;
export const GROUND_IMAGE_FOOT_DEPTH = 0.5;
/** The whole picture's level in a chat against home's at the same Amount: the flanks are a calm wall of it, not a lit frame. */
export const GROUND_IMAGE_LEVEL = 0.5;
export const GROUND_COLUMN_IMAGE: readonly [number, number, number, number, number] = [READING_COLUMN + 2 * GROUND_IMAGE_AIR, GROUND_IMAGE_FEATHER, GROUND_IMAGE_DEPTH, GROUND_IMAGE_FOOT, GROUND_IMAGE_FOOT_DEPTH];
/** How much of the bloom's opening a picture gets under a short conversation (round 8: the picture's dark shapes stood in the column). */
export const GROUND_IMAGE_BLOOM = 0.55;
/** How much quieter a picture's colour is in a chat than on home (Look.imageSides). */
export const GROUND_IMAGE_CALM = 0.2;
/**
 * A picture on a stage with no room beside the column has the same shape: its feather fits the flank it
 * has (`pictureFeather`), so a narrow stage is no special case for a picture.
 */
export const GROUND_COLUMN_IMAGE_NARROW = GROUND_COLUMN_IMAGE;

/**
 * The feather a picture comes up through beside a column of `column` px on a stage `stage` px wide: done
 * by the middle of the flank (the flank is what stands between the column's text and the stage's side),
 * between `GROUND_IMAGE_FEATHER_MIN` and `GROUND_IMAGE_FEATHER`. Unknown stage (0): the widest.
 * At 1440 x 900 (a 1146 px stage) 73 px; at 1920 x 1080 (1626) 192, held to 190; at 1280 (986) 32, held to 40.
 */
export function pictureFeather(stage: number, column: number): number {
  if (!(stage > 0)) return GROUND_IMAGE_FEATHER;
  const flank = (stage - column) / 2;
  return Math.round(Math.min(GROUND_IMAGE_FEATHER, Math.max(GROUND_IMAGE_FEATHER_MIN, flank / 2 - GROUND_IMAGE_AIR)));
}

/**
 * The ground for a reading column of another width than the token's default (a tablet's is 600 px,
 * `web.css`): the same air, feather, depth and foot round the column the text really has. A picture's
 * feather fits the stage's flank (`pictureFeather`, `stage` the stage's width in px).
 */
export function groundColumn(column: number, picture: boolean, narrow: boolean, stage = 0): readonly [number, number, number, number, number] {
  if (picture) {
    const feather = pictureFeather(stage, column);
    return column === READING_COLUMN && feather === GROUND_IMAGE_FEATHER ? GROUND_COLUMN_IMAGE : [column + 2 * GROUND_IMAGE_AIR, feather, GROUND_IMAGE_DEPTH, GROUND_IMAGE_FOOT, GROUND_IMAGE_FOOT_DEPTH];
  }
  const base = narrow ? GROUND_COLUMN_NARROW : GROUND_COLUMN;
  return column === READING_COLUMN ? base : [column + 2 * GROUND_AIR, base[1], base[2], base[3], base[4]];
}

/**
 * A chat's picture in the Dither style (round 15, r24's D02, D03 and D03e over the owner's picture): one wide
 * wash behind the text instead of a column. With the column's 73 px feather at 1440 x 900, the column's dark tone
 * met the flank's dither in one hard vertical edge (x 1290), the column was a regular dot screen of 32 levels, and
 * at a chat's level the tinted picture was a grey khaki. Now the light starts to rise `PICTURE_WASH_IN` px inside the
 * text's edge and is whole `PICTURE_WASH_OUT` of the flank past it (275 px at 1440, 430 at 1920), the column takes
 * `PICTURE_WASH` of the light, and the picture's tone is fine and its colour lifted (`Look.imageLift`, `imageTone`).
 * The Settings miniature keeps its own column (GROUND_IMAGE_DEPTH), and home has none.
 */
export const PICTURE_WASH = 0.78;
export const PICTURE_WASH_FOOT = 0.6;
export const PICTURE_WASH_IN = 150;
export const PICTURE_WASH_OUT = 0.65;
/** The picture's level in such a chat against home's (the miniature keeps GROUND_IMAGE_LEVEL): the stage's mean near 20 of 255. */
export const PICTURE_WASH_LEVEL = 0.45;
/** Its colour's chroma against what the light leaves of it (`Look.imageLift`), a tinted picture only; and its tone's levels. */
export const PICTURE_WASH_LIFT = 2;
export const PICTURE_WASH_TONE = 255;

/** `DitherField`'s `column` for a chat's picture in the Dither style: the wash round a column of `column` px on a stage `stage` px wide (0 unknown). */
export function pictureWash(column: number, stage: number): readonly [number, number, number, number, number] {
  const half = column / 2;
  const inner = Math.max(half * 0.4, half - PICTURE_WASH_IN);
  const past = stage > 0 ? Math.max(GROUND_IMAGE_FEATHER_MIN, ((stage - column) / 2) * PICTURE_WASH_OUT) : GROUND_IMAGE_AIR + GROUND_IMAGE_FEATHER;
  return [2 * inner, half + past - inner, PICTURE_WASH, GROUND_IMAGE_FOOT, PICTURE_WASH_FOOT];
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
 * Where a picture's horizon lies (round 17, `Look.imageHorizon`, DitherField's `[share, px]`): in a chat at the
 * dock's top, so its light rises behind the composer and beside it and never behind a line of the conversation
 * (r27 D05: an ember band at y 410 to 560 across the column); on home just under the composer's row (a share, so Settings' preview frames it as home does; D05h: behind
 * "Sign in to Claude Code"). A picture with no clear horizon (field.ts `horizonOf`) is framed as before.
 */
export const PICTURE_HORIZON_CHAT: readonly [number, number] = [1, -112];
export const PICTURE_HORIZON_HOME: readonly [number, number] = [0.62, 0];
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
 * Round 10 chose 0.46 of 0.46 and 0.62 (cook stills r10 strength-sheet): at 0.62 the flanks of a wide stage stood as a
 * lit frame round a column of flat ink. Round 11 lets the field into the column too (one atmosphere), so the frame is
 * gone at any strength, and at 0.46 the wide flanks read as dark as the column: 0.58 carried them at a visible,
 * calm level. Round 13 (the r20 critic: smudged glows in the gutters, the light off the column under a short
 * answer): 0.32, in evener patches (field.ts `UPPER_PATCH`, `FLANK_PATCH`), so the gutters are a quiet, even
 * tone and the band under the dock carries the light.
 * Round 16 (the r27 critic: a darker pillar behind the column at 1920 between lit gutters): 0.24, of which the column
 * keeps four fifths (field.ts `UPPER_IN`), so the faint field is one quiet tone across the stage, not two gutters.
 */
export const GROUND_UPPER = 0.24;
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
