import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ditherLayout, Field, fieldLayout, GROUND_IMAGE_LEVELS, GROUND_LEVELS, BAND_WANDER, groundBand, IMAGE_LEVELS, IMAGE_SIDES, overLayout, sideGains, type Look } from '../src/art/field';
import { backdropCell, DEFAULT_BACKDROP } from '../shared/backdrop';
import { BLOOM_CLEAR, bloomOf, bloomReach, BLOOM_DEPTH, BLOOM_DEPTH_WORKING, sayVoid, VOID_MIN, voidNow, voidOf } from '../src/features/session/void';
import { GROUND_AIR, GROUND_BAND, GROUND_COLUMN, GROUND_COLUMN_IMAGE, GROUND_COLUMN_IMAGE_NARROW, GROUND_FEATHER, GROUND_IMAGE_AIR, GROUND_IMAGE_CALM, GROUND_IMAGE_CELL, GROUND_IMAGE_FEATHER, GROUND_IMAGE_FOOT, GROUND_IMAGE_GAIN, GROUND_NARROW, GROUND_WAITING, GROUND_WAITING_CLEAR, groundAmount, groundColumn, groundImageGain, groundNarrow, groundReach, READING_COLUMN } from '../src/art/ground';
import { bandHidden, fieldPalette } from '../src/art/backdrop-look';

// The chat's ground: the person's backdrop across the whole stage of a chat, with no light behind the
// reading column (Look.column), so the conversation stands on ink whatever the backdrop is.

const ASPECT = 1.6;
/** A window 900 px tall: the column in canvas heights, as DitherField sends it. */
const H = 900;
/** The column as it was before it let a tone through: all of the light taken, no foot. */
const column: [number, number, number] = [GROUND_COLUMN[0] / 2 / H, GROUND_COLUMN[1] / H, 1];
/** The column as the chat has it: a tone behind the text, the light gathered in its foot. */
const chat: NonNullable<Look['column']> = [GROUND_COLUMN[0] / 2 / H, GROUND_COLUMN[1] / H, GROUND_COLUMN[2], GROUND_COLUMN[3] / H, GROUND_COLUMN[4]];
const look = (col: Look['column'], full = true): Look => ({
  variant: 'streaks',
  palette: 'mint',
  focus: [0.5, 0.5],
  gain: 1.6,
  speed: 0,
  seed: 3.7,
  full,
  react: 0,
  column: col,
});

/** The light summed down one column of cells at `dx` canvas heights from the centre. */
function lightAt(f: Field, dx: number): number {
  const out = new Float32Array(4);
  let sum = 0;
  for (let y = 0.01; y < 1; y += 0.01) {
    f.shade(ASPECT / 2 + dx, y, out);
    sum += out[3];
  }
  return sum;
}

const field = (l: Look) => {
  const f = new Field(l);
  f.step(l, 0, ASPECT);
  return f;
};

describe('the reading column', () => {
  it('leaves no light behind the text, on either side of the centre', () => {
    const f = field(look(column));
    for (const dx of [0, 0.1, -0.1, column[0] - 0.005, -(column[0] - 0.005)]) expect(lightAt(f, dx)).toBe(0);
  });

  it('lets the light come up over the feather and stand whole past it', () => {
    const plain = field(look(null));
    const f = field(look(column));
    const edge = column[0];
    const past = edge + column[1] + 0.02;
    // Past the feather the ground is the backdrop itself, except for home's hollow, which it has not.
    expect(lightAt(f, past)).toBeGreaterThan(0);
    // (and for the cap on its brightest part, and the band: a pattern's light stands low on the stage, so a
    // column of cells holds a share of the backdrop's light, never more of it, and since round 13 about as
    // much on the right as on the left: the band is centred and mirrored, only the drift's patches differ).
    // (round 15: the band falls off faster toward the stage's sides, BAND_REACH 0.15: past the feather about a twelfth;
    // round 18: and before the stage's foot, field.ts `footEdge`, where most of a column's light stood: about a twentieth)
    expect(lightAt(f, -past)).toBeGreaterThanOrEqual(lightAt(plain, -past) * 0.05);
    expect(lightAt(f, -past)).toBeLessThanOrEqual(lightAt(plain, -past));
    expect(lightAt(f, past)).toBeLessThan(lightAt(f, -past) * 1.6);
    expect(lightAt(f, past)).toBeGreaterThan(lightAt(f, -past) / 1.6);
    // Half way up the feather there is some light, and less than past it.
    const mid = lightAt(f, edge + column[1] * 0.6);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(lightAt(f, past));
    // The same on the left.
    expect(lightAt(f, -past)).toBeGreaterThan(0);
  });

  it('is a full stage’s alone: a field that is not full ignores it', () => {
    const a = field(look(column, false));
    const b = field(look(null, false));
    expect(lightAt(a, 0)).toBe(lightAt(b, 0));
  });
});

describe('the ground’s strength', () => {
  it('is home’s at the default Sessions amount, less under it, nothing at Sessions 0, never stronger than home', () => {
    expect(groundAmount({ amount: 10, sessionAmount: 16 })).toBe(10);
    expect(groundAmount({ amount: 10, sessionAmount: 8 })).toBe(5);
    expect(groundAmount({ amount: 8, sessionAmount: 0 })).toBe(0);
    expect(groundAmount({ amount: 60, sessionAmount: 100 })).toBe(60);
    expect(groundAmount({ amount: 0, sessionAmount: 60 })).toBe(0);
  });
});

describe('the ground’s reach', () => {
  it('opens most of the way to the whole stage and never past it', () => {
    expect(groundReach(72)).toBeCloseTo(96.64, 5);
    expect(groundReach(100)).toBe(100);
    expect(groundReach(0)).toBe(88);
  });

  it('is the whole stage for a picture: it reaches the stage’s sides and foot, whatever the Reach (tests/picture-edges.test.ts)', () => {
    for (const r of [0, 40, 70, 100]) expect(groundReach(r, true)).toBe(100);
  });
});

describe('a picture tinted in a chosen colour', () => {
  it('gets home’s light and no more: only a picture in its own colours is lifted beside the column', () => {
    expect(groundImageGain(true)).toBe(GROUND_IMAGE_GAIN);
    expect(groundImageGain(false)).toBe(1);
    const src = readFileSync(new URL('../src/art/Backdrop.tsx', import.meta.url), 'utf8');
    expect(src).toContain("groundImageGain(cfg.colour === 'image')");
    expect(src).toContain('groundReach(cfg.reach, wantsImage)');
  });

  it('keeps home’s palette, and a pattern is in its agent’s own colour on every surface', () => {
    // A pattern: the Demo's mint (its mark's colour) on home and in a chat alike.
    for (const surface of ['home', 'ground', 'preview'] as const) expect(fieldPalette('agent', 'demo', surface, false)).toBe('mint');
    expect(fieldPalette('agent', 'claude', 'ground', false)).toBe('ember');
    expect(fieldPalette('agent', 'codex', 'ground', false)).toBe('iris');
    // A picture tinted in the agent's hue is the same picture in a chat as on home: home's palette.
    expect(fieldPalette('agent', 'demo', 'ground', true)).toBe('forest');
    expect(fieldPalette('agent', 'demo', 'home', true)).toBe('forest');
    // The person's own choices win everywhere; the welcome is mono in the agent's colour setting.
    expect(fieldPalette('mono', 'claude', 'ground', true)).toBe('mono');
    expect(fieldPalette('custom', 'claude', 'home', false)).toBe('custom');
    expect(fieldPalette('agent', 'claude', 'onboarding', false)).toBe('mono');
  });

  it('is held down at its brightest as a pattern is; a picture in its own colours keeps its range', () => {
    const src = readFileSync(new URL('../src/art/field.ts', import.meta.url), 'utf8');
    expect(src).toContain('else if (colK >= 0 && !this.imgColour && v > GROUND_CAP) v = GROUND_CAP + (v - GROUND_CAP) * 0.4;');
  });
});

