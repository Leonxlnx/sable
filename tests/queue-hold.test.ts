import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { glideY, holdTogether } from '../src/features/composer/stack-glide';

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
