import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { drawnY, followY, RISE } from '../src/features/composer/stack-glide';
import { endStiffness } from '../src/features/timeline/follow';
import { anchorAt, drawnOff, GATHER_MAX_MS, GATHER_OUT_MS, gatherDrawn, gatherMs, gatherPlan, gathering, glideGather, handGather, holdWithGather, startGather } from '../src/features/timeline/gather';

/** An element whose animations are recorded; each runs on the given start time and can be read back. */
function fakeEl() {
  const made: { frames: Keyframe[]; opts: KeyframeAnimationOptions; anim: { startTime: number | null; playState: string; finish: () => void } }[] = [];
  let clock = 0;
  const el = {
    isConnected: true,
    animate(frames: Keyframe[], opts: KeyframeAnimationOptions) {
      let settle: { done: () => void; fail: (e: unknown) => void } = { done: () => {}, fail: () => {} };
      const finished = new Promise<void>((done, fail) => (settle = { done, fail }));
      finished.catch(() => {});
      const anim = {
        playState: 'running',
        startTime: clock as number | null,
        finished,
        effect: { getKeyframes: () => frames.map((f, i) => ({ offset: i / Math.max(1, frames.length - 1), ...f })), getTiming: () => opts },
        pause() {},
        play() {},
        finish() {
          this.playState = 'finished';
          settle.done();
        },
        cancel() {
          if (this.playState !== 'running') return;
          this.playState = 'idle';
          this.startTime = null;
          settle.fail(new Error('aborted'));
        },
      };
      made.push({ frames, opts, anim });
      return anim;
    },
  } as unknown as Element;
  return { el, made, at: (t: number) => (clock = t) };
}

const ys = (frames: Keyframe[]) => frames.map((k) => parseFloat(String(k.translate).split(' ')[1]) || 0);

describe('what stays while a turn gathers (gather.ts anchorAt)', () => {
  const piece = (fold: boolean, open: boolean) => ({ fold, open });
  it('a turn with an answer: the answer, after the last piece that closes', () => {
    // message, the turn's line (opens), a note and a run (close), the answer, the acts row
    expect(anchorAt([piece(false, false), piece(true, true), piece(true, false), piece(true, false), piece(true, true), piece(false, false)])).toBe(4);
  });

  it('a failed turn: the error card after its last closing piece, not the reply above every fold', () => {
    // message, the reply (its own open fold, marked as an answer), the line, a run that closes, the error card, the foot
    expect(anchorAt([piece(false, false), piece(true, true), piece(true, true), piece(true, false), piece(false, false), piece(false, false)])).toBe(4);
  });

  it('a nod after the answer with work between: the nod stays, the answer above it comes down with the rest', () => {
    expect(anchorAt([piece(false, false), piece(true, true), piece(true, true), piece(true, false), piece(true, true)])).toBe(4);
  });

  it('a piece that never folds between two that close (a file card, a steered message and its reply): no gather', () => {
    // message, line, note (closes), file card, run (closes), answer
    expect(anchorAt([piece(false, false), piece(true, true), piece(true, false), piece(false, false), piece(true, false), piece(true, true)])).toBe(-1);
    // message, line, run (closes), steered message, its reply (stays open), run (closes), answer
    expect(anchorAt([piece(false, false), piece(true, true), piece(true, false), piece(false, false), piece(true, true), piece(true, false), piece(true, true)])).toBe(-1);
    // A card after the last piece that closes is the anchor, as an answer is.
    expect(anchorAt([piece(false, false), piece(true, true), piece(true, false), piece(true, false), piece(false, false), piece(true, true)])).toBe(4);
  });

  it('nothing after the last piece that closes, or nothing closes: no gather', () => {
    expect(anchorAt([piece(false, false), piece(true, true), piece(true, false)])).toBe(-1);
    expect(anchorAt([piece(false, false), piece(true, true), piece(false, false)])).toBe(-1);
    expect(anchorAt([])).toBe(-1);
  });
});

