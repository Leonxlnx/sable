import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * timeline/smooth.ts `useSmoothLength`, run as a hook: a minimal React (state, refs, effects of one
 * mounted component), a fake animation frame and a fake clock. What it shows frame by frame.
 */
const R = vi.hoisted(() => ({
  states: [] as unknown[],
  refs: [] as { current: unknown }[],
  effects: [] as ({ deps?: unknown[]; cleanup?: () => void } | undefined)[],
  pending: [] as (() => void)[],
  si: 0,
  ri: 0,
  ei: 0,
}));

vi.mock('react', () => ({
  useState: (init: unknown) => {
    const i = R.si++;
    if (!(i in R.states)) R.states[i] = typeof init === 'function' ? (init as () => unknown)() : init;
    return [R.states[i], (v: unknown) => (R.states[i] = typeof v === 'function' ? (v as (p: unknown) => unknown)(R.states[i]) : v)];
  },
  useRef: (init: unknown) => {
    const i = R.ri++;
    R.refs[i] ??= { current: init };
    return R.refs[i];
  },
  useEffect: (fn: () => void | (() => void), deps?: unknown[]) => {
    const i = R.ei++;
    const prev = R.effects[i];
    if (prev && deps && prev.deps && deps.length === prev.deps.length && deps.every((d, k) => Object.is(d, prev.deps![k]))) return;
    const slot: { deps?: unknown[]; cleanup?: () => void } = { deps };
    R.effects[i] = slot;
    R.pending.push(() => {
      prev?.cleanup?.();
      const c = fn();
      slot.cleanup = typeof c === 'function' ? c : undefined;
    });
  },
}));
vi.mock('../src/lib/motion', () => ({ reducedMotion: () => false }));

const { useSmoothLength, firstWord } = await import('../src/features/timeline/smooth');

let frames: ((t: number) => void)[] = [];
let now = 0;

interface Props {
  text: string;
  streaming: boolean;
  follow: { current: boolean };
  id?: string;
  arriving?: boolean;
}

/** One mounted text: `show()` renders it with the props now and runs its effects, as React would. */
function mount(props: Props) {
  R.states = [];
  R.refs = [];
  R.effects = [];
  R.pending = [];
  const p = { ...props };
  const show = (next: Partial<Props> = {}) => {
    Object.assign(p, next);
    R.si = R.ri = R.ei = 0;
    const len = useSmoothLength(p.text, p.streaming, p.follow, p.id, p.arriving ?? true);
    const due = R.pending;
    R.pending = [];
    for (const f of due) f();
    return len;
  };
  const unmount = () => {
    for (const e of R.effects) e?.cleanup?.();
  };
  return { show, unmount, props: p };
}

/** Animation frames every `step` ms for `ms` ms; the text shown after each. */
function run(m: ReturnType<typeof mount>, ms: number, step = 16.7): number[] {
  const out: number[] = [];
  const end = now + ms;
  while (now + step <= end) {
    now += step;
    const due = frames;
    frames = [];
    for (const f of due) f(now);
    out.push(m.show());
  }
  return out;
}

beforeEach(() => {
  frames = [];
  now = 1000;
  vi.stubGlobal('window', {});
  vi.stubGlobal('requestAnimationFrame', (f: (t: number) => void) => frames.push(f));
  vi.stubGlobal('cancelAnimationFrame', () => {});
  vi.spyOn(performance, 'now').mockImplementation(() => now);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const FIRST = 'Here is what I found in the error bodies so far.';

describe("an answer's first words (timeline/smooth.ts useSmoothLength)", () => {
  it('a first chunk starts with its first word in the frame it mounts, then comes at an even pace to the whole text', () => {
    const m = mount({ text: FIRST, streaming: true, follow: { current: true } });
    const at0 = m.show();
    // Never nothing (the live line goes in that commit), never the whole chunk at once.
    expect(at0).toBe('Here'.length);
    const seen = [at0, ...run(m, 3000)];
    expect(seen[seen.length - 1]).toBe(FIRST.length);
    for (let i = 1; i < seen.length; i++) {
      expect(seen[i]).toBeGreaterThanOrEqual(seen[i - 1]);
      // A word at a time at most: no chunk shown whole in a frame.
      expect(seen[i] - seen[i - 1]).toBeLessThanOrEqual(12);
    }
    // It moves in its first frames (no wait of several frames after the first word).
    expect(seen.slice(1, 6).some((n) => n > at0)).toBe(true);
  });

  it('drains quickly once the stream ends', () => {
    const m = mount({ text: FIRST, streaming: true, follow: { current: true } });
    m.show();
    run(m, 50);
    expect(m.show({ streaming: false })).toBeLessThan(FIRST.length);
    const after = run(m, 250);
    expect(after[after.length - 1]).toBe(FIRST.length);
  });

  it('a reader scrolled away gets the whole text at the next frame', () => {
    const follow = { current: true };
    const m = mount({ text: FIRST, streaming: true, follow });
    m.show();
    run(m, 34);
    follow.current = false;
    const [next] = run(m, 17);
    expect(next).toBe(FIRST.length);
  });

  it('a chat opened in its middle, or one switched back to, shows what is there', () => {
    // The timeline was just built (`live` not yet true): the same short chunk shows whole.
    expect(mount({ text: FIRST, streaming: true, follow: { current: true }, arriving: false }).show()).toBe(FIRST.length);
    // More than a first chunk.
    const long = FIRST.repeat(3);
    expect(mount({ text: long, streaming: true, follow: { current: true } }).show()).toBe(long.length);
    // A text that has ended.
    expect(mount({ text: FIRST, streaming: false, follow: { current: true } }).show()).toBe(FIRST.length);
    // A reader away from the end.
    expect(mount({ text: FIRST, streaming: true, follow: { current: false } }).show()).toBe(FIRST.length);
  });

  it('a reveal carried to a remount of the same text goes on from where it was', () => {
    const m = mount({ text: FIRST, streaming: true, follow: { current: true }, id: 'text-1' });
    m.show();
    const seen = run(m, 120);
    const was = seen[seen.length - 1];
    expect(was).toBeGreaterThan(4);
    expect(was).toBeLessThan(FIRST.length);
    m.unmount();
    now += 30;
    const again = mount({ text: FIRST, streaming: true, follow: { current: true }, id: 'text-1' });
    expect(again.show()).toBe(was);
    const on = run(again, 3000);
    expect(on[on.length - 1]).toBe(FIRST.length);
  });

  it('new text after the first chunk joins the same flow', () => {
    const m = mount({ text: 'Here is', streaming: true, follow: { current: true } });
    m.show();
    run(m, 100);
    const more = `${FIRST} And the rest of the answer follows here.`;
    m.show({ text: more });
    const seen = run(m, 4000);
    expect(seen[seen.length - 1]).toBe(more.length);
  });
});

describe('where a first chunk starts (smooth.ts firstWord)', () => {
  it('after its leading blanks and first word; a very long word shows a part and grows', () => {
    expect(firstWord('Here is')).toBe(4);
    expect(firstWord('  \n Hello world')).toBe(9);
    expect(firstWord('')).toBe(0);
    expect(firstWord('   ')).toBe(3);
    const word = 'x'.repeat(40);
    expect(firstWord(word)).toBe(24);
  });
});