describe('waiting on the person', () => {
  it('the ground steps back, stills and takes the waiting tone with the band, in the backdrop’s own branch', () => {
    expect(GROUND_WAITING).toBeGreaterThan(0);
    expect(GROUND_WAITING).toBeLessThan(0.7);
    const src = readFileSync(new URL('../src/art/Backdrop.tsx', import.meta.url), 'utf8');
    // A pattern lights fewer cells at their full warmth; only a picture is dimmed as a whole.
    expect(src).toContain('waiting ? gain * GROUND_WAITING : gain}');
    // (a picture in a chat at GROUND_IMAGE_LEVEL of home's, the Settings miniature too: round 11's review, S4)
    expect(src).toContain("gain={wantsImage ? gain * groundImageGain(cfg.colour === 'image') * (wash ? PICTURE_WASH_LEVEL : GROUND_IMAGE_LEVEL) : waiting");
    expect(src).toContain('speed={moving && !waiting ?');
    expect(src).toContain("palette={waiting && !wantsImage ? 'amber' : palette}");
  });

  it('the waiting band is clearer only where nothing is read: beside the column and deep in its foot', () => {
    const waitingLook = (clear: number): Look => ({ ...look(chat), palette: 'amber', gain: 1.6 * GROUND_WAITING, clear });
    const plain = new Field(waitingLook(0));
    const lifted = new Field(waitingLook(GROUND_WAITING_CLEAR));
    plain.step(waitingLook(0), 0, ASPECT);
    lifted.step(waitingLook(GROUND_WAITING_CLEAR), 0, ASPECT);
    const a = new Float32Array(4);
    const b = new Float32Array(4);
    const lumOf = (o: Float32Array) => o[0] * 0.2126 + o[1] * 0.7152 + o[2] * 0.0722;
    // Behind the text: the column's middle from the top bar down to the dock's top (the foot's upper part included).
    for (let y = 80; y <= H - 126; y += 10) {
      for (const dx of [-300, -150, 0, 150, 300]) {
        const px = ASPECT / 2 + dx / H;
        plain.shade(px, y / H, a);
        lifted.shade(px, y / H, b);
        expect(lumOf(b), `behind the text at ${dx}, ${y}`).toBeLessThanOrEqual(lumOf(a) + 0.004);
      }
    }
    // Beside the column, low in the band: clearer (round 15: just beside it; the stage's far corners are dim while it waits).
    let more = 0;
    for (let x = 0; x < 200; x += 10) {
      for (let y = H - 160; y < H; y += 10) {
        const px = ASPECT / 2 - chat[0] - x / H;
        plain.shade(px, y / H, a);
        lifted.shade(px, y / H, b);
        more = Math.max(more, lumOf(b) - lumOf(a));
      }
    }
    expect(more).toBeGreaterThan(0.01);
  });
});

describe('one set of numbers', () => {
  const css = readFileSync(new URL('../src/features/session/session.css', import.meta.url), 'utf8');
  const tokens = readFileSync(new URL('../src/styles/tokens.css', import.meta.url), 'utf8');

  it('the column is the token’s', () => {
    expect(tokens).toMatch(new RegExp(`--column: ${READING_COLUMN}px`));
  });

  it('the screen’s mask in session.css uses the column’s own token, its air and the feather', () => {
    const mask = /\.session-ground > \.dither-grid::after \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(mask).toContain(`--edge: calc(var(--column) / 2 + ${GROUND_AIR}px)`);
    expect(mask).toContain(`--far: calc(var(--column) / 2 + ${GROUND_AIR}px + ${GROUND_FEATHER}px)`);
    expect(mask).toContain('#000 calc(50% - var(--far)), transparent calc(50% - var(--edge)), transparent calc(50% + var(--edge)), #000 calc(50% + var(--far))');
    // A picture's hairlines come up with the picture: its own air and the field's feather for the stage
    // (`--picture-feather`, SessionView.tsx from `pictureFeather`; the widest when it is not known).
    const picture = /:root\[data-picture\] \.session-ground > \.dither-grid::after \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(picture).toContain(`--edge: calc(var(--column) / 2 + ${GROUND_IMAGE_AIR}px)`);
    expect(picture).toContain(`--far: calc(var(--column) / 2 + ${GROUND_IMAGE_AIR}px + var(--picture-feather, ${GROUND_IMAGE_FEATHER}px))`);
  });

  it('the ground keeps clear the column the stage has: a tablet’s 600 px, not the default’s 760', () => {
    expect(groundColumn(READING_COLUMN, false, false)).toBe(GROUND_COLUMN);
    expect(groundColumn(READING_COLUMN, true, true)).toBe(GROUND_COLUMN_IMAGE_NARROW);
    expect(groundNarrow(READING_COLUMN)).toBe(GROUND_NARROW);
    const tablet = groundColumn(600, false, false);
    expect(tablet[0]).toBe(600 + 2 * GROUND_AIR);
    expect(tablet.slice(1)).toEqual(GROUND_COLUMN.slice(1));
    expect(groundColumn(600, true, false).slice(1)).toEqual(GROUND_COLUMN_IMAGE.slice(1));
    // A narrower column does not make a stage roomy: a tablet held level keeps the glow under the composer.
    expect(groundNarrow(600)).toBe(GROUND_NARROW);
    expect(groundNarrow(900)).toBe(GROUND_NARROW + 140);
    expect(groundNarrow(600, true)).toBe(groundNarrow(READING_COLUMN, true));
    // The token a tablet sets, and the stage reading it where it is measured.
    expect(readFileSync(new URL('../src/web/web.css', import.meta.url), 'utf8')).toMatch(/html\[data-web\]\[data-touch\] \{\s*--column: 600px;/);
    const view = readFileSync(new URL('../src/features/session/SessionView.tsx', import.meta.url), 'utf8');
    expect(view).toContain("getPropertyValue('--column')");
    expect(view).toContain('reading={reading}');
  });

  it('the ground is cut to the stage by a rectangle: nothing of it stands in the window’s body under the stage', () => {
    const ground = /\.session-ground \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(ground).toContain('inset: 0');
    expect(ground).toContain('overflow: clip');
    // Never a rounded clip (the stage draws its own lower corners over it).
    expect(ground).not.toMatch(/border-radius|clip-path/);
  });

  it('is one field with the band: over it, lighter cells only, no fade between them', () => {
    const ground = /\.session-ground \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(ground).toContain('mix-blend-mode: lighten');
    expect(css).not.toMatch(/\.session-ground::before/);
    const view = readFileSync(new URL('../src/features/session/SessionView.tsx', import.meta.url), 'utf8');
    expect(view.indexOf('className="session-light"')).toBeLessThan(view.indexOf('className="session-ground"'));
  });

  it('the ground’s canvas is as wide as the window, stands on the band’s edge and never sizes itself by its own cells', () => {
    const rule = /\.session-ground > \.dither \{([^}]*)\}/.exec(css)?.[1] ?? '';
    const band = /\.session-light > \.dither \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(rule).toContain('width: calc(100vw / var(--ui-zoom, 1))');
    expect(band).toContain('width: calc(100vw / var(--ui-zoom, 1))');
    expect(rule).toContain('bottom: 0');
    expect(band).toContain('bottom: 0');
    expect(band).toContain(`height: calc(${GROUND_BAND * 100}vh / var(--ui-zoom, 1))`);
    expect(rule).toContain('height: calc(100vh / var(--ui-zoom, 1))');
    // The field writes --cell on this element after every layout: a size that reads it is a loop.
    expect(rule).not.toContain('--cell');
    expect(band).not.toContain('--cell');
    const backdrop = readFileSync(new URL('../src/art/Backdrop.tsx', import.meta.url), 'utf8');
    expect(backdrop).toContain('under={wantsImage || column ? undefined : GROUND_BAND}');
  });

  // The window sizes a person can have, at every Detail: the real default starts from 4 px cells.
  const sizes: [number, number][] = [];
  for (let w = 800; w <= 3840; w += 37) for (let h = 600; h <= 2160; h += 29) sizes.push([w, h]);
  for (const [w, h] of [[802, 869], [1280, 800], [1440, 900], [1600, 900], [1920, 1080], [2560, 1440], [3840, 2160]] as const) sizes.push([w, h]);
  const start = backdropCell(DEFAULT_BACKDROP.detail);

  it('the default Detail starts from the picture’s cell', () => {
    expect(start).toBe(GROUND_IMAGE_CELL);
  });

  it('is on the band’s grid at every window size with the real defaults: one cell, the band’s rows', () => {
    for (const [w, h] of sizes) {
      const band = ditherLayout(w, h * GROUND_BAND, start);
      const ground = fieldLayout('dither', false, w, h, 1, start, undefined, GROUND_BAND);
      expect(ground.cell, `${w}x${h}`).toBe(band.cell);
      // The band's first row starts where its box does, 36% of the window down; a row of the ground starts there.
      const top = ground.top ?? 0;
      expect(top).toBeLessThanOrEqual(0);
      expect(top).toBeGreaterThan(-ground.cell);
      const rowsAbove = (h - h * GROUND_BAND - top) / ground.cell;
      expect(Math.abs(rowsAbove - Math.round(rowsAbove)), `${w}x${h}`).toBeLessThan(1e-6);
      // And it covers its box.
      expect(top + ground.cssH).toBeGreaterThanOrEqual(h);
      expect(ground.cssW).toBe(Math.ceil(w / band.cell) * band.cell);
    }
    // The sizes the review named, where a cap of the ground's own gave another cell than the band's.
    expect(overLayout(1920, 1080, start, GROUND_BAND).cell).toBe(ditherLayout(1920, 1080 * GROUND_BAND, start).cell);
    expect(overLayout(1920, 1080, start, GROUND_BAND).cell).toBe(8);
  });

  it('comes to one cell and stays there: laying out again from what it was given changes nothing', () => {
    // What the host does: it lays the field out for the box it measured and writes the cell back on
    // itself. The box is the window (session.css), whatever the cell: the same input, the same answer.
    // The old box was 64vh + 36vh rounded up to the cell it had just written, and at 802 x 869 with
    // the default Detail that went 4, 5, 4, 5 for ever.
    for (const detail of [0, 30, 60, DEFAULT_BACKDROP.detail, 100]) {
      const c = backdropCell(detail);
      for (const [w, h] of sizes) {
        const a = fieldLayout('dither', false, w, h, 1, c, undefined, GROUND_BAND);
        // The cell written back does not reach the box, so the second layout has the same input; and
        // even started from the cell it came to, it stays.
        const b = fieldLayout('dither', false, w, h, 1, c, undefined, GROUND_BAND);
        expect(b).toEqual(a);
        expect(fieldLayout('dither', false, w, h, 1, a.cell, undefined, GROUND_BAND).cell, `${w}x${h}@${c}`).toBe(a.cell);
      }
    }
    const old = (cell: number) => ditherLayout(802, 869 * 0.64 + Math.ceil((869 * 0.36) / cell) * cell, start, 44000).cell;
    expect(old(4)).toBe(5);
    expect(old(5)).toBe(4);
  });
});

