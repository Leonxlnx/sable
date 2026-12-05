import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ditherLayout, Field, GROUND_IMAGE_LEVELS, GROUND_LEVELS, groundLight, IMAGE_LEVELS, type Look } from '../src/art/field';
import { bloomOf, BLOOM_DEPTH, BLOOM_DEPTH_WORKING, sayVoid, VOID_MIN, voidNow, voidOf } from '../src/features/session/void';
import { GROUND_AIR, GROUND_CELLS, GROUND_COLUMN, GROUND_COLUMN_IMAGE, GROUND_FEATHER, GROUND_WAITING, groundAmount, groundReach, READING_COLUMN } from '../src/art/ground';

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
    // (and for the cap on its brightest part, and the fall of the light from the top left: most of the
    // backdrop's light on the left, never more of it, and clearly less on the right).
    expect(lightAt(f, -past)).toBeGreaterThanOrEqual(lightAt(plain, -past) * 0.6);
    expect(lightAt(f, -past)).toBeLessThanOrEqual(lightAt(plain, -past));
    expect(lightAt(f, past)).toBeLessThan(lightAt(f, -past) * 0.9);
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
});

describe('waiting on the person', () => {
  it('the ground steps back, stills and takes the waiting tone with the band, in the backdrop’s own branch', () => {
    expect(GROUND_WAITING).toBeGreaterThan(0);
    expect(GROUND_WAITING).toBeLessThan(0.7);
    const src = readFileSync(new URL('../src/art/Backdrop.tsx', import.meta.url), 'utf8');
    // A pattern lights fewer cells at their full warmth; only a picture is dimmed as a whole.
    expect(src).toContain('waiting ? gain * GROUND_WAITING : gain}');
    expect(src).toContain('opacity={waiting && wantsImage ? opacity * GROUND_WAITING : opacity}');
    expect(src).toContain('speed={moving && !waiting ?');
    expect(src).toContain("palette={waiting && !wantsImage ? 'amber' : palette}");
  });
});

describe('one set of numbers', () => {
  const css = readFileSync(new URL('../src/features/session/session.css', import.meta.url), 'utf8');
  const tokens = readFileSync(new URL('../src/styles/tokens.css', import.meta.url), 'utf8');

  it('the column is the token’s', () => {
    expect(tokens).toMatch(new RegExp(`--column: ${READING_COLUMN}px`));
  });

  it('the screen’s mask in session.css uses the column, its air and the feather', () => {
    const half = READING_COLUMN / 2 + GROUND_AIR;
    const far = half + GROUND_FEATHER;
    expect(css).toContain(`#000 calc(50% - ${far}px), transparent calc(50% - ${half}px), transparent calc(50% + ${half}px), #000 calc(50% + ${far}px)`);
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

  it('the ground’s canvas is as wide as the window, stands on the band’s edge and is taller by whole cells', () => {
    const rule = /\.session-ground > \.dither \{([^}]*)\}/.exec(css)?.[1] ?? '';
    const band = /\.session-light > \.dither \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(rule).toContain('width: calc(100vw / var(--ui-zoom, 1))');
    expect(band).toContain('width: calc(100vw / var(--ui-zoom, 1))');
    expect(rule).toContain('bottom: 0');
    expect(band).toContain('bottom: 0');
    expect(band).toContain('height: calc(64vh / var(--ui-zoom, 1))');
    expect(rule).toContain('height: calc(64vh / var(--ui-zoom, 1) + round(up, 36vh / var(--ui-zoom, 1), var(--cell, 8px)))');
  });

  it('keeps the band’s cell on a large window', () => {
    const band = ditherLayout(1920, 1080 * 0.64, 8);
    expect(ditherLayout(1920, 1080, 8).cell).toBeGreaterThan(band.cell);
    expect(ditherLayout(1920, 1080, 8, GROUND_CELLS).cell).toBe(band.cell);
  });
});

describe('the edge beside the column', () => {
  it('dissolves: the light rises step by step across the feather, never whole a few pixels in', () => {
    const f = field(look(column));
    const past = lightAt(f, column[0] + column[1] + 0.02);
    let last = 0;
    for (const k of [0.1, 0.25, 0.4, 0.55, 0.7, 0.85]) {
      const v = lightAt(f, column[0] + column[1] * k);
      expect(v).toBeGreaterThan(last);
      // After the floor the falloff is the feather's own curve: at most a little over its share.
      const u = k * k * (3 - 2 * k);
      expect(v).toBeLessThan(past * (u + 0.2));
      last = v;
    }
    expect(lightAt(f, column[0] + column[1] * 0.1)).toBeGreaterThan(0);
  });

  it('behind the text a tone is left, far less than beside it, and it is tone: many levels', () => {
    expect(GROUND_COLUMN[2]).toBeGreaterThanOrEqual(0.8);
    expect(GROUND_COLUMN[2]).toBeLessThan(1);
    expect(GROUND_COLUMN_IMAGE[2]).toBeGreaterThanOrEqual(0.8);
    expect(GROUND_COLUMN_IMAGE[2]).toBeLessThan(1);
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
    const high = at(0.3) / Math.max(1e-6, whole(0.3));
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
  it('is lit from the top left: all of the light there, least in the far top corner, and the two sides differ in height and shape', () => {
    expect(groundLight(0, 0)).toBe(1);
    expect(groundLight(1, 0)).toBeLessThan(0.4);
    expect(groundLight(0, 1)).toBeLessThan(groundLight(0, 0));
    expect(groundLight(1, 1)).toBeGreaterThan(groundLight(1, 0));
    // Down to the middle the left is the lighter side; low on the stage the right has its echo of the light.
    for (const y of [0.1, 0.3, 0.5]) expect(groundLight(0.05, y)).toBeGreaterThan(groundLight(0.95, y) + 0.1);
    expect(groundLight(0.95, 0.9)).toBeGreaterThan(groundLight(0.05, 0.9));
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

  it('the band is tone above its crest and the weave of the ground under it', () => {
    const l: Look = { ...look(null, false), variant: 'streak', band: [0.8, 0.3, 0.3] };
    const f = field(l);
    // The band is the canvas's lowest 30%: its crest stands near the middle of it.
    expect(f.bandLevels(0.72, 4)).toBe(GROUND_IMAGE_LEVELS);
    expect(f.bandLevels(0.99, 4)).toBe(GROUND_LEVELS);
    // A field with no band keeps its own.
    expect(field(look(null, false)).bandLevels(0.5, 4)).toBe(4);
  });

  it('a picture has enough tones that the ordered pattern is no lattice', () => {
    expect(IMAGE_LEVELS).toBeGreaterThanOrEqual(96);
  });

  it('finds the void under a short conversation and nothing under a long one', () => {
    expect(voidOf(300, 760, 880)).toMatchObject({ h: 456, y: 880 - 760 + 228 });
    expect(voidOf(760 - VOID_MIN + 30, 760, 880)).toBeNull();
    expect(voidOf(900, 760, 880)).toBeNull();
    const rest = bloomOf(voidOf(300, 760, 880), false)!;
    const work = bloomOf(voidOf(300, 760, 880), true)!;
    expect(rest[2]).toBeCloseTo(BLOOM_DEPTH);
    expect(work[2]).toBeCloseTo(BLOOM_DEPTH_WORKING);
    // Never over the last line: the radius ends about where the void does.
    expect(rest[1]).toBeLessThanOrEqual(456 / 2 + 10);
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
