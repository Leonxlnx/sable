import { describe, expect, it } from 'vitest';
import { FOLLOW_VMAX, drawnY, followOwed, followPath, followY, glideLeft, glideY, springPath } from '../src/features/composer/stack-glide';
import { endStiffness } from '../src/features/timeline/follow';

/** An element whose animations are recorded; each runs on the given start time. */
function fakeEl() {
  const made: { frames: Keyframe[]; opts: KeyframeAnimationOptions; anim: { startTime: number | null; playState: string } }[] = [];
  let clock = 0;
  const el = {
    isConnected: true,
    animate(frames: Keyframe[], opts: KeyframeAnimationOptions) {
      const anim = { playState: 'running', startTime: clock as number | null, finished: new Promise(() => {}), pause() {}, play() {}, cancel() { this.playState = 'idle'; } };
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
    expect(followOwed(f.el, 0)).toMatchObject({ owed: 60, room: 70 });
    const x = drawnY(f.el, 100);
    expect(x).toBeLessThan(60);
    expect(x).toBeGreaterThan(60 - 0.72 * 100 - 0.1);
    f.at(100);
    followY(f.el, 28, 100, endStiffness, { max: 70, easy: 32 });
    expect(ys(f.made[1].frames)[0]).toBeCloseTo(x + 28, 1);
    // A glide of the dock in its place: nothing owed by a follow.
    glideY(f.el, 40, 120);
    expect(followOwed(f.el, 120)).toBeNull();
  });
});

/** Where a laid-down follow stands `t` ms in, as the compositor plays its keyframes. */
function at(frames: Keyframe[], ms: number, t: number): number {
  const y = ys(frames);
  const u = (Math.min(t, ms) / ms) * (y.length - 1);
  const i = Math.floor(u);
  return i >= y.length - 1 ? y[y.length - 1] : y[i] + (y[i + 1] - y[i]) * (u - i);
}

