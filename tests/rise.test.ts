import { describe, expect, it, vi } from 'vitest';
import { RISE, RISE_MAX_MS, RISE_MIN_MS, RISE_SPEED, drawnY, followY, glideLeft, glideY, rideAgainst, rideOn, riseMs, riseReaches } from '../src/features/composer/stack-glide';
import { riseWait } from '../src/features/composer/flight';
import { planSignal, type SignalSpec } from '../src/features/composer/signal-shape';

/** The largest way a rise of `d` px goes in one frame of `frame` ms. */
function worstFrame(d: number, ms: number, frame = 1000 / 60): number {
  let worst = 0;
  for (let t = 0; t < ms; t += 1) worst = Math.max(worst, Math.abs(glideLeft(d, t, ms, RISE.at) - glideLeft(d, t + frame, ms, RISE.at)));
  return worst;
}

describe("a conversation rising for a sent message's card (stack-glide.ts RISE, riseMs)", () => {
  it('a one-line message (121 px) moves no frame of a 60 Hz screen by more than 12 px (26 to 66 px on the dock\'s curve)', () => {
    const ms = riseMs(121);
    expect(ms).toBeGreaterThan(280);
    expect(ms).toBeLessThan(340);
    expect(worstFrame(121, ms)).toBeLessThanOrEqual(12.2);
    // The dock's own curve and clock, for the same way.
    let dock = 0;
    for (let t = 0; t < 260; t++) dock = Math.max(dock, Math.abs(glideLeft(121, t, 260) - glideLeft(121, t + 1000 / 60, 260)));
    expect(dock).toBeGreaterThan(26);
  });

  it('answers in its first frame, never turns back and ends at its place', () => {
    const ms = riseMs(121);
    expect(121 - glideLeft(121, 1000 / 60, ms, RISE.at)).toBeGreaterThan(4);
    let prev = 121;
    for (let t = 1; t <= ms; t++) {
      const left = glideLeft(121, t, ms, RISE.at);
      expect(left).toBeLessThanOrEqual(prev + 1e-9);
      prev = left;
    }
    expect(glideLeft(121, ms, ms, RISE.at)).toBe(0);
  });

  it('keeps the same top speed for any card up to its longest clock, and its shortest clock for a short way', () => {
    for (const d of [100, 121, 160, 200]) expect(worstFrame(d, riseMs(d)) / (1000 / 60)).toBeLessThanOrEqual(RISE_SPEED + 0.02);
    expect(riseMs(40)).toBe(RISE_MIN_MS);
    expect(riseMs(900)).toBe(RISE_MAX_MS);
    expect(riseMs(-121)).toBe(riseMs(121));
  });

  it('says when a part of the way is covered', () => {
    const ms = riseMs(121);
    const t = riseReaches(121, 95);
    expect(121 - glideLeft(121, t, ms, RISE.at)).toBeCloseTo(95, 1);
    expect(riseReaches(121, 0)).toBe(0);
    expect(riseReaches(121, 121)).toBe(ms);
  });

  it('a glide on the rise is read on the rise, and the next glide carries on from there', () => {
    const made: { frames: Keyframe[]; opts: KeyframeAnimationOptions }[] = [];
    const el = {
      animate(frames: Keyframe[], opts: KeyframeAnimationOptions) {
        made.push({ frames, opts });
        return { playState: 'running', pause() {}, play() {}, cancel() { this.playState = 'idle'; } };
      },
    } as unknown as Element;
    const ms = riseMs(121);
    glideY(el, 121, 0, { ms, ease: RISE });
    expect(made[0].opts.easing).toBe(RISE.css);
    expect(made[0].opts.duration).toBe(ms);
    expect(drawnY(el, 100)).toBeCloseTo(glideLeft(121, 100, ms, RISE.at));
    expect(drawnY(el, 100)).toBeGreaterThan(glideLeft(121, 100, 260) + 20);
    glideY(el, 28, 100);
    expect(made[1].frames[0]).toEqual({ translate: `0 ${(28 + glideLeft(121, 100, ms, RISE.at)).toFixed(2)}px` });
  });
});

describe("the send's line waits for the rise (flight.ts riseWait, signal-shape.ts wait)", () => {
  const spec: SignalSpec = { from: { x: 1100, y: 800, edge: true, r: 20 }, to: { left: 1000, top: 662, width: 120, height: 57, radii: [18, 18, 6, 18] }, kind: 'bubble' };

  it('reaches the card once the last lines have risen out of its place', () => {
    const land = planSignal(spec).land;
    const wait = riseWait(121, 26, land);
    expect(wait).toBeGreaterThan(40);
    expect(wait).toBeLessThanOrEqual(110);
    const slowed = planSignal({ ...spec, wait });
    expect(slowed.land).toBe(land + wait);
    // By then the conversation (begun some 30 ms after the press) has covered the card's place: 95 of 121 px.
    expect(slowed.land - 30).toBeGreaterThanOrEqual(riseReaches(121, 95) - 1);
    // It still leaves the key with the press, and the card is readable well within half a second.
    expect(slowed.born).toBe(planSignal(spec).born);
    expect(slowed.words[1]).toBeLessThan(320);
  });

  it('does not wait where nothing has to rise, or where the line is slower than the rise', () => {
    expect(riseWait(0, 26, 100)).toBe(0);
    expect(riseWait(20, 26, 100)).toBe(0);
    expect(riseWait(121, 26, 400)).toBe(0);
    expect(planSignal({ ...spec, wait: 0 }).land).toBe(planSignal(spec).land);
  });
});