describe('the edge beside the column', () => {
  it('dissolves: the light rises step by step across the feather, never whole a few pixels in', () => {
    const f = field(look(column));
    // The column's edge wanders outward row by row (BAND_WANDER), so the feather begins a little further
    // out on most rows: past the widest wander the light is whole, and up to there it only rises.
    const past = lightAt(f, column[0] + column[1] + BAND_WANDER + 0.02);
    let last = 0;
    for (const k of [0.4, 0.55, 0.7, 0.85]) {
      const v = lightAt(f, column[0] + column[1] * k);
      expect(v).toBeGreaterThan(last);
      expect(v).toBeLessThan(past);
      last = v;
    }
    // A few pixels in there is next to nothing: the edge dissolves.
    expect(lightAt(f, column[0] + column[1] * 0.1)).toBeLessThan(past * 0.1);
  });

  it('behind the text a tone is left, far less than beside it, and it is tone: many levels', () => {
    expect(GROUND_COLUMN[2]).toBeGreaterThanOrEqual(0.8);
    expect(GROUND_COLUMN[2]).toBeLessThan(1);
    // A picture is one picture across the stage (round 11): behind the text a little under half of it, blurred.
    expect(GROUND_COLUMN_IMAGE[2]).toBeGreaterThanOrEqual(0.5);
    expect(GROUND_COLUMN_IMAGE[2]).toBeLessThan(0.7);
    expect(GROUND_IMAGE_LEVELS).toBeGreaterThanOrEqual(16);
    const f = field(look(chat));
    expect(f.levelsAt(ASPECT / 2, 6)).toBe(GROUND_IMAGE_LEVELS);
    expect(f.levelsAt(ASPECT / 2 + chat[0] + chat[1] + 0.01, 6)).toBe(6);
    const mid = f.levelsAt(ASPECT / 2 + chat[0] + chat[1] * 0.5, 6);
    expect(mid).toBeGreaterThan(6);
    expect(mid).toBeLessThan(GROUND_IMAGE_LEVELS);
    // A field with no column keeps its own levels.
    expect(field(look(null)).levelsAt(ASPECT / 2, 6)).toBe(6);
  });

  it('the light gathers in the column’s foot: more of it at the stage’s lower edge than where text is read', () => {
    const f = field(look(chat));
    const out = new Float32Array(4);
    const at = (y: number) => {
      let sum = 0;
      for (let dx = -0.3; dx <= 0.3; dx += 0.01) {
        f.shade(ASPECT / 2 + dx, y, out);
        sum += out[3];
      }
      return sum;
    };
    const plain = field(look(null));
    const whole = (y: number) => {
      let sum = 0;
      for (let dx = -0.3; dx <= 0.3; dx += 0.01) {
        plain.shade(ASPECT / 2 + dx, y, out);
        sum += out[3];
      }
      return sum;
    };
    // Share of the light the column lets through, high on the stage and at its foot.
    // (inside the band, round 7: above it a pattern has no light at all)
    const high = at(0.72) / Math.max(1e-6, whole(0.72));
    const low = at(0.99) / Math.max(1e-6, whole(0.99));
    expect(high).toBeGreaterThan(0);
    expect(high).toBeLessThan(0.35);
    expect(low).toBeGreaterThan(high * 2);
  });

  it('no part of a pattern beside the column is a hot spot', () => {
    const f = field(look(chat));
    const out = new Float32Array(4);
    let top = 0;
    for (let y = 0.02; y < 1; y += 0.02)
      for (let x = 0.02; x < ASPECT; x += 0.02) {
        f.shade(x, y, out);
        if (out[3] > top) top = out[3];
      }
    expect(top).toBeLessThan(0.62);
  });
});

