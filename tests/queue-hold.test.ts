import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { followStart, followY, glideY, gliding, holdTogether, springAt } from '../src/features/composer/stack-glide';

/** A stand-in for an element and its animations: what the glides ask of them, nothing drawn. */
function fakeEl() {
  type Anim = { playState: string; startTime: number | null; frames: Keyframe[]; finished: Promise<void>; pause(): void; play(): void; cancel(): void };
  const made: Anim[] = [];
  const attrs = new Set<string>();
  const el = {
    animate(frames: Keyframe[]) {
      let done: () => void = () => {};
      let fail: (e: unknown) => void = () => {};
      const finished = new Promise<void>((res, rej) => {
        done = res;
        fail = rej;
      });
      finished.catch(() => {});
      const anim: Anim = {
        playState: 'running',
        startTime: null,
        frames,
        finished,
        pause() {
          this.playState = 'paused';
        },
        play() {
          this.playState = 'running';
        },
        cancel() {
          this.playState = 'idle';
          fail(new Error('cancelled'));
        },
      };
      void done;
      made.push(anim);
      return anim;
    },
    getAnimations: () => made.filter((a) => a.playState === 'running'),
    setAttribute: (n: string) => attrs.add(n),
    removeAttribute: (n: string) => attrs.delete(n),
    hasAttribute: (n: string) => attrs.has(n),
  };
  return { el: el as unknown as Element, made, attrs };
}

