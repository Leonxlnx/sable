import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Streaming without a step (cook r06, motion track item 1): the follow is never faster than 12 px a
 * frame (stack-glide.ts `followPath`), and the reveal opens the next line or block only once it fits
 * the room under the newest words (smooth.ts, `followOwed`). The hook runs on a minimal React, as in
 * smooth-reveal.test.ts.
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
const F = { owed: null as null | { owed: number; room: number } };

const { useSmoothLength, opensLine, lineGrowth, waitForRoom, LINE_PX, BLOCK_PX, FENCE_PX } = await import('../src/features/timeline/smooth');
waitForRoom(() => F.owed);

let frames: ((t: number) => void)[] = [];
let now = 0;

function mount(text: string) {
  R.states = [];
  R.refs = [];
  R.effects = [];
  R.pending = [];
  const follow = { current: true };
  const p = { text, streaming: true };
  const show = (next: Partial<typeof p> = {}) => {
    Object.assign(p, next);
    R.si = R.ri = R.ei = 0;
    const len = useSmoothLength(p.text, p.streaming, follow, undefined, false);
    const due = R.pending;
    R.pending = [];
    for (const f of due) f();
    return len;
  };
  return { show };
}

function frame(m: ReturnType<typeof mount>, step = 16.7): number {
  now += step;
  const due = frames;
  frames = [];
  for (const f of due) f(now);
  return m.show();
}

beforeEach(() => {
  frames = [];
  now = 1000;
  F.owed = null;
  vi.stubGlobal('window', {});
  vi.stubGlobal('requestAnimationFrame', (f: (t: number) => void) => frames.push(f));
  vi.stubGlobal('cancelAnimationFrame', () => {});
  vi.spyOn(performance, 'now').mockImplementation(() => now);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('what a line break opens (smooth.ts opensLine, lineGrowth)', () => {
  it('finds the break the reveal crosses only when words follow it', () => {
    const t = 'One line.\n\nNext paragraph.';
    expect(opensLine(t, 0, 9)).toBe(-1);
    expect(opensLine(t, 0, 10)).toBe(-1);
    expect(opensLine(t, 0, 11)).toBe(-1);
    expect(opensLine(t, 0, 13)).toBe(9);
    expect(opensLine(t, 10, 13)).toBe(10);
  });

  it('reads a block by its marks', () => {
    expect(lineGrowth('Text.\n\nMore.', 5)).toBe(BLOCK_PX);
    // The blank line already shown: the next break still opens a paragraph.
    expect(lineGrowth('Text.\n\nMore.', 6)).toBe(BLOCK_PX);
    expect(lineGrowth('Text.\n## Heading', 5)).toBe(BLOCK_PX);
    expect(lineGrowth('Text.\n```ts\nconst a = 1;', 5)).toBe(FENCE_PX);
    expect(lineGrowth('Text:\n- first', 5)).toBe(BLOCK_PX);
    expect(lineGrowth('- first\n- second', 7)).toBe(LINE_PX);
    // The divider brings the whole table in at once; a row after it is a line.
    expect(lineGrowth('| a | b |\n|---|---|', 9)).toBe(BLOCK_PX);
    expect(lineGrowth('| a | b |\n| c | d |', 9)).toBe(LINE_PX);
    expect(lineGrowth('const a = 1;\nconst b = 2;', 12)).toBe(LINE_PX);
  });
});

describe('the reveal waits at a block that does not fit yet (smooth.ts, followOwed)', () => {
  const TEXT = 'The first paragraph is here and it is done.\n\n## A heading that opens at once';
  const nl = TEXT.indexOf('\n');

  it('with nothing owed it reveals straight through', () => {
    const m = mount(TEXT.slice(0, nl));
    m.show();
    m.show({ text: TEXT });
    let n = 0;
    for (let i = 0; i < 120 && n < TEXT.length; i++) n = frame(m);
    expect(n).toBe(TEXT.length);
  });

  it('while the follow still owes more than the block leaves room for, it stops at the break, then goes on once it fits', () => {
    const m = mount(TEXT.slice(0, nl));
    m.show();
    m.show({ text: TEXT });
    F.owed = { owed: 40, room: 70 };
    const seen: number[] = [];
    for (let i = 0; i < 6; i++) seen.push(frame(m));
    // Never past the break while it does not fit (a bare line break may show: it opens nothing).
    for (const n of seen) expect(TEXT.slice(0, n).trimEnd()).toBe(TEXT.slice(0, nl));
    // The follow has made room: the block opens.
    F.owed = { owed: 4, room: 70 };
    let n = 0;
    for (let i = 0; i < 120 && n < TEXT.length; i++) n = frame(m);
    expect(n).toBe(TEXT.length);
  });

  it('never waits longer than its bound', () => {
    const m = mount(TEXT.slice(0, nl));
    m.show();
    m.show({ text: TEXT });
    F.owed = { owed: 60, room: 70 };
    let n = 0;
    let at = 0;
    for (let i = 0; i < 60; i++) {
      n = frame(m);
      if (n > nl && !at) at = now;
    }
    expect(n).toBe(TEXT.length);
    // The break was reached within a frame or two; the block opened no later than about 200 ms after.
    expect(at - 1000).toBeLessThan(300);
  });

  it('right after a block opened, the next words of a paragraph wait too (any of them may wrap onto a new line)', () => {
    const para = 'Words that run on and on in one paragraph';
    const m = mount(para.slice(0, 5));
    m.show();
    m.show({ text: para });
    F.owed = { owed: 55, room: 70 };
    const held = [frame(m), frame(m), frame(m)];
    for (const n of held) expect(n).toBe(5);
    F.owed = { owed: 40, room: 70 };
    let n = 0;
    for (let i = 0; i < 120 && n < para.length; i++) n = frame(m);
    expect(n).toBe(para.length);
  });

  it('a plain line of a list waits only when even a line does not fit', () => {
    const list = '- first item\n- second item';
    const at = list.indexOf('\n');
    const m = mount(list.slice(0, at));
    m.show();
    m.show({ text: list });
    // 30 px of a line fit in a room of 70 with 30 owed: no wait.
    F.owed = { owed: 30, room: 70 };
    let n = 0;
    for (let i = 0; i < 60 && n < list.length; i++) n = frame(m);
    expect(n).toBe(list.length);
  });
});