describe('a composed field (round 4)', () => {
  it('is one band low on the stage (round 7): its peak under the dock in the middle, nothing in the upper stage, the two sides mirrored (round 13)', () => {
    const A = 1.4;
    // Nothing above the band: the upper 35% of the stage holds none of a pattern's light, at either side.
    for (const x of [0, 0.1, 0.5, 0.9, 1]) for (const y of [0, 0.2, 0.35]) expect(groundBand(x, y, A)).toBe(0);
    // The peak is on the stage's lower edge, in the middle, under the dock (the send key has a hollow of its own).
    let best = [0, 0];
    for (let x = 0; x <= 1.0001; x += 0.01) if (groundBand(x, 1, A) > best[1]) best = [x, groundBand(x, 1, A)];
    expect(best[0]).toBeGreaterThan(0.45);
    expect(best[0]).toBeLessThan(0.55);
    expect(best[1]).toBeGreaterThan(0.99);
    expect(groundBand(0.72, 0.97, A)).toBeLessThan(groundBand(0.5, 0.97, A));
    // It falls off upward and sideways, never to a step: neighbours 1% apart differ by less than 0.06.
    for (let x = 0; x <= 1; x += 0.05) for (let y = 0.3; y < 1; y += 0.01) expect(Math.abs(groundBand(x, y, A) - groundBand(x, y + 0.01, A))).toBeLessThan(0.06);
    for (let y = 0.4; y <= 1; y += 0.05) for (let x = 0; x < 1; x += 0.01) expect(Math.abs(groundBand(x, y, A) - groundBand(x + 0.01, y, A))).toBeLessThan(0.06);
    // Mirrored (round 13): leaning left with an arm, it lit the left gutter a third brighter than the right.
    for (const x of [0.02, 0.1, 0.25, 0.4]) for (const y of [0.55, 0.7, 0.85, 0.97]) expect(groundBand(x, y, A)).toBeCloseTo(groundBand(1 - x, y, A), 6);
    // A tall stage (a tablet upright): the band is no taller than a share of its width.
    expect(groundBand(0.45, 0.5, 0.7)).toBe(0);
    expect(groundBand(0.45, 0.9, 0.7)).toBeGreaterThan(0.3);
  });

  it('blooms in the column where the look says so, and nowhere else', () => {
    const at = (l: Look, y: number) => {
      const f = field(l);
      const out = new Float32Array(4);
      f.shade(ASPECT / 2, y, out);
      return out[3];
    };
    const plain = look(chat);
    const bloomed: Look = { ...look(chat), bloom: [0.5, 0.2, 0.6] };
    let more = 0;
    for (let y = 0.35; y < 0.65; y += 0.02) more += at(bloomed, y) - at(plain, y);
    expect(more).toBeGreaterThan(0);
    // Outside its radius the column is as it was.
    for (const y of [0.1, 0.2, 0.25]) expect(at(bloomed, y)).toBe(at(plain, y));
  });

  it('the low light is the field’s own cells, off the middle and tilted, and tone only past it', () => {
    // Centre 0.3 up, radius 0.12 tall, shifted right 0.2, 0.5 wide, tilted 9 degrees.
    const l: Look = { ...look(chat), bloom: [0.3, 0.12, 0.6, 0.2, 0.5, 9] };
    const f = new Field(l);
    f.step(l, 0, ASPECT);
    const cx = ASPECT / 2 + 0.2;
    // At its centre the levels are the field's own few (cells); above it the column's tone.
    expect(f.bloomLevels(cx, 0.7, GROUND_IMAGE_LEVELS, GROUND_LEVELS)).toBe(GROUND_LEVELS);
    expect(f.bloomLevels(cx, 0.4, GROUND_IMAGE_LEVELS, GROUND_LEVELS)).toBe(GROUND_IMAGE_LEVELS);
    // Off the middle: the stage's own middle at the same height takes less of it than the light's centre.
    expect(f.bloomShape(ASPECT / 2 - 0.25, 0.7)).toBeLessThan(f.bloomShape(cx, 0.7));
    // Tilted: its left end lies higher than its right.
    expect(f.bloomShape(cx - 0.4, 0.66)).toBeGreaterThan(f.bloomShape(cx - 0.4, 0.74));
    expect(f.bloomShape(cx + 0.4, 0.74)).toBeGreaterThan(f.bloomShape(cx + 0.4, 0.66));
    const rows = f.bloomRows()!;
    expect(rows[0]).toBeLessThan(0.7 - 0.12);
    expect(rows[1]).toBeGreaterThan(0.7 + 0.12);
  });

  it('the band is tone above its crest and the weave of the ground under it', () => {
    const l: Look = { ...look(null, false), variant: 'streak', band: [0.8, 0.3, 0.3] };
    const f = field(l);
    // The band is the canvas's lowest 30%: its crest stands near the middle of it.
    expect(f.bandLevels(0.72, 4)).toBe(GROUND_IMAGE_LEVELS);
    expect(f.bandLevels(0.99, 4)).toBe(GROUND_LEVELS);
    // A field with no band keeps its own.
    expect(field(look(null, false)).bandLevels(0.5, 4)).toBe(4);
  });

  it('a picture in a chat: its sides evened out, its light behind the column, its foot the dock’s, no lifted colour under glass', () => {
    // One side four times as bright as the other: the bright side comes down to IMAGE_SIDES times the dark one.
    const w = 40;
    const h = 10;
    const lum = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) lum[y * w + x] = x < w / 2 ? 0.1 : 0.4;
    const [l, r] = sideGains({ w, h, lum });
    expect(l).toBe(1);
    expect((0.4 * r) / 0.1).toBeCloseTo(IMAGE_SIDES);
    // Sides already close are left alone.
    expect(sideGains({ w, h, lum: new Float32Array(w * h).fill(0.3) })).toEqual([1, 1]);
    // The ground centres a picture's light behind the column and quiets its colour; the person's focus stays home's.
    const backdrop = readFileSync(new URL('../src/art/Backdrop.tsx', import.meta.url), 'utf8');
    expect(backdrop).toContain('spot={[wantsImage ? 0.5 : cfg.focus.x');
    expect(backdrop).toContain('imageSides={wantsImage ? GROUND_IMAGE_CALM : 0}');
    // A picture's foot no taller than the dock: lines read just above the composer stand on the column's ink.
    expect(GROUND_COLUMN_IMAGE[3]).toBeLessThanOrEqual(200);
    // The glass over a picture frosts without lifting its colour.
    const art = readFileSync(new URL('../src/art/art.css', import.meta.url), 'utf8');
    const rule = /:root\[data-picture\]\s*\{\s*--blur-pane:\s*blur\(22px\) saturate\((\d+)%\)/.exec(art);
    expect(rule).not.toBeNull();
    expect(Number(rule![1])).toBeLessThanOrEqual(100);
  });

  it('a picture in the Dither style has a pattern’s few levels and two more (dithered, tests/backdrop-fx.test.ts)', () => {
    expect(IMAGE_LEVELS).toBeGreaterThanOrEqual(6);
    expect(IMAGE_LEVELS).toBeLessThanOrEqual(12);
  });

  it('finds the void under a short conversation and nothing under a long one', () => {
    expect(voidOf(300, 760, 880)).toMatchObject({ h: 456, y: 880 - 760 + 228 });
    expect(voidOf(760 - VOID_MIN + 30, 760, 880)).toBeNull();
    expect(voidOf(900, 760, 880)).toBeNull();
    const rest = bloomOf(voidOf(300, 760, 880), false)!;
    const work = bloomOf(voidOf(300, 760, 880), true)!;
    expect(rest[2]).toBeCloseTo(BLOOM_DEPTH);
    expect(work[2]).toBeCloseTo(BLOOM_DEPTH_WORKING);
    // Never under text: the tilted ellipse's top stays BLOOM_CLEAR under the last line (the void's top, 880 - 300 above the lower edge).
    const [y, ry, , shift, rx, tilt] = rest;
    expect(y + bloomReach(rx, ry, tilt)).toBeLessThanOrEqual(880 - 300 - BLOOM_CLEAR + 1);
    // A low light, not a round blob: below the void's middle, wider than tall; centred and level since round 14 (shifted
    // right and tilted it leaned the dock's row right, 0.85 left to right in r21 D03).
    expect(y).toBeLessThan(880 - 760 + 228);
    expect(shift).toBe(0);
    expect(rx).toBeGreaterThan(1.5 * ry);
    expect(tilt).toBe(0);
    // A tablet's narrower column: a narrower light.
    expect(bloomOf(voidOf(300, 760, 880), false, 600)![4]).toBeLessThan(rx);
    expect(bloomOf(null, true)).toBeNull();
  });

  it('keeps a void per chat: another chat’s view, or one that goes, never moves or clears this chat’s', () => {
    const a = {};
    const b = {};
    const v = voidOf(300, 760, 880)!;
    sayVoid('one', v, a);
    // A chat built beside it (or the chat a switch leaves) says its own.
    sayVoid('two', voidOf(200, 760, 880), b);
    expect(voidNow('one')).toEqual(v);
    // The view that goes clears its own entry only.
    sayVoid('two', null, b);
    expect(voidNow('two')).toBeNull();
    expect(voidNow('one')).toEqual(v);
    // Two views of one chat (the one arriving, then the one leaving unmounts): the newer one owns the entry.
    const next = {};
    sayVoid('one', v, next);
    sayVoid('one', null, a);
    expect(voidNow('one')).toEqual(v);
    sayVoid('one', null, next);
    expect(voidNow('one')).toBeNull();
    // The conversation says nothing from a view built ahead of its click, and under its chat's id.
    const tl = readFileSync(new URL('../src/features/timeline/Timeline.tsx', import.meta.url), 'utf8');
    expect(tl).toContain('useTellVoid(sessionId, scroller, content, loaded && !ahead)');
    const view = readFileSync(new URL('../src/features/session/SessionView.tsx', import.meta.url), 'utf8');
    expect(view).toContain('useVoid(sessionId)');
  });
});

