import { describe, expect, it } from 'vitest';
import { FOLLOW_VMAX, drawnY, followOwed, followPath, followY, glideY, springPath } from '../src/features/composer/stack-glide';
import { endStiffness } from '../src/features/timeline/follow';

/** An element whose animations are recorded; each runs on the given start time. */
function fakeEl() {
  const made: { frames: Keyframe[]; opts: KeyframeAnimationOptions; anim: { startTime: number | null; playState: string } }[] = [];
  let clock = 0;
  const el = {
    isConnected: true,
    animate(frames: Keyframe[], opts: KeyframeAnimationOptions) {
      const anim = { playState: 'running', startTime: clock as number | null, pause() {}, play() {}, cancel() { this.playState = 'idle'; } };
      made.push({ frames, opts, anim });
      return anim;
    },
  } as unknown as Element;
  return { el, made, at: (t: number) => (clock = t) };
}

const ys = (frames: Keyframe[]) => frames.map((k) => parseFloat(String(k.translate).split(' ')[1]) || 0);

describe('a follow is never faster than 12 px a frame (stack-glide.ts followPath)', () => {
  it('a block that opened at once with the speed the old rule gave it: no frame of 60 Hz over 12 px, home without passing it', () => {
    const w = endStiffness(70);
    const p = followPath(70, -w * (70 - 32), w);
    const at = (t: number) => {
      const u = t / 12;
      const i = Math.floor(u);
      return i >= p.xs.length - 1 ? 0 : p.xs[i] + (p.xs[i + 1] - p.xs[i]) * (u - i);
    };
    let fastest = 0;
    for (let t = 16.7; t <= p.ms; t += 16.7) fastest = Math.max(fastest, at(t - 16.7) - at(t));
    expect(fastest).toBeLessThanOrEqual((FOLLOW_VMAX / 1000) * 16.7 + 0.05);
    for (const x of p.xs) expect(x).toBeGreaterThan(-0.05);
    expect(p.xs.at(-1)).toBe(0);
    expect(p.frames.at(-1)).toEqual({ translate: '0 0', offset: 1 });
  });

  it('below the bound it is the spring itself', () => {
    const a = springPath(28, 0, 10);
    const b = followPath(28, 0, 10);
    expect(b.ms).toBe(a.ms);
    const ya = ys(a.frames);
    const yb = ys(b.frames);
    for (let i = 0; i < ya.length; i++) expect(yb[i]).toBeCloseTo(ya[i], 1);
  });

  it('a follow under way is carried on from where it stands, and says how much it still owes', () => {
    const f = fakeEl();
    f.at(0);
    followY(f.el, 60, 0, endStiffness, { max: 70, easy: 32 });
    expect(followOwed(0)).toEqual({ owed: 60, room: 70 });
    const x = drawnY(f.el, 100);
    expect(x).toBeLessThan(60);
    expect(x).toBeGreaterThan(60 - 0.72 * 100 - 0.1);
    f.at(100);
    followY(f.el, 28, 100, endStiffness, { max: 70, easy: 32 });
    expect(ys(f.made[1].frames)[0]).toBeCloseTo(x + 28, 1);
    // A glide of the dock in its place: nothing owed by a follow.
    glideY(f.el, 40, 120);
    expect(followOwed(120)).toBeNull();
  });
});