describe("the follow's first frame and its whole way (review of round 5, findings 3 and 8)", () => {
  it('a start beyond the room: the cut and the first frame together move no more than a frame of the bound', () => {
    // Drawn 80 px low where it stood, room for 70: cut 10 px in this frame, so it leaves slowly enough.
    const f = fakeEl();
    f.at(0);
    followY(f.el, 80, 0, endStiffness, { max: 70, easy: 32 });
    const { frames, opts } = f.made[0];
    expect(ys(frames)[0]).toBeCloseTo(70, 1);
    expect(80 - at(frames, Number(opts.duration), 16.7)).toBeLessThanOrEqual((FOLLOW_VMAX / 1000) * 16.7 + 0.05);
  });

  it('a long way at the bound is laid down until it arrives: no frame takes the rest at its end', () => {
    const w = endStiffness(1500);
    const p = followPath(1500, 0, w);
    let fastest = 0;
    for (let i = 1; i < p.xs.length; i++) fastest = Math.max(fastest, p.xs[i - 1] - p.xs[i]);
    expect(fastest).toBeLessThanOrEqual((FOLLOW_VMAX / 1000) * 12 + 0.05);
    expect(p.xs.at(-1)).toBe(0);
  });

  it('says when its own path is down to a way, from where it stands', () => {
    const f = fakeEl();
    f.at(0);
    followY(f.el, 60, 0, endStiffness, { max: 70, easy: 32 });
    const o = followOwed(f.el, 0)!;
    expect(o.until(60)).toBe(0);
    const t = o.until(30);
    expect(t).toBeGreaterThan(0);
    expect(drawnY(f.el, t)).toBeLessThanOrEqual(30.01);
    expect(drawnY(f.el, t - 12)).toBeGreaterThan(30);
    expect(o.until(-1)).toBe(Infinity);
  });

  it('each conversation answers for its own follow only (a race shows two)', () => {
    const a = fakeEl();
    const b = fakeEl();
    a.at(0);
    followY(a.el, 50, 0, endStiffness, { max: 70, easy: 32 });
    expect(followOwed(b.el, 0)).toBeNull();
    expect(followOwed(a.el, 0)?.owed).toBe(50);
  });

  it("a glide of the dock that replaces a follow takes the live line's hold onto its own clock: the line moves by the glide's way only", () => {
    const conv = fakeEl();
    const live = fakeEl();
    conv.at(0);
    live.at(0);
    Object.assign(live.el, { setAttribute() {}, removeAttribute() {}, getAnimations: () => [] });
    followY(conv.el, 60, 0, endStiffness, { max: 200, easy: 32 }, { el: live.el, share: 1 });
    const left = drawnY(conv.el, 50);
    conv.at(50);
    live.at(50);
    // The dock grew 90 px (a card came): the conversation glides up on the dock's clock from where it stands.
    glideY(conv.el, 90, 50, { ms: 300 });
    expect(live.made[0].anim.playState).toBe('idle');
    const hold = live.made[1];
    expect(ys(hold.frames)[0]).toBeCloseTo(-left, 1);
    expect(hold.opts.duration).toBe(300);
    expect(hold.opts.easing).toBe(conv.made[1].opts.easing);
  });

  it("a second dock glide takes the line's hold from the hold's own remainder: the line does not jump", () => {
    const conv = fakeEl();
    const live = fakeEl();
    Object.assign(live.el, { setAttribute() {}, removeAttribute() {}, getAnimations: () => [] });
    followY(conv.el, 40, 0, endStiffness, { max: 200, easy: 32 }, { el: live.el, share: 1 });
    conv.at(50);
    live.at(50);
    glideY(conv.el, 120, 50, { ms: 300 });
    const first = live.made[1];
    // Where the line's hold stands at 200 ms, read from its own animation: its first keyframe, 150 ms into
    // its 300 ms on the dock's curve (`glideLeft`, the curve every dock glide is played on).
    const holdAt200 = glideLeft(ys(first.frames)[0], 200 - 50, Number(first.opts.duration));
    conv.at(200);
    live.at(200);
    glideY(conv.el, 40, 200, { ms: 300 });
    expect(ys(live.made[2].frames)[0]).toBeCloseTo(holdAt200, 1);
  });

  it('a start cut by 12 px or more leaves at once after its first frame, with the hurried speed', () => {
    const f = fakeEl();
    f.at(0);
    // A way of 120 px against a room of 70: cut 50 in this frame, then it must not stand still.
    followY(f.el, 120, 0, endStiffness, { max: 70, easy: 32 });
    const { frames, opts } = f.made[0];
    const ms = Number(opts.duration);
    expect(ys(frames)[0]).toBeCloseTo(70, 1);
    expect(at(frames, ms, 50)).toBeLessThan(70 - 18);
    expect(at(frames, ms, 100)).toBeLessThan(70 - 40);
  });
});

describe('a follow with no room is the spring itself (review of round 9, finding 3)', () => {
  it('without a limit (a race column, a take) tall growth comes home on the spring, not at the bound', () => {
    for (const d of [100, 200, 300]) {
      const f = fakeEl();
      f.at(0);
      followY(f.el, d, 0, endStiffness);
      const { frames, opts } = f.made[0];
      const s = springPath(d, 0, endStiffness(d));
      expect(Number(opts.duration)).toBe(s.ms);
      const a = ys(frames);
      const b = ys(s.frames);
      expect(a.length).toBe(b.length);
      for (let i = 0; i < a.length; i++) expect(a[i]).toBeCloseTo(b[i], 1);
      // Faster than the bound wherever the spring is: 200 px is below 30 px after about 85 ms, not 238.
      if (d === 200) expect(at(frames, Number(opts.duration), 100)).toBeLessThan(30);
    }
  });

  it('with a room the same growth keeps the bound: no frame of 60 Hz over 12 px', () => {
    const f = fakeEl();
    f.at(0);
    followY(f.el, 60, 0, endStiffness, { max: 70, easy: 32 });
    const { frames, opts } = f.made[0];
    const ms = Number(opts.duration);
    let fastest = 0;
    for (let t = 16.7; t <= ms; t += 16.7) fastest = Math.max(fastest, at(frames, ms, t - 16.7) - at(frames, ms, t));
    expect(fastest).toBeLessThanOrEqual((FOLLOW_VMAX / 1000) * 16.7 + 0.05);
  });
});