describe('a picture in a chat (round 6)', () => {
  // A picture of the field's own: the brightness per pixel as `Field` keeps a decoded picture (field.ts
  // ImagePixels), handed in where the canvas would rasterize one (there is no canvas here).
  const W = 160;
  const PH = 100;
  const picture = (at: (x: number, y: number) => number) => {
    const lum = new Float32Array(W * PH);
    const rgb = new Float32Array(W * PH * 3);
    for (let y = 0; y < PH; y++)
      for (let x = 0; x < W; x++) {
        const v = at(x, y);
        lum[y * W + x] = v;
        rgb.fill(v, (y * W + x) * 3, (y * W + x) * 3 + 3);
      }
    return { w: W, h: PH, aspect: ASPECT, lum, rgb };
  };
  const pictureField = (px: ReturnType<typeof picture>, col: readonly number[], bloom: Look['bloom'] = null) => {
    const l: Look = {
      variant: 'streaks',
      palette: 'ember',
      focus: [0.5, 0.5],
      gain: 1,
      speed: 0,
      seed: 3.7,
      full: true,
      react: 0,
      spot: [0.5, 0.5, 1],
      imageSides: GROUND_IMAGE_CALM,
      column: [col[0] / 2 / H, col[1] / H, col[2], col[3] == null ? undefined : col[3] / H, col[4]],
      bloom,
    };
    const f = new Field(l);
    f.setImage({ width: W, height: PH } as never);
    (f as unknown as { px: unknown }).px = px;
    f.step(l, 0, ASPECT);
    return f;
  };
  const vAt = (f: Field, xPx: number, py = 0.4) => {
    const out = new Float32Array(4);
    f.shade(ASPECT / 2 + xPx / H, py, out);
    return out[3];
  };
  const even = picture(() => 0.7);
  /** How much of the picture's light stands `xPx` from the centre: against the same picture with no column worth the name. */
  const shareAt = (col: readonly number[], xPx: number) => vAt(pictureField(even, col), xPx) / vAt(pictureField(even, [0.1, 0.1, 1e-4]), xPx);

  it('keeps the column at its depth up to its air outside the text, and only then comes up', () => {
    const edge = READING_COLUMN / 2;
    const inside = 1 - GROUND_COLUMN_IMAGE[2];
    expect(shareAt(GROUND_COLUMN_IMAGE, 0)).toBeLessThanOrEqual(inside + 1e-3);
    expect(shareAt(GROUND_COLUMN_IMAGE, edge)).toBeLessThanOrEqual(inside + 1e-3);
    expect(shareAt(GROUND_COLUMN_IMAGE, edge + GROUND_IMAGE_AIR)).toBeLessThanOrEqual(inside + 1e-3);
    // Beyond, it comes up over the feather to the picture's whole light.
    expect(shareAt(GROUND_COLUMN_IMAGE, edge + GROUND_IMAGE_AIR + GROUND_IMAGE_FEATHER / 2)).toBeGreaterThan(inside + 0.4 * (1 - inside));
    expect(shareAt(GROUND_COLUMN_IMAGE, edge + GROUND_IMAGE_AIR + GROUND_IMAGE_FEATHER + 4)).toBeCloseTo(1, 3);
    // A tablet's narrower column keeps the same air.
    expect(groundColumn(600, true, false)[0]).toBe(600 + 2 * GROUND_IMAGE_AIR);
  });

  it('a stage counts as roomy for a picture only where its edge shows most of the picture', () => {
    // At the picture's own threshold the stage's edge shows as much as a pattern's does at its own.
    const at = groundNarrow(READING_COLUMN, true);
    expect(at).toBe(READING_COLUMN + 2 * (GROUND_IMAGE_AIR + 0.8 * GROUND_IMAGE_FEATHER));
    expect(shareAt(GROUND_COLUMN_IMAGE, at / 2)).toBeGreaterThan(0.85);
    // Round 11: a picture's feather fits the stage's flank (pictureFeather, tests/picture-atmosphere.test.ts), so a
    // narrow stage is no special case for it: the narrow column is the roomy one.
    // A narrow stage's picture keeps the dock's foot: the lines just above the composer stand on the column's ink.
    expect(GROUND_COLUMN_IMAGE_NARROW[3]).toBe(GROUND_IMAGE_FOOT);
  });

  it('in the void under a short conversation the picture keeps its own drawing; behind text it is a glow', () => {
    // Stripes 2 px wide in the picture's pixels: drawn, they swing from dark to light; blurred, they are one tone.
    const stripes = picture((x) => (x % 4 < 2 ? 0.9 : 0.2));
    const swing = (f: Field, py: number) => {
      let lo = Infinity;
      let hi = 0;
      for (let x = -60; x <= 60; x += 1.5) {
        const v = vAt(f, x, py);
        lo = Math.min(lo, v);
        hi = Math.max(hi, v);
      }
      return hi > 0 ? (hi - lo) / hi : 0;
    };
    // The void: a low light 0.22 of the stage above its lower edge, in the column's middle.
    const bloom: Look['bloom'] = [0.22, 0.1, 0.5, 0, 0.3, 0];
    const open = pictureField(stripes, GROUND_COLUMN_IMAGE, bloom);
    const shut = pictureField(stripes, GROUND_COLUMN_IMAGE);
    expect(swing(open, 1 - 0.22)).toBeGreaterThan(0.3);
    expect(swing(shut, 1 - 0.22)).toBeLessThan(0.05);
    // Above the void, where text is read, the column stays a glow with the void open too.
    expect(swing(open, 0.3)).toBeLessThan(0.05);
  });
});