describe("a turn's gather (timeline/gather.ts)", () => {
  it('the conversation is drawn as far up as the pieces gave up above the anchor, and the anchor is held still', () => {
    expect(gatherPlan({ down: 180, inView: 500 })).toEqual({ glide: -180, hold: 180 });
  });

  it('only the part in view travels', () => {
    expect(gatherPlan({ down: 800, inView: 420 })).toEqual({ glide: -420, hold: 420 });
  });

  it("the turn's line taller than what folded: what is above went up, and comes up from where it stood", () => {
    expect(gatherPlan({ down: -12, inView: 400 })).toEqual({ glide: 12, hold: -12 });
  });

  it('nothing came down: nothing glides', () => {
    expect(gatherPlan({ down: 0, inView: 300 })).toEqual({ glide: 0, hold: 0 });
    expect(gatherPlan({ down: 80, inView: -10 })).toEqual({ glide: 0, hold: 0 });
  });

  it('its clock keeps the fastest frame of the rise for a usual gather, within bounds', () => {
    expect(gatherMs(80)).toBe(240);
    expect(gatherMs(180)).toBe(Math.round((180 * 1.82) / 0.72));
    expect(gatherMs(2000)).toBe(GATHER_MAX_MS);
  });

  it('the conversation comes down by a transform of its own and the anchor is held on the same clock and curve; a follow beside it leaves both alone', () => {
    const inner = fakeEl();
    const answer = fakeEl();
    const foot = fakeEl();
    glideGather(inner.el, [answer.el, foot.el], -180, 180, 0);
    const ms = gatherMs(180);
    expect(inner.made[0].frames).toEqual([{ transform: 'translateY(-180.00px)' }, { transform: 'none' }]);
    expect(inner.made[0].opts).toMatchObject({ duration: ms, easing: RISE.css });
    for (const row of [answer, foot]) {
      expect(row.made[0].frames).toEqual([{ translate: '0 180.00px' }, { translate: '0 0' }]);
      expect(row.made[0].opts).toMatchObject({ duration: ms, easing: RISE.css });
    }
    expect(gatherDrawn(inner.el, 0)).toBe(-180);
    expect(gatherDrawn(inner.el, ms / 2)).toBeCloseTo(-180 * (1 - RISE.at(0.5)), 5);
    followY(inner.el, 24, 60, endStiffness);
    expect(inner.made[0].anim.playState).toBe('running');
    expect(gatherDrawn(inner.el, ms / 2)).toBeCloseTo(-180 * (1 - RISE.at(0.5)), 5);
  });

  it('a second gather under way carries on from where the first stands, and so do the first one\'s holds', () => {
    const inner = fakeEl();
    const a = fakeEl();
    const b = fakeEl();
    glideGather(inner.el, [a.el], -100, 100, 0);
    const left = gatherDrawn(inner.el, 50);
    inner.at(50);
    a.at(50);
    glideGather(inner.el, [b.el], -60, 60, 50);
    expect(inner.made[0].anim.playState).toBe('idle');
    expect(inner.made[1].frames[0]).toEqual({ transform: `translateY(${(left - 60).toFixed(2)}px)` });
    // The first hold is made again on the new clock from what it had left, never left on its old one.
    expect(a.made[0].anim.playState).toBe('idle');
    expect(ys(a.made[1].frames)[0]).toBeCloseTo(-left, 1);
    expect(a.made[1].opts.duration).toBe(inner.made[1].opts.duration);
    expect(ys(b.made[0].frames)[0]).toBeCloseTo(60, 1);
  });
});

describe('a send right after a turn ends (gather.ts handGather)', () => {
  it("with the acts row's follow still under way beside the gather (the usual case): nothing above the answer jumps, the answer keeps its place", () => {
    const inner = fakeEl();
    const answer = fakeEl();
    // The acts row came under the answer as the turn settled: a follow of 32 px from 0 ms.
    followY(inner.el, 32, 0, endStiffness);
    inner.at(127);
    answer.at(127);
    glideGather(inner.el, [answer.el], -200, 200, 127);
    const t = 330;
    const hold0 = 200 * (1 - RISE.at((t - 127) / gatherMs(200)));
    const above0 = drawnOff(inner.el, t);
    const answer0 = above0 + hold0;
    expect(drawnY(inner.el, t)).toBeGreaterThan(1);
    inner.at(t);
    answer.at(t);
    handGather(inner.el, t);
    expect(gathering(inner.el)).toBe(false);
    expect(inner.made.filter((m) => m.anim.playState === 'running' && 'transform' in m.frames[0])).toHaveLength(0);
    // One run now carries the follow and the gather's remainder; the answer is held by the gather's part only.
    const above1 = drawnOff(inner.el, t);
    const answer1 = above1 + ys(answer.made.at(-1)!.frames)[0];
    expect(above1).toBeCloseTo(above0, 1);
    expect(answer1).toBeCloseTo(answer0, 1);
    expect(answer.made.at(-1)!.opts.duration).toBe(inner.made.at(-1)!.opts.duration);
  });

  it('with nothing else under way it goes on as the dock\'s glide alone', () => {
    const inner = fakeEl();
    const answer = fakeEl();
    glideGather(inner.el, [answer.el], -180, 180, 0);
    const t = 200;
    const left = gatherDrawn(inner.el, t);
    inner.at(t);
    answer.at(t);
    handGather(inner.el, t);
    expect(drawnOff(inner.el, t)).toBeCloseTo(left, 5);
    expect(ys(answer.made.at(-1)!.frames)[0]).toBeCloseTo(-left, 1);
  });

  it('with no gather under way it does nothing', () => {
    const inner = fakeEl();
    handGather(inner.el, 0);
    expect(inner.made).toHaveLength(0);
  });
});

