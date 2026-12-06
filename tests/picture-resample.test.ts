import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Field, type Look } from '../src/art/field';

/**
 * A picture backdrop is sampled again for a new stage shape at most every 150 ms, and the field keeps
 * drawing until the shape it settled on is sampled: a window dragged wider changes the aspect every frame,
 * and a sample at 480 rows with its blurs costs the field's thread tens of ms each time.
 */

let samples = 0;
class FakeCanvas {
  constructor(public width: number, public height: number) {
    samples++;
  }
  getContext() {
    return {
      imageSmoothingQuality: 'low',
      drawImage() {},
      getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4).fill(90) }),
    };
  }
}

const had = (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas;
beforeAll(() => {
  (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = FakeCanvas;
});
afterAll(() => {
  (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = had;
});

const look: Look = { variant: 'streaks', palette: 'mint', focus: [0.5, 0.5], gain: 1.6, speed: 0, seed: 3.7, full: true, react: 0 };
const picture = { width: 1600, height: 900 } as unknown as CanvasImageSource & { width: number; height: number };

describe('a picture backdrop under a changing stage', () => {
  it('is sampled at once when it arrives, then at most every 150 ms while the shape keeps changing', () => {
    const f = new Field(look);
    f.setImage(picture);
    samples = 0;
    f.step(look, 1000, 1.6);
    expect(samples).toBe(1);
    // A drag: a new aspect every frame for a second.
    for (let i = 1; i <= 60; i++) f.step(look, 1000 + i * 16.7, 1.6 + i * 0.01);
    expect(samples).toBeGreaterThan(1);
    expect(samples).toBeLessThanOrEqual(1 + Math.ceil(1000 / 150));
  });

  it('keeps drawing until the settled shape is sampled, then may rest', () => {
    const f = new Field(look);
    f.setImage(picture);
    f.step(look, 0, 1.6);
    f.step(look, 20, 2.1);
    expect(f.stalePicture).toBe(true);
    expect(f.still).toBe(false);
    f.step(look, 100, 2.1);
    expect(f.stalePicture).toBe(true);
    f.step(look, 180, 2.1);
    expect(f.stalePicture).toBe(false);
  });

  it('a shape within a hundredth needs no new sample', () => {
    const f = new Field(look);
    f.setImage(picture);
    f.step(look, 0, 1.6);
    samples = 0;
    f.step(look, 500, 1.605);
    expect(samples).toBe(0);
    expect(f.stalePicture).toBe(false);
  });
});