describe('the review of round 4', () => {
  const backdrop = readFileSync(new URL('../src/art/Backdrop.tsx', import.meta.url), 'utf8');
  const fieldSrc = readFileSync(new URL('../src/art/DitherField.tsx', import.meta.url), 'utf8');

  it('the band stands aside for a picture only while the ground draws it', () => {
    const image = { ...DEFAULT_BACKDROP, source: 'image' as const, image: 'abcdef12' };
    expect(bandHidden(image, true)).toBe(true);
    // Still decoding, or its file gone: the ground draws nothing, the band is the chat's light and its signal.
    expect(bandHidden(image, false)).toBe(false);
    // Home's Amount at nothing, or the Sessions amount at nothing: no ground either.
    expect(bandHidden({ ...image, amount: 0, sessionAmount: 40 }, true)).toBe(false);
    expect(bandHidden({ ...image, sessionAmount: 0 }, true)).toBe(false);
    expect(bandHidden({ ...DEFAULT_BACKDROP, image: 'abcdef12' }, true)).toBe(false);
    expect(bandHidden({ ...image, image: null }, true)).toBe(false);
    // Hidden, it holds no field awake through a turn.
    expect(backdrop).toContain("awake={working && surface === 'session' && !hidden}");
  });

  it('over a picture the band stays mounted at rest: faded out and still, never taken out and made again', () => {
    expect(backdrop).not.toMatch(/cfg\.source === 'image' && cfg\.image && !glowing && !awaiting\) return null/);
    expect(backdrop).toContain('opacity={hidden ? 0 :');
    expect(backdrop).toContain('still={common.still || hidden}');
    expect(backdrop).toContain('speed={hidden ? 0 :');
  });

  it('a change of the cell cap alone lays the canvas out again', () => {
    expect(fieldSrc).toContain('}, [tex, cell, image != null, cells, under]);');
    expect(fieldSrc).toContain('const key = `${t}/${img}/${cap}/${under}`;');
  });

  it('a picture keeps the person’s Style and Detail, on home, in a chat and in both of Settings’ previews', () => {
    // No texture or cell is forced on a picture: the Dither style is the pattern's cells, without the screen.
    expect(backdrop).not.toContain("texture: 'dither' as const");
    expect(backdrop).not.toContain('GROUND_IMAGE_CELL');
    expect(backdrop).toContain("const tonal = wantsImage && cfg.style === 'dither';");
    expect(backdrop).toContain("{...(wantsImage && cfg.style === 'dither' ? { grid: false } : null)}");
    // Settings' home preview is the home path, and the miniature's own column does not turn the picture off.
    expect(backdrop).toContain("surface === 'home' || surface === 'onboarding' || surface === 'preview'");
    expect(backdrop).not.toContain('wantsImage && !column');
    // Detail is the cell: 4 px at the default, finer above it, coarser below.
    expect(backdropCell(100)).toBeLessThan(GROUND_IMAGE_CELL);
    expect(backdropCell(60)).toBeGreaterThan(GROUND_IMAGE_CELL);
    // Soft with a picture is its own renderer at the stage's size, whatever the cells.
    expect(fieldLayout('soft', true, 1440, 900, 1, 4, 160000)).toMatchObject({ cssW: 1440, cssH: 900 });
  });

  it('a still picture follows no pointer on home', () => {
    expect(backdrop).toContain('pointer={common.pointer && moving}');
  });

  it('a bloom that moves alone draws its own rows again, and anything else the whole frame', () => {
    const base: Look = { ...look(chat), speed: 0, bloom: [0.3, 0.15, 0.4] };
    const f = new Field(base);
    let t = 0;
    const step = (l: Look) => f.step(l, (t += 60), ASPECT);
    step(base);
    expect(f.bloomSpan).toBeNull();
    // Settled: nothing moves, nothing is drawn again.
    for (let i = 0; i < 40; i++) step(base);
    expect(f.bloomSpan).toEqual([1, 0]);
    // The void moved a step: the rows of where the bloom stood and where it stands, not the stage.
    const moved: Look = { ...base, bloom: [0.34, 0.17, 0.4] };
    step(moved);
    const span = f.bloomSpan!;
    expect(span).not.toBeNull();
    expect(span[0]).toBeLessThanOrEqual(1 - 0.3 - 0.15);
    expect(span[1]).toBeGreaterThanOrEqual(1 - 0.3 + 0.15);
    expect(span[1] - span[0]).toBeLessThan(0.45);
    // Anything else that changes with it is a whole frame: the light, the column, a beat.
    for (let i = 0; i < 40; i++) step(moved);
    step({ ...moved, gain: 1.2, bloom: [0.3, 0.15, 0.4] });
    expect(f.bloomSpan).toBeNull();
    for (let i = 0; i < 80; i++) step({ ...moved, gain: 1.2 });
    expect(f.bloomSpan).not.toBeNull();
    step({ ...moved, gain: 1.2, column: [chat[0] * 0.8, chat[1], chat[2], chat[3], chat[4]] });
    expect(f.bloomSpan).toBeNull();
    for (let i = 0; i < 5; i++) step({ ...moved, gain: 1.2 });
    f.beat('send', 0.5, 0.5, 1, t);
    step({ ...moved, gain: 1.2, bloom: [0.5, 0.2, 0.4] });
    expect(f.bloomSpan).toBeNull();
  });
});

describe('home', () => {
  it('its light reaches higher at a low strength, and a chat ground keeps its own', () => {
    const top = (l: Look) => {
      const f = field(l);
      const out = new Float32Array(4);
      let sum = 0;
      for (let x = 0.05; x < ASPECT; x += 0.05) for (const y of [0.05, 0.15, 0.25]) (f.shade(x, y, out), (sum += out[3]));
      return sum;
    };
    const home: Look = { ...look(null), spot: [0.62, 1, 0.72] };
    expect(top({ ...home, rise: 0.6 })).toBeGreaterThan(top(home) * 1.2);
    // Near the focus nothing changes: it adds only where the light was falling off.
    const at = (l: Look) => {
      const f = field(l);
      const out = new Float32Array(4);
      f.shade(ASPECT * 0.62, 0.98, out);
      return out[3];
    };
    expect(at({ ...home, rise: 0.6 })).toBeCloseTo(at(home), 2);
    // A chat's ground (a column) has no rise.
    const ground: Look = { ...look(chat), spot: [0.62, 1, 0.72] };
    expect(top({ ...ground, rise: 0.6 })).toBe(top(ground));
    const backdrop = readFileSync(new URL('../src/art/Backdrop.tsx', import.meta.url), 'utf8');
    expect(backdrop).toContain('rise={stage && !wantsImage ? (homeDefault(cfg) ? HOME_RISE_DEFAULT : HOME_RISE) : 0}');
  });

  it('the call to sign in is one bare chip of the home chips’ row, no box and no line of its own (round 14)', () => {
    const tsx = readFileSync(new URL('../src/features/composer/Controls.tsx', import.meta.url), 'utf8');
    expect(tsx).toContain('className="hc hc-connect"');
    expect(tsx).toContain('to {PROVIDER_NAME[agent]}');
    const home = readFileSync(new URL('../src/features/home/Home.tsx', import.meta.url), 'utf8');
    expect(home).not.toContain('ConnectBanner');
  });
});

