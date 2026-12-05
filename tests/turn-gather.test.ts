import { describe, expect, it } from 'vitest';
import { followY, RISE } from '../src/features/composer/stack-glide';
import { endStiffness } from '../src/features/timeline/follow';
import { GATHER_MAX_MS, gatherDrawn, gatherMs, gatherPlan, glideGather } from '../src/features/timeline/gather';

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

describe("a turn's gather (timeline/gather.ts)", () => {
  it('in a view that kept its end, the conversation is drawn as far up as it came down and the answer is held still', () => {
    // The pieces gave up 180 px: the end was kept, so the scroll moved 180 px and the answer stands where it did.
    const p = gatherPlan({ scroll0: 2000, scroll1: 1820, at0: 1500, at1: 1320, inView: 500 });
    expect(p.glide).toBe(-180);
    expect(p.hold).toBe(180);
  });

  it('only the part in view travels', () => {
    const p = gatherPlan({ scroll0: 3000, scroll1: 2200, at0: 2500, at1: 1700, inView: 420 });
    expect(p.glide).toBe(-420);
    expect(p.hold).toBe(420);
  });

  it('the turn\'s line taller than what folded: what is above went up, and comes up from where it stood', () => {
    const p = gatherPlan({ scroll0: 1000, scroll1: 1012, at0: 900, at1: 912, inView: 400 });
    expect(p.glide).toBe(12);
    expect(p.hold).toBe(-12);
  });

  it('nothing came down: nothing glides', () => {
    expect(gatherPlan({ scroll0: 100, scroll1: 100, at0: 400, at1: 300, inView: 300 })).toEqual({ glide: 0, hold: 0 });
  });

  it('its clock keeps the fastest frame of the rise for a usual gather, within bounds', () => {
    expect(gatherMs(80)).toBe(240);
    expect(gatherMs(180)).toBe(Math.round((180 * 1.82) / 0.72));
    expect(gatherMs(2000)).toBe(GATHER_MAX_MS);
  });

  it('the conversation comes down by a transform of its own and the answer is held on the same clock and curve; a follow beside it leaves both alone', () => {
    const inner = fakeEl();
    const answer = fakeEl();
    const foot = fakeEl();
    inner.at(0);
    answer.at(0);
    foot.at(0);
    glideGather(inner.el, [answer.el, foot.el], -180, 180, 0);
    const ms = gatherMs(180);
    expect(inner.made[0].frames).toEqual([{ transform: 'translateY(-180.00px)' }, { transform: 'none' }]);
    expect(inner.made[0].opts).toMatchObject({ duration: ms, easing: RISE.css });
    for (const row of [answer, foot]) {
      expect(row.made[0].frames).toEqual([{ translate: '0 180.00px' }, { translate: '0 0' }]);
      expect(row.made[0].opts).toMatchObject({ duration: ms, easing: RISE.css });
    }
    // Where it stands is worked out from its own start, on the rise's curve.
    expect(gatherDrawn(inner.el, 0)).toBe(-180);
    expect(gatherDrawn(inner.el, ms / 2)).toBeCloseTo(-180 * (1 - RISE.at(0.5)), 5);
    // The acts row came under the answer: the follow is the conversation's `translate`, apart from the gather.
    followY(inner.el, 24, 60, endStiffness);
    expect(inner.made[0].anim.playState).toBe('running');
    expect(gatherDrawn(inner.el, ms / 2)).toBeCloseTo(-180 * (1 - RISE.at(0.5)), 5);
  });

  it('a second gather under way carries on from where the first stands', () => {
    const inner = fakeEl();
    inner.at(0);
    glideGather(inner.el, [], -100, 100, 0);
    const left = gatherDrawn(inner.el, 50);
    inner.at(50);
    glideGather(inner.el, [], -60, 60, 50);
    expect(inner.made[0].anim.playState).toBe('idle');
    expect(inner.made[1].frames[0]).toEqual({ transform: `translateY(${(left - 60).toFixed(2)}px)` });
  });
});
