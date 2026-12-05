import { describe, expect, it } from 'vitest';
import { drawnY, followY, glideLeft, glideY } from '../src/features/composer/stack-glide';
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

describe("the live line's hold when a dock glide takes the follow's place (stack-glide.ts glideY)", () => {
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
});