describe('a row that mounts while the gather glides (gather.ts holdWithGather)', () => {
  it('is held by what the gather has left, on its clock and start: it stands at its place', () => {
    const inner = fakeEl();
    const late = fakeEl();
    glideGather(inner.el, [], -200, 200, 0);
    late.at(140);
    holdWithGather(inner.el, late.el);
    const m = late.made[0];
    expect(m.anim.startTime).toBe(0);
    expect(m.opts).toMatchObject({ duration: gatherMs(200), easing: RISE.css });
    for (const t of [140, 300, 500]) {
      const hold = ys(m.frames)[0] * (1 - RISE.at(Math.min(1, t / gatherMs(200))));
      expect(gatherDrawn(inner.el, t) + hold).toBeCloseTo(0, 5);
    }
  });

  it('handed over to a send later, it keeps its own remainder like the rest', () => {
    const inner = fakeEl();
    const late = fakeEl();
    glideGather(inner.el, [], -200, 200, 0);
    holdWithGather(inner.el, late.el);
    inner.at(250);
    late.at(250);
    const left = gatherDrawn(inner.el, 250);
    handGather(inner.el, 250);
    expect(ys(late.made.at(-1)!.frames)[0]).toBeCloseTo(-left, 1);
  });
});

/** A turn's DOM as the gather reads it: direct children with their classes, marks and offsets. */
function fakeTurn(kids: { fold: boolean; open: boolean; top: number; h: number }[], view = { scrollTop: 0 }) {
  const attrs = new Set<string>();
  const anims: Element[] = [];
  const scroller = { getBoundingClientRect: () => ({ top: -view.scrollTop }) };
  const inner = { ...fakeEl(), parentElement: scroller } as unknown as ReturnType<typeof fakeEl> & { parentElement: unknown };
  const innerEl = Object.assign(inner.el, { offsetTop: 0, offsetParent: null, parentElement: scroller });
  const tg = {
    isConnected: true,
    offsetTop: 0,
    offsetParent: innerEl,
    parentElement: innerEl,
    nextElementSibling: null,
    children: [] as unknown[],
    setAttribute: (a: string) => attrs.add(a),
    removeAttribute: (a: string) => attrs.delete(a),
    hasAttribute: (a: string) => attrs.has(a),
    closest: () => innerEl,
  };
  tg.children = kids.map((k) => {
    const f = fakeEl();
    anims.push(f.el);
    return Object.assign(f.el, {
      offsetTop: k.top,
      offsetParent: innerEl,
      parentElement: tg,
      classList: { contains: (c: string) => c === 'tl-fold' && k.fold },
      hasAttribute: (a: string) => a === 'data-open' && k.open,
      getBoundingClientRect: () => ({ top: k.top - view.scrollTop }),
      made: f.made,
    });
  });
  return { tg: tg as unknown as HTMLElement, attrs, inner, kids, view };
}

