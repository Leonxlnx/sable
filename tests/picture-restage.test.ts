import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Field, FieldEngine, type Look, type Metrics } from '../src/art/field';

/**
 * A picture's new shape in a field that is not drawing (reduced motion, or a still picture): the picture is
 * sampled again at most every 150 ms (tests/picture-resample.test.ts), so a second resize inside that time
 * leaves the old sample stretched over the new stage. A running field draws on until it is sampled; a stopped
 * one that is visible draws once more when the sample is due, with no frame loop, and nothing is left at rest.
 */

class FakeCanvas {
  constructor(public width: number, public height: number) {}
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
afterEach(() => {
  vi.useRealTimers();
});

const look: Look = { variant: 'streaks', palette: 'mint', focus: [0.5, 0.5], gain: 1.6, speed: 0, seed: 3.7, full: true, react: 0 };
const picture = { width: 1600, height: 900 } as unknown as CanvasImageSource & { width: number; height: number };
const size = (width: number): Metrics => ({ width, height: 1000, dpr: 1, cell: 4 });

/** An engine round a real Field with a picture, its renderer a stand-in that steps the field at the stage's aspect. */
function engine() {
  let aspect = 1.6;
  let draws = 0;
  const field = new Field(look);
  field.setImage(picture);
  const renderer = {
    resize(m: Metrics) {
      aspect = m.width / m.height;
    },
    draw(f: Field, l: Look, now: number) {
      f.step(l, now, aspect);
      draws++;
      return true;
    },
  };
  const e = Object.assign(Object.create(FieldEngine.prototype) as object, {
    look,
    field,
    renderer,
    texture: 'dither',
    running: false,
    animate: false,
    halted: false,
    fixed: null,
    timer: 0,
    settle: 0,
    restage: 0,
    visible: false,
    costs: new Float32Array(20),
    count: 0,
    drawn: false,
    quality: 0,
    interval: 40,
    events: { frame() {} },
  }) as unknown as FieldEngine;
  return { e, field, draws: () => draws };
}

const fake = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance', 'Date'], now: 0 });

describe('a picture resized twice in a stopped field', () => {
  it('draws once more when the sample is due, then rests', () => {
    fake();
    const { e, field, draws } = engine();
    // Reduced motion: the field does not move, but it is visible.
    e.setState(false, true);
    e.resize(size(1600));
    expect(field.stalePicture).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(20);
    e.resize(size(2100));
    expect(field.stalePicture).toBe(true);
    expect(vi.getTimerCount()).toBe(1);
    const before = draws();
    vi.advanceTimersByTime(100);
    // Not before the throttle allows a sample: no draw that would only stretch the old one again.
    expect(draws()).toBe(before);
    vi.advanceTimersByTime(60);
    expect(draws()).toBe(before + 1);
    expect(field.stalePicture).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a later resize takes the place of the pending draw', () => {
    fake();
    const { e, field } = engine();
    e.setState(false, true);
    e.resize(size(1600));
    vi.advanceTimersByTime(20);
    e.resize(size(2100));
    vi.advanceTimersByTime(40);
    e.resize(size(2400));
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(200);
    expect(field.stalePicture).toBe(false);
    // The shape it settled on, not the one in between.
    expect((field as unknown as { px: { aspect: number } | null }).px?.aspect).toBeCloseTo(2.4, 2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('waits while hidden and draws when it is shown again', () => {
    fake();
    const { e, field } = engine();
    e.setState(false, false);
    e.resize(size(1600));
    vi.advanceTimersByTime(20);
    e.resize(size(2100));
    expect(field.stalePicture).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(500);
    e.setState(false, true);
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(20);
    expect(field.stalePicture).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('hiding or disposing the field cancels the pending draw', () => {
    fake();
    const { e } = engine();
    e.setState(false, true);
    e.resize(size(1600));
    vi.advanceTimersByTime(20);
    e.resize(size(2100));
    expect(vi.getTimerCount()).toBe(1);
    e.setState(false, false);
    expect(vi.getTimerCount()).toBe(0);
    e.setState(false, true);
    expect(vi.getTimerCount()).toBe(1);
    e.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });
});