describe('the band, lifted and without a straight edge (round 7, second pass)', () => {
  it('home draws the untouched default under the composer and leaves a focus the person set alone', async () => {
    const { homeSpot, HOME_FOCUS } = await import('../src/art/backdrop-look');
    expect(homeSpot(DEFAULT_BACKDROP)).toEqual([...HOME_FOCUS]);
    expect(HOME_FOCUS[0]).toBeLessThan(0.5);
    expect(HOME_FOCUS[1]).toBeGreaterThan(0.7);
    expect(HOME_FOCUS[2]).toBeLessThan(DEFAULT_BACKDROP.reach / 100);
    expect(homeSpot({ ...DEFAULT_BACKDROP, focus: { x: 0.2, y: 0.3 } })).toEqual([0.2, 0.3, DEFAULT_BACKDROP.reach / 100]);
    expect(homeSpot({ ...DEFAULT_BACKDROP, reach: 40 })).toEqual([DEFAULT_BACKDROP.focus.x, DEFAULT_BACKDROP.focus.y, 0.4]);
  });

  it('the column’s edge wanders inside the band: where the light begins beside the text differs from row to row, never inside the text’s air', () => {
    const f = field(look(chat));
    const out = new Float32Array(4);
    const edge = chat[0];
    const starts: number[] = [];
    for (let y = 0.62; y < 0.8; y += 0.01) {
      // Nothing in the text's own air.
      f.shade(ASPECT / 2 - edge + 0.004, y, out);
      const inside = out[3];
      f.shade(ASPECT / 2 - edge - chat[1] - 0.12, y, out);
      expect(out[3]).toBeGreaterThanOrEqual(inside);
      let x = edge;
      for (; x < edge + chat[1] + 0.12; x += 0.004) {
        f.shade(ASPECT / 2 - x, y, out);
        if (out[3] > inside + 0.03) break;
      }
      starts.push(x);
    }
    expect(Math.max(...starts) - Math.min(...starts)).toBeGreaterThan(0.02);
  });
});