describe('a gather on a turn as it ends (gather.ts startGather)', () => {
  let observed: (() => void)[] = [];
  beforeEach(() => {
    vi.useFakeTimers();
    observed = [];
    vi.stubGlobal('window', { setTimeout: (f: () => void, ms: number) => setTimeout(f, ms), clearTimeout: (t: number) => clearTimeout(t) });
    vi.stubGlobal('document', { documentElement: { style: { zoom: '' } } });
    vi.stubGlobal('getComputedStyle', () => ({ paddingBottom: '200px' }));
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(private f: () => void) {}
        observe() {
          observed.push(this.f);
        }
        disconnect() {}
      },
    );
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('a failed turn: the error card stays still, what stood above it comes down by what the fold gave up', async () => {
    // message 0-60, reply 60-90 (open), line 90-120 (open), a run 120-300 (closing), the error card 300-360, the foot 360-390
    const t = fakeTurn([
      { fold: false, open: false, top: 0, h: 60 },
      { fold: true, open: true, top: 60, h: 30 },
      { fold: true, open: true, top: 90, h: 30 },
      { fold: true, open: false, top: 120, h: 180 },
      { fold: false, open: false, top: 300, h: 60 },
      { fold: false, open: false, top: 360, h: 30 },
    ]);
    startGather(t.tg, { current: true });
    await Promise.resolve();
    expect(t.attrs.has('data-gather')).toBe(true);
    vi.advanceTimersByTime(GATHER_OUT_MS);
    expect(t.attrs.has('data-gathered')).toBe(true);
    // The layout closed the run: the error card and the foot are 180 px higher in the turn, the view kept its end.
    (t.tg.children[4] as unknown as { offsetTop: number }).offsetTop = 120;
    (t.tg.children[5] as unknown as { offsetTop: number }).offsetTop = 180;
    observed.shift()!();
    const conv = t.inner.made.at(-1)!;
    expect(conv.frames[0]).toEqual({ transform: 'translateY(-180.00px)' });
    // The error card and the foot are held; the reply above the fold is not.
    const card = (t.tg.children[4] as unknown as { made: typeof conv[] }).made;
    const reply = (t.tg.children[1] as unknown as { made: typeof conv[] }).made;
    expect(card[0].frames[0]).toEqual({ translate: '0 180.00px' });
    expect(reply).toHaveLength(0);
  });

  it('a turn that closes nothing with words after it (an early Stop): no gather at all, before its first frame', async () => {
    const t = fakeTurn([
      { fold: false, open: false, top: 0, h: 60 },
      { fold: true, open: true, top: 60, h: 30 },
      { fold: true, open: false, top: 90, h: 120 },
    ]);
    startGather(t.tg, { current: true });
    expect(t.attrs.has('data-gather')).toBe(true);
    await Promise.resolve();
    expect(t.attrs.has('data-gather')).toBe(false);
    vi.advanceTimersByTime(GATHER_OUT_MS + 2000);
    expect(t.attrs.has('data-gathered')).toBe(false);
    expect(observed).toHaveLength(0);
  });

  it('undone (the turn runs again): its timers, observer and glide go, its marks too', async () => {
    const t = fakeTurn([
      { fold: false, open: false, top: 0, h: 60 },
      { fold: true, open: false, top: 60, h: 120 },
      { fold: true, open: true, top: 180, h: 60 },
    ]);
    const end = startGather(t.tg, { current: true });
    await Promise.resolve();
    vi.advanceTimersByTime(GATHER_OUT_MS);
    (t.tg.children[2] as unknown as { offsetTop: number }).offsetTop = 60;
    observed.shift()!();
    const conv = t.inner.made.at(-1)!;
    expect(conv.anim.playState).toBe('running');
    end();
    expect(conv.anim.playState).toBe('idle');
    expect((t.tg.children[2] as unknown as { made: typeof conv[] }).made[0].anim.playState).toBe('idle');
    expect(t.attrs.size).toBe(0);
  });

  it("a send's lift already moves the conversation: it gives up before the layout closes, never after", async () => {
    const t = fakeTurn([
      { fold: false, open: false, top: 0, h: 60 },
      { fold: true, open: false, top: 60, h: 120 },
      { fold: true, open: true, top: 180, h: 60 },
    ]);
    startGather(t.tg, { current: true });
    await Promise.resolve();
    Object.assign(t.inner.el, { getAnimations: () => [{ playState: 'running', effect: { getKeyframes: () => [{ transform: 'translateY(-12px)' }] } }] });
    vi.advanceTimersByTime(GATHER_OUT_MS);
    expect(t.attrs.size).toBe(0);
    expect(observed).toHaveLength(0);
  });

  it('its marks go when the glide is home', async () => {
    const t = fakeTurn([
      { fold: false, open: false, top: 0, h: 60 },
      { fold: true, open: false, top: 60, h: 120 },
      { fold: true, open: true, top: 180, h: 60 },
    ]);
    startGather(t.tg, { current: true });
    await Promise.resolve();
    vi.advanceTimersByTime(GATHER_OUT_MS);
    (t.tg.children[2] as unknown as { offsetTop: number }).offsetTop = 60;
    observed.shift()!();
    expect(t.attrs.has('data-gathered')).toBe(true);
    t.inner.made.at(-1)!.anim.finish();
    await Promise.resolve();
    await Promise.resolve();
    expect(t.attrs.size).toBe(0);
  });

  it('the view let go of its end before the layout closed: nothing glides', async () => {
    const t = fakeTurn([
      { fold: false, open: false, top: 0, h: 60 },
      { fold: true, open: false, top: 60, h: 120 },
      { fold: true, open: true, top: 180, h: 60 },
    ]);
    const kept = { current: true };
    startGather(t.tg, kept);
    await Promise.resolve();
    vi.advanceTimersByTime(GATHER_OUT_MS);
    kept.current = false;
    (t.tg.children[2] as unknown as { offsetTop: number }).offsetTop = 60;
    observed.shift()!();
    expect(t.inner.made).toHaveLength(0);
    expect(t.attrs.size).toBe(0);
  });
});
