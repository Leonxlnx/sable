import { describe, expect, it } from 'vitest';
import { WAIT_FLAT, WAIT_RISE, waitBand } from '../src/art/field';

// Round 9 (X-plan, X-question, S03, S06): while the chat waited, the amber field broke into lone 8 px squares
// rising in columns far above its band. The waiting light is one dense low band with a soft upper edge.
describe('the waiting band', () => {
  it('is whole low on the stage and nothing above its edge', () => {
    expect(waitBand(1)).toBe(1);
    expect(waitBand(1 - WAIT_RISE * WAIT_FLAT)).toBe(1);
    expect(waitBand(1 - WAIT_RISE)).toBe(0);
    for (const y of [0, 0.2, 0.5, 0.7, 1 - WAIT_RISE - 0.01]) expect(waitBand(y)).toBe(0);
  });

  it('falls off without a step on the way up, and lets go of its faintest light', () => {
    let last = 1;
    let lowest = 1;
    for (let i = 0; i <= 200; i++) {
      const v = waitBand(1 - (WAIT_RISE * i) / 200);
      expect(v).toBeLessThanOrEqual(last + 1e-9);
      expect(last - v).toBeLessThan(0.06);
      if (v > 0) lowest = Math.min(lowest, v);
      last = v;
    }
    // No last few per cent of light far up: the ordered dither lit single cells there.
    expect(lowest).toBeGreaterThan(0);
  });
});
