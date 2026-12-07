import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BAND_REACH, WAIT_REACH, WAIT_STEPS } from '../src/art/field';
import { GROUND_IMAGE_DEPTH, GROUND_IMAGE_FOOT, PICTURE_WASH, PICTURE_WASH_IN, PICTURE_WASH_LEVEL, PICTURE_WASH_LIFT, PICTURE_WASH_TONE, pictureWash, READING_COLUMN } from '../src/art/ground';

/**
 * Desk round 15 (`cook/briefs/desk-r15.md`, the r24 critic): the owner's picture in a chat, the waiting band, "Show
 * all" on a plan, and the band's lower corners.
 */
const read = (p: string) => readFileSync(p, 'utf8');
const smooth = (u: number) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));
/** The share of a picture's light the wash lets through at `x` px from the stage's centre (the field's `columnAt`). */
const through = (col: readonly number[], x: number) => 1 - col[2] * (1 - smooth((Math.abs(x) - col[0] / 2) / col[1]));

describe('the owner’s picture in a chat (Dither style)', () => {
  it('is one wide wash: it starts inside the text and is whole late in the flank, at 1280, 1440 and 1920', () => {
    for (const stage of [986, 1146, 1626]) {
      const col = pictureWash(READING_COLUMN, stage);
      const text = READING_COLUMN / 2;
      expect(col[0] / 2).toBeCloseTo(text - PICTURE_WASH_IN, 6);
      // Whole before the stage's side, and at least 220 px of feather (73 at 1440 before: a hard edge at x 1290).
      expect(col[0] / 2 + col[1]).toBeLessThan(stage / 2);
      expect(col[1]).toBeGreaterThan(220);
      // No step: the light changes by at most a sixth of its range over any 24 px (the old feather: half).
      let worst = 0;
      for (let x = 0; x < stage / 2 - 24; x += 2) worst = Math.max(worst, Math.abs(through(col, x + 24) - through(col, x)));
      expect(worst / PICTURE_WASH).toBeLessThan(1 / 6);
      expect(col[3]).toBe(GROUND_IMAGE_FOOT);
    }
    // Unknown stage: whole as far out as the old widest feather reached.
    const any = pictureWash(READING_COLUMN, 0);
    expect(any[0] / 2 + any[1]).toBe(READING_COLUMN / 2 + 24 + 190);
  });

  it('keeps more of its colour, fine tone behind the text, and a level that holds the stage near 20 of 255', () => {
    expect(PICTURE_WASH).toBeGreaterThan(GROUND_IMAGE_DEPTH);
    expect(PICTURE_WASH_LIFT).toBeGreaterThan(1);
    expect(PICTURE_WASH_TONE).toBe(255);
    expect(PICTURE_WASH_LEVEL).toBeLessThan(0.5);
  });

  it('only a chat’s Dither picture gets it: the Settings miniature keeps its column, a picture in its own colours keeps its chroma', () => {
    const src = read('src/art/Backdrop.tsx');
    expect(src).toContain('const wash = tonal && !mini;');
    expect(src).toContain("column={mini ?? (wash ? pictureWash(reading, stageWidth) : groundColumn(reading, wantsImage, narrow, stageWidth))}");
    expect(src).toContain("{...(wash ? { imageTone: PICTURE_WASH_TONE, ...(cfg.colour !== 'image' ? { imageLift: PICTURE_WASH_LIFT } : null) } : null)}");
    // Home's field has no column, and so no wash.
    const home = src.slice(src.indexOf('const homePicture'));
    expect(home).not.toContain('imageLift');
    expect(home).not.toContain('imageTone');
  });
});

describe('the band behind the dock', () => {
  it('falls off toward the stage’s sides, waiting more so: its corners are dim, its middle carries it', () => {
    // At 1440 x 900 the stage's side stands 0.2 canvas heights past the column's edge.
    const side = (reach: number) => 1 / (1 + (0.2 / reach) ** 2);
    expect(side(BAND_REACH)).toBeLessThan(0.4);
    expect(side(BAND_REACH * WAIT_REACH)).toBeLessThan(0.2);
    expect(WAIT_STEPS).toBeGreaterThan(0.4);
  });
});

describe('"Show all" on a plan', () => {
  it('stands in a row of the well’s own ink under the fade, never on a faded line', () => {
    const css = read('src/features/prompts/prompts.css');
    const at = css.indexOf('.pc-plan > .pc-fade[data-row]');
    expect(at).toBeGreaterThan(0);
    const rule = css.slice(at, css.indexOf('}', at));
    // Solid in the well’s lowest 32 px at least (more where a line would be cut, desk-r19.test.ts): the 22 px button,
    // 3 px over the edge, and its air stand on ink, under a 38 px fade.
    expect(rule).toContain('height: calc(var(--pc-row, 32px) + 38px)');
    expect(rule).toMatch(/#000\) 38px\)/);
    expect(read('src/features/prompts/PermissionCard.tsx')).toContain('data-row={(expand && more && !whole) || undefined}');
  });
});