describe('the whole stage carries the field (round 8)', () => {
  // The chat's ground as the default gives it: a faint field over the rest of the stage (Look.upper).
  const withUpper = (upper: number): Look => ({ ...look(chat), upper });
  const sum = (f: Field, xs: number[], ys: number[]) => {
    const out = new Float32Array(4);
    let s = 0;
    for (const x of xs) for (const y of ys) (f.shade(x, y, out), (s += out[3]));
    return s;
  };
  const range = (a: number, b: number, n = 24) => Array.from({ length: n }, (_, i) => a + ((b - a) * (i + 0.5)) / n);
  const edge = chat[0];
  /** The upper two thirds, outside the column (both flanks past the feather) and under the text. */
  const flank = [...range(0.02, ASPECT / 2 - edge - chat[1]), ...range(ASPECT / 2 + edge + chat[1], ASPECT - 0.02)];
  const text = range(ASPECT / 2 - edge + 0.02, ASPECT / 2 + edge - 0.02);
  const upperRows = range(0.08, 0.6, 16);

  it('outside the column the upper stage is never flat ink; without the faint field it is as round 7 left it', async () => {
    const { GROUND_UPPER } = await import('../src/art/ground');
    expect(sum(field(withUpper(0)), flank, range(0.04, 0.34, 8))).toBe(0);
    const lit = sum(field(withUpper(GROUND_UPPER)), flank, upperRows);
    expect(lit).toBeGreaterThan(0);
    // Lit cells over most of the upper flank, sampled finely across the drift's patches.
    const f = field(withUpper(GROUND_UPPER));
    const out = new Float32Array(4);
    let on = 0;
    let n = 0;
    for (const x of flank) for (const y of upperRows) (f.shade(x, y, out), n++, out[3] > 0 && on++);
    expect(on / n).toBeGreaterThan(0.5);
  });

  it('behind the text the faint field is a share, far less than beside it', async () => {
    const { GROUND_UPPER, UPPER_IN } = { ...(await import('../src/art/ground')), ...(await import('../src/art/field')) };
    const f = field(withUpper(GROUND_UPPER));
    const beside = sum(f, flank, upperRows) / flank.length;
    const under = sum(f, text, upperRows) / text.length;
    expect(under).toBeGreaterThan(0);
    expect(under).toBeLessThan(beside * (UPPER_IN + 0.2));
  });

  it('the band falls off with the distance from the column, so its crest is never on the stage’s sides', async () => {
    const { BAND_REACH } = await import('../src/art/field');
    // Round 15: 0.15 (was 0.22), the lower corners no longer glow like light leaking in at the sheet's corners.
    expect(BAND_REACH).toBeGreaterThanOrEqual(0.12);
    expect(BAND_REACH).toBeLessThan(0.5);
    const f = field(look(chat));
    const low = range(0.86, 0.98, 6);
    const near = sum(f, range(ASPECT / 2 - edge - chat[1] - 0.06, ASPECT / 2 - edge - chat[1]), low);
    const far = sum(f, range(0.02, 0.08), low);
    expect(far).toBeLessThan(near);
  });

  it('the send key stands in a hollow, and the attach disc in its twin (round 14): the column’s two ends low on the stage hold the same light, less than between them', async () => {
    const { KEY_AT } = await import('../src/art/field');
    const out = new Float32Array(4);
    let right = 0;
    let left = 0;
    let between = 0;
    // Moments really spread over the drift: the clock set before the first step (one `step` moves it a quarter second at most).
    for (const clock of [37, 537, 1237]) {
      const l = look(chat);
      const f = new Field(l);
      Object.assign(f, { clock });
      f.step(l, 0, ASPECT);
      const y = 1 - chat[0] * KEY_AT[1];
      for (const d of [-0.01, 0, 0.01]) {
        f.shade(ASPECT / 2 + chat[0] * KEY_AT[0] + d, y, out);
        right += out[3];
        f.shade(ASPECT / 2 - chat[0] * KEY_AT[0] - d, y, out);
        left += out[3];
        f.shade(ASPECT / 2 + chat[0] * 0.4 + d, y, out);
        between += out[3];
      }
    }
    // One light at both ends (a lit left end was a spill at the sheet's corner beside the attach disc, T02).
    expect(left).toBeCloseTo(right, 6);
    expect(right).toBeLessThan(between);
  });

  it('no arm rises into a gutter (round 13): the left gutter at mid stage holds what the right does, nothing in the upper third', () => {
    const A = 1.4;
    expect(groundBand(0.2, 0.68, A)).toBeCloseTo(groundBand(0.8, 0.68, A), 6);
    expect(groundBand(0.45, 0.8, A)).toBeGreaterThan(groundBand(0.45, 0.6, A));
    for (const x of [0, 0.2, 0.5, 0.8, 1]) expect(groundBand(x, 0.3, A)).toBe(0);
  });

  it('the bloom rests on the dock: a low, flat light, never a round one in the middle of the void', () => {
    const v = voidOf(300, 760, 880)!;
    const [y, ry, , , rx] = bloomOf(v, false)!;
    expect(y).toBeLessThan(v.y - v.h / 2 + ry);
    // About three times as wide as tall (round 19: 2.9 at 208 px, its top a skyline, desk-r19.test.ts).
    expect(rx).toBeGreaterThan(2.8 * ry);
  });

  it('the waiting tone is an amber light: the token’s hue where it is clear, warmer (less green) as it dims, never olive; and its cells beside the column are fewer and clearer', async () => {
    const l: Look = { ...look(chat), palette: 'amber', clear: GROUND_WAITING_CLEAR };
    const f = field(l);
    const out = new Float32Array(4);
    const lut = f.lut;
    let n = 0;
    for (let x = 0.02; x < 0.3; x += 0.02)
      for (let y = 0.85; y < 1; y += 0.02) {
        f.shade(x, y, out);
        const r = out[0] - lut[0];
        const g = out[1] - lut[1];
        if (r < 0.02) continue;
        n++;
        // Never the green of a dark yellow (olive, mustard: at 0.7 and over a dim cell read so, the r20 critic),
        // never the red of the ember palette (Claude Code's own, about 0.3).
        expect(g / r).toBeGreaterThan(0.55);
        expect(g / r).toBeLessThan(0.86);
      }
    expect(n).toBeGreaterThan(0);
    // The ramp: green to red over the ink rises with the light, from the warm body (about 0.6) to the token's own
    // at the clear end (--amber, oklch(0.84 0.135 82), is rgb(246, 193, 89): about 0.77).
    const ratio = (i: number) => (lut[i * 3 + 1] - lut[1]) / (lut[i * 3] - lut[0]);
    expect(ratio(40)).toBeLessThan(0.64);
    expect(ratio(40)).toBeGreaterThan(0.55);
    for (let i = 40; i < 200; i += 8) expect(ratio(i + 8)).toBeGreaterThanOrEqual(ratio(i) - 0.002);
    expect(ratio(190)).toBeGreaterThan(0.7);
    expect(ratio(190)).toBeLessThan(0.86);
    // Beside the column (the column's tone there is the pattern's own levels), measured over the 8x8 ordered
    // dither as the renderer lights it: waiting, fewer cells are lit and each is a clearer step, the same light in all.
    const { ditherSteps, GROUND_LEVELS } = await import('../src/art/field');
    const bayer = Array.from({ length: 64 }, (_, i) => (i + 0.5) / 64 - 0.5);
    const cells = (m: number, wait: number) => {
      const lv = ditherSteps(GROUND_LEVELS, m, GROUND_LEVELS, GROUND_LEVELS, wait);
      const lit = bayer.map((b) => Math.floor(m * lv + b + 0.5)).filter((k) => k > 0);
      return { lit: lit.length, step: 1 / lv, mean: lit.reduce((a, k) => a + k / lv, 0) / 64 };
    };
    for (const m of [0.03, 0.06, 0.12]) {
      const work = cells(m, 0);
      const wait = cells(m, 1);
      expect(wait.lit).toBeLessThan(work.lit);
      expect(wait.step).toBeGreaterThan(work.step * 2);
      expect(Math.abs(wait.mean - m)).toBeLessThan(0.6 / 64 + wait.step / 64);
      // Half way through the switch, half way between: no step in the texture.
      const mid = ditherSteps(GROUND_LEVELS, m, GROUND_LEVELS, GROUND_LEVELS, 0.5);
      expect(mid).toBeLessThan(ditherSteps(GROUND_LEVELS, m, GROUND_LEVELS, GROUND_LEVELS, 0));
      expect(mid).toBeGreaterThan(ditherSteps(GROUND_LEVELS, m, GROUND_LEVELS, GROUND_LEVELS, 1));
    }
  });

  it('the switch to waiting and back eases: the upper stage’s faint field and the waiting steps change over frames, never in one', async () => {
    const { GROUND_UPPER, GROUND_UPPER_WAITING } = await import('../src/art/ground');
    const working: Look = { ...look(chat), upper: GROUND_UPPER };
    const waiting: Look = { ...look(chat), palette: 'amber', clear: GROUND_WAITING_CLEAR, upper: GROUND_UPPER_WAITING, speed: 0 };
    const f = new Field(working);
    const out = new Float32Array(4);
    // The upper stage beside the column, where only the faint field lights.
    const upper = () => {
      let sum = 0;
      for (let y = 0.1; y < 0.5; y += 0.04) for (let x = 0.02; x < 0.4; x += 0.03) {
        f.shade(x, y, out);
        sum += out[3];
      }
      return sum;
    };
    // The ground draws about every 60 ms.
    let now = 0;
    for (let i = 0; i < 5; i++) f.step(working, (now += 60), ASPECT);
    const lit = upper();
    expect(lit).toBeGreaterThan(0);
    expect(f.waitK).toBe(0);
    const seen: number[] = [];
    const waits: number[] = [];
    for (let i = 0; i < 40; i++) {
      f.step(waiting, (now += 60), ASPECT);
      seen.push(upper());
      waits.push(f.waitK);
    }
    // No frame takes more than a quarter of it, and it is gone within the switch (2.4 s).
    let prev = lit;
    for (const v of seen) {
      expect(prev - v).toBeLessThan(lit * 0.25);
      prev = v;
    }
    expect(seen.at(-1)).toBeLessThan(lit * 0.05);
    expect(waits[0]).toBeGreaterThan(0);
    expect(waits[0]).toBeLessThan(0.3);
    expect(waits.at(-1)).toBe(1);
    // And back: the faint field returns over frames too.
    f.step(working, (now += 60), ASPECT);
    expect(upper()).toBeLessThan(lit * 0.3);
    expect(f.waitK).toBeGreaterThan(0.7);
  });
});

describe('a picture in a chat (round 8)', () => {
  // 7 Dec: a picture in the Dither style is dithered in crisp cells as a pattern is (the owner saw no dither in the
  // smoothed fine tone); the dither itself is run in tests/backdrop-fx.test.ts.
  it('keeps its cells crisp as a pattern does, and only a picture is drawn without the screen', () => {
    const css = readFileSync(new URL('../src/art/art.css', import.meta.url), 'utf8');
    expect(css).not.toContain('dither-fine');
    expect(css).toMatch(/\.dither canvas \{\s*display: block;\s*image-rendering: pixelated;/);
    const backdrop = readFileSync(new URL('../src/art/Backdrop.tsx', import.meta.url), 'utf8');
    expect(backdrop.match(/grid: false/g)?.length).toBe(2);
    expect(backdrop).toContain('{...(tonal ? { grid: false } : null)}');
    expect(backdrop).not.toContain('dither-fine');
  });

  it('is let through the column under a short conversation at a share of a pattern’s bloom', async () => {
    const { GROUND_IMAGE_BLOOM } = await import('../src/art/ground');
    expect(GROUND_IMAGE_BLOOM).toBeGreaterThan(0.3);
    expect(GROUND_IMAGE_BLOOM).toBeLessThan(0.8);
    const backdrop = readFileSync(new URL('../src/art/Backdrop.tsx', import.meta.url), 'utf8');
    expect(backdrop).toContain('bloom[2] * GROUND_IMAGE_BLOOM');
  });
});
