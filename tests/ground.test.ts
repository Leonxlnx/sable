import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Field, type Look } from '../src/art/field';
import { GROUND_AIR, GROUND_COLUMN, GROUND_FEATHER, GROUND_WAITING, groundAmount, groundReach, READING_COLUMN } from '../src/art/ground';

// The chat's ground: the person's backdrop across the whole stage of a chat, with no light behind the
// reading column (Look.column), so the conversation stands on ink whatever the backdrop is.

const ASPECT = 1.6;
/** A window 900 px tall: the column in canvas heights, as DitherField sends it. */
const H = 900;
const column: [number, number, number] = [GROUND_COLUMN[0] / 2 / H, GROUND_COLUMN[1] / H, GROUND_COLUMN[2]];
const look = (col: [number, number, number] | null, full = true): Look => ({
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
    expect(lightAt(f, past)).toBeGreaterThanOrEqual(lightAt(plain, past));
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
    expect(groundReach(72)).toBeCloseTo(91.6, 5);
    expect(groundReach(100)).toBe(100);
    expect(groundReach(0)).toBe(70);
  });
});

describe('waiting on the person', () => {
  it('the ground steps back and stills, in the backdrop’s own branch', () => {
    expect(GROUND_WAITING).toBeGreaterThan(0);
    expect(GROUND_WAITING).toBeLessThan(0.6);
    const src = readFileSync(new URL('../src/art/Backdrop.tsx', import.meta.url), 'utf8');
    expect(src).toContain('opacity={waiting ? opacity * GROUND_WAITING : opacity}');
    expect(src).toContain('speed={moving && !waiting ?');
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

  it('the ground sinks into ink above the band, in a layer of its own under it', () => {
    const ground = /.session-ground {([^}]*)}/.exec(css)?.[1] ?? '';
    expect(ground).toContain('isolation: isolate');
    const foot = /.session-ground::before {([^}]*)}/.exec(css)?.[1] ?? '';
    expect(foot).toContain('bottom: 0');
    expect(foot).toContain('linear-gradient(to top, var(--sheet)');
  });

  it('the ground’s canvas is as large as the window, never the stage', () => {
    const rule = /\.session-ground > \.dither \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(rule).toContain('width: calc(100vw / var(--ui-zoom, 1))');
    expect(rule).toContain('height: calc(100vh / var(--ui-zoom, 1))');
  });
});
