import { describe, expect, it } from 'vitest';
import { FIELD_HUE2, fieldHue2 } from '../src/art/backdrop-look';
import { Field, HUE2_TOP, type Look } from '../src/art/field';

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

describe('the second hue at its edges (review of round 6)', () => {
  const sat = (c: ArrayLike<number>) => {
    const mx = Math.max(c[0], c[1], c[2]);
    return mx <= 0 ? 0 : (mx - Math.min(c[0], c[1], c[2])) / mx;
  };
  const strong = (variant: Look['variant'], palette: Look['palette'], hue2: number): Look => ({ ...look(hue2, palette), variant, gain: 1.6, spot: [0.62, 1, 1], hue: 28, sat: 0.7 });

  it('every pattern has it, and where the light is strongest it is no greyer than the ramp’s light stop', () => {
    for (const variant of ['streaks', 'tubes', 'tiles', 'aurora'] as Look['variant'][])
      for (const palette of ['ember', 'iris', 'mint', 'forest', 'custom'] as Look['palette'][]) {
        const plain = new Field(strong(variant, palette, 0));
        plain.step(strong(variant, palette, 0), 0, ASPECT);
        const two = new Field(strong(variant, palette, 0.8));
        two.step(strong(variant, palette, 0.8), 0, ASPECT);
        const lut = plain.lut;
        const stop = sat([lut[HUE2_TOP * 3], lut[HUE2_TOP * 3 + 1], lut[HUE2_TOP * 3 + 2]]);
        const a = new Float32Array(4);
        const b = new Float32Array(4);
        let lit = 0;
        let turned = 0;
        let bright = 0;
        for (let y = 0.01; y < 1; y += 0.017)
          for (let x = 0.01; x < ASPECT; x += 0.017) {
            plain.shade(x, y, a);
            two.shade(x, y, b);
            if (a[3] <= 0) continue;
            lit++;
            if (Math.abs(b[0] - a[0]) + Math.abs(b[1] - a[1]) + Math.abs(b[2] - a[2]) > 0.01) turned++;
            // No channel out of range.
            expect(Math.max(b[0], b[1], b[2])).toBeLessThanOrEqual(1);
            if (a[3] < 0.3) continue;
            bright++;
            // The step up stops at the light stop: the ramp's pale end, brought down to a cell's
            // brightness, greyed the brightest cells by 0.2 to 0.37 of saturation.
            expect(Math.min(sat(a), stop) - sat(b), `${variant} ${palette}`).toBeLessThan(0.15);
          }
        expect(lit, `${variant} ${palette}`).toBeGreaterThan(500);
        expect(bright, `${variant} ${palette}`).toBeGreaterThan(100);
        expect(turned / lit, `${variant} ${palette}`).toBeGreaterThan(0.3);
      }
  });

  it('is a pattern’s in its own palette alone: never a picture’s, mono’s or the waiting tone’s', () => {
    expect(fieldHue2('mint', false)).toBe(FIELD_HUE2);
    expect(fieldHue2('custom', false)).toBe(FIELD_HUE2);
    expect(fieldHue2('ember', true)).toBe(0);
    expect(fieldHue2('mono', false)).toBe(0);
    // Waiting, the ground is amber with no pools of a second tone in it.
    expect(fieldHue2('mint', false, true)).toBe(0);
  });
});
