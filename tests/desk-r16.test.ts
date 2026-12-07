import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BAND_EVEN, Field, GLASS_FOOT, MIRROR_SOFT, mirrorX, overGlass, UPPER_IN } from '../src/art/field';
import { GROUND_UPPER } from '../src/art/ground';
import { BLOOM_CLEAR, bloomOf, BLOOM_RY, voidOf } from '../src/features/session/void';

/**
 * Desk round 16 (`cook/briefs/desk-r16.md`, the r27 critic): the composer's glass even through a beat, one band
 * behind the dock (no notch, no corner leaks, no pillar at 1920), a short answer over quiet light.
 */
const read = (p: string) => readFileSync(p, 'utf8');

describe('the mirror has no kink on its axis', () => {
  it('is level at the axis, joins the plain fold at MIRROR_SOFT and stays symmetric', () => {
    const A = 1.6;
    const c = A / 2;
    const h = 1e-4;
    // Level on the axis: the pattern has no V there (r27 D03: 16 against 28 either side).
    expect(Math.abs(mirrorX(c + h, A) - mirrorX(c - h, A))).toBeLessThan(1e-9);
    expect((mirrorX(c + h, A) - mirrorX(c, A)) / h).toBeLessThan(0.01);
    // Continuous and with the plain slope where the rounding ends; the plain fold past it.
    expect(mirrorX(c + MIRROR_SOFT, A)).toBeCloseTo(c + MIRROR_SOFT, 9);
    expect((mirrorX(c + MIRROR_SOFT - h, A) - mirrorX(c + MIRROR_SOFT - 2 * h, A)) / h).toBeCloseTo(1, 2);
    expect(mirrorX(c + 0.3, A)).toBe(c + 0.3);
    for (const x of [0.1, 0.5, 0.75, 0.79]) expect(mirrorX(x, A)).toBeCloseTo(mirrorX(A - x, A), 9);
  });
});

describe('the band behind the dock is one light', () => {
  it('holds the pattern toward its middle where the band is', () => {
    expect(BAND_EVEN).toBeGreaterThanOrEqual(0.5);
    expect(read('src/art/field.ts')).toContain('v = BAND_MID + (v - BAND_MID) * (1 - BAND_EVEN * (rest < 1 ? rest : 1));');
  });

  it('keeps its light off the stage’s sides: the side fade is a third of a flank, up to 168 px', () => {
    const css = read('src/features/session/session.css');
    expect(css).toContain('--fade: clamp(36px, (100% - var(--column)) * 0.32, 168px);');
  });

  it('lays the faint field across the stage as one tone: the column keeps most of it (no pillar at 1920)', () => {
    expect(UPPER_IN).toBeGreaterThanOrEqual(0.75);
    // Behind the text no more of it than before round 16 by much (0.32 x 0.3), beside it less (0.32).
    expect(GROUND_UPPER * UPPER_IN).toBeLessThan(0.2);
    expect(GROUND_UPPER).toBeLessThan(0.32);
  });

  it('rises softly into the void under a short answer, its top well clear of the last line', () => {
    const b = bloomOf(voidOf(240, 685, 840), false)!;
    // Taller than round 15's 150 px at most, and never nearer the last line than BLOOM_CLEAR.
    expect(BLOOM_RY).toBeGreaterThan(150);
    expect(b[1]).toBeGreaterThan(150);
    expect(BLOOM_CLEAR).toBeGreaterThanOrEqual(72);
    expect(b[0] + b[1]).toBeLessThanOrEqual(840 - 240 - BLOOM_CLEAR + 1);
  });
});

describe('a beat never stains the composer’s glass', () => {
  it('lifts the band above the crest and nothing under it', () => {
    expect(overGlass(0)).toBe(1);
    expect(overGlass(0.4)).toBe(1);
    expect(overGlass(0.7)).toBe(0);
    expect(overGlass(1)).toBe(0);
  });

  it('keeps the ground’s beats out of the column’s foot under the dock’s top, beside the column they stay', () => {
    const H = 900;
    const look = {
      variant: 'streaks',
      palette: 'forest',
      focus: [0.5, 0.5],
      gain: 1.6,
      speed: 0,
      seed: 3.7,
      full: true,
      react: 0,
      column: [392 / H, 110 / H, 0.82, 180 / H, 0.18],
    } as never;
    const f = new Field(look);
    f.step(look, 0, 1.6);
    // In the column, low in its foot (the pane): all glass. Above the foot, or beside the column: none.
    expect(f.glassAt(0.8, 1 - 40 / H)).toBeCloseTo(1, 5);
    expect(f.glassAt(0.8, 1 - 200 / H)).toBe(0);
    expect(f.glassAt(0.8 + 600 / H, 1 - 40 / H)).toBe(0);
    expect(GLASS_FOOT).toBeLessThan(0.4);
    const src = read('src/art/field.ts');
    expect(src).toContain('(this.colD > 0 ? 1 - this.glassAt(px, py) : 1)');
    expect(src).toContain("this.banded && mode === 'streak' ? this.react * overGlass((py - this.hTop) / this.hH) : this.react");
  });
});
