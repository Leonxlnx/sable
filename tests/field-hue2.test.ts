import { describe, expect, it } from 'vitest';
import { Field, type Look } from '../src/art/field';

// The field's second hue (Look.hue2): where a slow drift lies high, a lit cell takes the colour its
// palette's ramp has a step further up, at the cell's own brightness. Two tones of one palette, no new
// colour, no cell lit that was not, and the light's strength unchanged.

const ASPECT = 1.6;
const look = (hue2: number, palette: Look['palette'] = 'mint'): Look => ({
  variant: 'streaks',
  palette,
  focus: [0.62, 1],
  gain: 0.85,
  speed: 0,
  seed: 3.7,
  full: true,
  react: 0,
  spot: [0.62, 1, 0.9],
  hue2,
});

const lum = (c: ArrayLike<number>) => c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722;

function cells(l: Look) {
  const f = new Field(l);
  f.step(l, 0, ASPECT);
  const out: { c: number[]; v: number }[] = [];
  const o = new Float32Array(4);
  for (let y = 0.02; y < 1; y += 0.031)
    for (let x = 0.02; x < ASPECT; x += 0.031) {
      f.shade(x, y, o);
      out.push({ c: [o[0], o[1], o[2]], v: o[3] });
    }
  return out;
}

describe('the second hue', () => {
  it('turns part of the lit cells toward the ramp’s clearer tone at the same brightness', () => {
    const plain = cells(look(0));
    const two = cells(look(0.8));
    let shifted = 0;
    let lit = 0;
    for (let i = 0; i < plain.length; i++) {
      // The light itself is the same: no cell lit or put out.
      expect(two[i].v).toBe(plain[i].v);
      if (plain[i].v <= 0) continue;
      lit++;
      // The brightness of each cell stays (within the ramp's rounding).
      expect(Math.abs(lum(two[i].c) - lum(plain[i].c))).toBeLessThan(0.012);
      // Mint's clearer tone carries more red than its deep body: that is the turn.
      if (two[i].c[0] - plain[i].c[0] > 0.01) shifted++;
    }
    expect(lit).toBeGreaterThan(100);
    // Some of the light, never all of it: two tones.
    expect(shifted / lit).toBeGreaterThan(0.1);
    expect(shifted / lit).toBeLessThan(0.9);
  });

  it('draws nothing of its own on a field without it', () => {
    const a = cells(look(0));
    const b = cells({ ...look(0), hue2: undefined });
    expect(b).toEqual(a);
  });
});