describe('one gate for one change of the dock (stack-glide.ts together, holdTogether)', () => {
  let frames: ((t: number) => void)[] = [];
  let now = 0;
  const frame = (t: number) => {
    now = t;
    const due = frames;
    frames = [];
    for (const f of due) f(t);
  };
  beforeEach(() => {
    frames = [];
    now = 0;
    vi.useFakeTimers();
    vi.stubGlobal('window', { setTimeout: (f: () => void, ms: number) => setTimeout(f, ms), clearTimeout: (id: number) => clearTimeout(id) });
    vi.stubGlobal('requestAnimationFrame', (f: (t: number) => void) => frames.push(f));
    vi.spyOn(performance, 'now').mockImplementation(() => now);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('the tray held in the click and the conversation held in the frame after set off in the same frame', () => {
    // The tray's glide is made in the click's commit, the conversation's end in the observer of the
    // next frame: on a gate each, the second set off a frame after the first (two clocks).
    const tray = fakeEl();
    const conv = fakeEl();
    glideY(tray.el, -64, 0, { hold: true });
    frame(10);
    now = 12;
    glideY(conv.el, 64, 12, { hold: true });
    frame(26);
    expect(tray.made[0].playState).toBe('paused');
    expect(conv.made[0].playState).toBe('paused');
    frame(43);
    expect(tray.made[0].playState).toBe('running');
    expect(conv.made[0].playState).toBe('running');
  });

  it('the frames of the fold measured in a trace: nothing sets off into the GPU gap', () => {
    // r03 trace of the last row's removal: main frames at 12, 38, 53, then none until 90 (the GPU
    // painted the new cut for 34 ms), then on time again.
    const tray = fakeEl();
    glideY(tray.el, 64, 0, { hold: true });
    for (const t of [12, 38, 53, 90]) {
      frame(t);
      expect(tray.made[0].playState).toBe('paused');
    }
    frame(97);
    expect(tray.made[0].playState).toBe('paused');
    frame(104);
    expect(tray.made[0].playState).toBe('running');
  });

  it('a dead copy held beside the glides plays from its start with them', () => {
    const tray = fakeEl();
    const copy = fakeEl();
    glideY(tray.el, -64, 0, { hold: true });
    const slide = copy.el.animate([{ translate: '0 0' }, { translate: '0 64px' }], { duration: 260 }) as unknown as Animation;
    holdTogether([slide, null]);
    expect(copy.made[0].playState).toBe('paused');
    for (const t of [16, 33, 50]) frame(t);
    expect(copy.made[0].playState).toBe('running');
    expect(tray.made[0].playState).toBe('running');
  });

  it('a change made well after the gate opened waits on a gate of its own', () => {
    const a = fakeEl();
    glideY(a.el, -28, 0, { hold: true });
    for (const t of [16, 33, 50]) frame(t);
    expect(a.made[0].playState).toBe('running');
    now = 400;
    const b = fakeEl();
    glideY(b.el, -28, 400, { hold: true });
    expect(b.made[0].playState).toBe('paused');
    for (const t of [416, 433, 450]) frame(t);
    expect(b.made[0].playState).toBe('running');
  });
});

describe('where a follow starts (stack-glide.ts followStart)', () => {
  const limit = { max: 70, easy: 32 };

  it('a line or two from rest is left as it was', () => {
    expect(followStart(28, 0, 10, limit)).toEqual({ from: 28, v0: 0 });
  });

  it('two blocks a few frames apart (95 px, r02) start at the room, hurried as a start beyond the easy way is (cook r07)', () => {
    // Cut to the room; its speed stays the hurried one (the first frame's displacement is bounded by the
    // path, `followPath`'s `firstV`, follow-bound.test.ts), never zeroed: from rest it sat on the edge longer.
    const s = followStart(95, -40, 25, limit);
    expect(s.from).toBe(70);
    expect(s.v0).toBe(-25 * (70 - 32));
    const t = followStart(75, -900, 25, limit);
    expect(t.from).toBe(70);
    expect(t.v0).toBe(-25 * (70 - 32));
  });

  it('a block within the room leaves at once and never passes its place', () => {
    const w = 20;
    const s = followStart(60, 0, w, limit);
    expect(s.from).toBe(60);
    expect(s.v0).toBe(-w * 28);
    let prev = s.from;
    for (let t = 1; t <= 1500; t++) {
      const x = springAt(s.from, s.v0, w, t / 1000).x;
      expect(x).toBeGreaterThanOrEqual(-1e-9);
      expect(x).toBeLessThanOrEqual(prev + 1e-9);
      prev = x;
    }
    // Faster out of the edge's way than from rest: after 30 ms it is lower than a spring from rest would be.
    expect(springAt(s.from, s.v0, w, 0.03).x).toBeLessThan(springAt(60, 0, w, 0.03).x - 5);
  });

  it('a speed carried on that would pass home is held to the fastest that does not', () => {
    const s = followStart(40, -5000, 20, limit);
    expect(s.v0).toBe(-20 * 40);
  });

  it('no room at all: it starts at its place', () => {
    expect(followStart(30, 0, 10, { max: -4, easy: 32 }).from).toBe(0);
  });
});

describe('a follow that holds the live line in place (stack-glide.ts followY with a hold)', () => {
  it('the held row takes the same path back, so it stands still on screen', () => {
    const content = fakeEl();
    const line = fakeEl();
    followY(content.el, 23, 0, 10, undefined, { el: line.el, share: 1 });
    expect(content.made).toHaveLength(1);
    expect(line.made).toHaveLength(1);
    const there = content.made[0].frames.map((f) => parseFloat(String(f.translate).split(' ')[1]));
    const back = line.made[0].frames.map((f) => parseFloat(String(f.translate).split(' ')[1]));
    expect(back).toHaveLength(there.length);
    there.forEach((y, i) => expect(back[i] + y).toBeCloseTo(0, 1));
    expect(line.attrs.has('data-riding')).toBe(true);
  });

  it('a change taller than the row: only the row is taken back, the rest it rides', () => {
    const content = fakeEl();
    const line = fakeEl();
    followY(content.el, 76, 0, 10, undefined, { el: line.el, share: 0.5 });
    const there = parseFloat(String(content.made[0].frames[0].translate).split(' ')[1]);
    const back = parseFloat(String(line.made[0].frames[0].translate).split(' ')[1]);
    expect(there).toBeCloseTo(76, 1);
    expect(back).toBeCloseTo(-38, 1);
  });

  it('the next line carries the follow on and lets the old hold go with it', async () => {
    const content = fakeEl();
    const line = fakeEl();
    followY(content.el, 23, 0, 10, undefined, { el: line.el, share: 1 });
    followY(content.el, 23, 50, 10);
    expect(line.made[0].playState).toBe('idle');
    await Promise.resolve();
    await Promise.resolve();
    expect(line.attrs.has('data-riding')).toBe(false);
  });
});

describe('the review of the holds (cook r03, findings 4 and 5)', () => {
  it('a tray glide replaced by one that still waits for the page is still under way (the list keeps its overflow open)', () => {
    vi.stubGlobal('window', { setTimeout: () => 0, clearTimeout: () => {} });
    vi.stubGlobal('requestAnimationFrame', () => 0);
    try {
      const tray = fakeEl();
      expect(gliding(tray.el)).toBe(false);
      glideY(tray.el, 28, 0, { hold: true });
      // The second removal, a moment later: the first glide is cancelled, the second waits paused.
      glideY(tray.el, 28, 30, { hold: true });
      expect(tray.made[0].playState).toBe('idle');
      expect(tray.made[1].playState).toBe('paused');
      expect(gliding(tray.el)).toBe(true);
      tray.made[1].cancel();
      expect(gliding(tray.el)).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
    const src = readFileSync('src/features/composer/QueueTray.tsx', 'utf8');
    expect(src).toContain("if (!gliding(cq)) list.style.overflow = '';");
  });

  it('the dock taking over a follow that held the live line leaves no riding mark on it', async () => {
    const content = fakeEl();
    const line = fakeEl();
    followY(content.el, 23, 0, 10, undefined, { el: line.el, share: 1 });
    expect(line.attrs.has('data-riding')).toBe(true);
    // The dock gets shorter: its glide replaces the follow and holds the same row with an animation of its own.
    glideY(content.el, -30, 10, { ms: 260, beside: () => [line.el.animate([{ translate: '0 30px' }, { translate: '0 0' }]) as unknown as Animation] });
    expect(line.made[0].playState).toBe('idle');
    await Promise.resolve();
    await Promise.resolve();
    expect(line.attrs.has('data-riding')).toBe(false);
  });

  it('a newer follow holding the same row keeps the mark', async () => {
    const content = fakeEl();
    const line = fakeEl();
    followY(content.el, 23, 0, 10, undefined, { el: line.el, share: 1 });
    followY(content.el, 23, 40, 10, undefined, { el: line.el, share: 1 });
    await Promise.resolve();
    await Promise.resolve();
    expect(line.attrs.has('data-riding')).toBe(true);
  });
});