describe('a row that takes over from its flying copy while the conversation still rises (stack-glide.ts rideAgainst)', () => {
  function fake() {
    const made: { frames: Keyframe[]; opts: KeyframeAnimationOptions; startTime: number | null; playState: string }[] = [];
    const el = {
      animate(frames: Keyframe[], opts: KeyframeAnimationOptions) {
        const a = {
          frames,
          opts,
          startTime: null as number | null,
          playState: 'running',
          effect: { getKeyframes: () => frames.map((f, i) => ({ ...f, offset: f.offset ?? i / (frames.length - 1) })), getTiming: () => ({ duration: opts.duration, easing: opts.easing }), getComputedTiming: () => ({ progress: 0 }) },
          finished: new Promise<void>(() => {}),
          pause() {},
          play() {},
          cancel() { this.playState = 'idle'; },
        };
        made.push(a);
        return a;
      },
    } as unknown as Element;
    return { el, made };
  }

  it('takes the conversation\'s own path the other way on the same clock, so it stands still on screen', () => {
    const host = fake();
    const row = fake();
    glideY(host.el, 83, 0, { ms: riseMs(83), ease: RISE });
    host.made[0].startTime = 12;
    const a = rideAgainst(host.el, row.el);
    expect(a).not.toBeNull();
    expect(row.made[0].frames).toEqual([{ offset: 0, translate: '0 -83.00px' }, { offset: 1, translate: '0 0.00px' }]);
    expect(row.made[0].opts.duration).toBe(riseMs(83));
    expect(row.made[0].opts.easing).toBe(RISE.css);
    expect(row.made[0].startTime).toBe(12);
  });

  it('survives the next glide and the next follow of the conversation: the row never steps by what the rise had left', () => {
    const host = fake();
    const row = fake();
    const ms = riseMs(83);
    glideY(host.el, 83, 0, { ms, ease: RISE });
    host.made[0].startTime = 0;
    rideAgainst(host.el, row.el);
    // A streamed line 120 ms later: the conversation follows on from where it is drawn.
    const left = glideLeft(83, 120, ms, RISE.at);
    followY(host.el, 20, 120, 10);
    expect(host.made[0].playState).toBe('idle');
    expect(row.made[0].playState).toBe('running');
    // The follow starts where the rise stood plus the new line: drawn continuous, the row with it.
    expect(parseFloat(String(host.made[1].frames[0].translate).split(' ')[1])).toBeCloseTo(20 + left, 1);
    // A dock change after that: still riding, to the end of the rise's own clock.
    glideY(host.el, -28, 160);
    expect(row.made[0].playState).toBe('running');
  });

  it("a follow's hold on the live line goes on under a glide that moves now (on that glide's clock, from what it had left), and stops with one that waits for the page", () => {
    const host = fake();
    const line = fake();
    const lineEl = Object.assign(line.el, { setAttribute() {}, removeAttribute() {}, getAnimations: () => [] });
    followY(host.el, 30, 0, 10, undefined, { el: lineEl, share: 1 });
    const hold = line.made[0] as unknown as { playState: string; finished?: Promise<void> };
    expect(hold).toBeDefined();
    const left = drawnY(host.el, 50);
    glideY(host.el, 40, 50, { ms: riseMs(40), ease: RISE });
    // Made again on the glide's own clock and curve: one clock for the conversation and the line it holds.
    expect(hold.playState).toBe('idle');
    const again = line.made[1] as unknown as { playState: string };
    expect(again.playState).toBe('running');
    expect(parseFloat(String(line.made[1].frames[0].translate).split(' ')[1])).toBeCloseTo(-left, 1);
    expect(line.made[1].opts).toMatchObject({ duration: riseMs(40), easing: RISE.css });
    followY(host.el, 30, 100, 10, undefined, { el: lineEl, share: 1 });
    const hold2 = line.made[2] as unknown as { playState: string };
    vi.stubGlobal('window', { setTimeout: () => 0, clearTimeout() {} });
    vi.stubGlobal('requestAnimationFrame', () => 0);
    try {
      glideY(host.el, -40, 150, { hold: true });
    } finally {
      vi.unstubAllGlobals();
    }
    expect(hold2.playState).toBe('idle');
  });

  it("goes on on the real row that takes its stand-in's place, on the same clock", () => {
    const host = fake();
    const standIn = fake();
    glideY(host.el, 83, 0, { ms: riseMs(83), ease: RISE });
    host.made[0].startTime = 5;
    const ride = rideAgainst(host.el, standIn.el) as unknown as { startTime: number | null; effect: { getComputedTiming: () => { progress: number | null } } };
    ride.startTime = 5;
    ride.effect.getComputedTiming = () => ({ progress: 0.4 });
    const real = fake();
    expect(rideOn(ride as unknown as Animation, real.el)).not.toBeNull();
    expect(real.made[0].frames.map((f) => f.translate)).toEqual(['0 -83.00px', '0 0.00px']);
    expect(real.made[0].startTime).toBe(5);
    // Over: nothing is played.
    ride.effect.getComputedTiming = () => ({ progress: null });
    expect(rideOn(ride as unknown as Animation, fake().el)).toBeNull();
  });

  it('is nothing where no glide runs', () => {
    expect(rideAgainst(fake().el, fake().el)).toBeNull();
  });
});
