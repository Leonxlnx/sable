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
/** What the follow owes: `until` is when its own path is down to a way (ms). */
const F = { owed: null as null | { owed: number; room: number; until?: (x: number) => number } };
const soon = (owed: number, room: number, ms = 40) => ({ owed, room, until: () => ms });

const { useSmoothLength, opensLine, lineGrowth, waitForRoom, LINE_PX, BLOCK_PX, FENCE_PX } = await import('../src/features/timeline/smooth');

let frames: ((t: number) => void)[] = [];
let now = 0;

function mount(text: string) {
  R.states = [];
  R.refs = [];
  R.effects = [];
  R.pending = [];
  const follow = { current: true };
  waitForRoom(follow, () => F.owed);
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
    F.owed = soon(40, 70);
    const seen: number[] = [];
    for (let i = 0; i < 4; i++) seen.push(frame(m));
    // Never past the break while it does not fit (a bare line break may show: it opens nothing).
    for (const n of seen) expect(TEXT.slice(0, n).trimEnd()).toBe(TEXT.slice(0, nl));
    // The follow has made room: the block opens.
    F.owed = soon(4, 70);
    let n = 0;
    for (let i = 0; i < 120 && n < TEXT.length; i++) n = frame(m);
    expect(n).toBe(TEXT.length);
  });

  it('never waits longer than its bound', () => {
    const m = mount(TEXT.slice(0, nl));
    m.show();
    m.show({ text: TEXT });
    F.owed = soon(60, 70);
    let n = 0;
    let at = 0;
    for (let i = 0; i < 60; i++) {
      n = frame(m);
      if (n > nl && !at) at = now;
    }
    expect(n).toBe(TEXT.length);
    // The break was reached within a frame or two; the block opened no later than its 100 ms bound after.
    expect(at - 1000).toBeLessThan(160);
  });

  it('a word that may wrap onto a new line (no break crossed) waits one frame at most', () => {
    const para = 'Words that run on and on in one paragraph';
    // Frames until the next word shows: with nothing owed, and with a follow that owes more than a line's room.
    const firstWordAt = (owed: typeof F.owed) => {
      const m = mount(para.slice(0, 5));
      m.show();
      m.show({ text: para });
      F.owed = owed;
      for (let i = 1; i <= 20; i++) if (frame(m) > 5) return i;
      return Infinity;
    };
    const free = firstWordAt(null);
    expect(free).toBeLessThan(20);
    expect(firstWordAt(soon(55, 70, 30))).toBe(free + 1);
  });

  it('a plain line of a list waits only when even a line does not fit', () => {
    const list = '- first item\n- second item';
    const at = list.indexOf('\n');
    const m = mount(list.slice(0, at));
    m.show();
    m.show({ text: list });
    // 30 px of a line fit in a room of 70 with 30 owed: no wait.
    F.owed = soon(30, 70);
    let n = 0;
    for (let i = 0; i < 60 && n < list.length; i++) n = frame(m);
    expect(n).toBe(list.length);
  });
});

describe('the waits stay few and short (the pause budget)', () => {
  const TEXT = 'The first paragraph is here and it is done.\n\n## A heading that opens at once';
  const nl = TEXT.indexOf('\n');

  it("the follow's own path says the block fits only later than about 80 ms: it opens now, the bounded cut carries it", () => {
    const m = mount(TEXT.slice(0, nl));
    m.show();
    m.show({ text: TEXT });
    F.owed = soon(60, 70, 200);
    let n = 0;
    let at = 0;
    for (let i = 0; i < 40; i++) {
      n = frame(m);
      if (n > nl + 2 && !at) at = now;
    }
    expect(n).toBe(TEXT.length);
    // No wait: the block opens as soon as the reveal reaches it (a frame or two, as with nothing owed).
    const free = mount(TEXT.slice(0, nl));
    free.show();
    free.show({ text: TEXT });
    F.owed = null;
    let k = 0;
    let atFree = 0;
    const t0 = now;
    for (let i = 0; i < 40; i++) {
      k = frame(free);
      if (k > nl + 2 && !atFree) atFree = now - t0;
    }
    expect(at - 1000).toBeLessThanOrEqual(atFree + 1);
  });

  it('at most one wait in 600 ms: a second block right after the first opens without one', () => {
    const two = 'First line here.\n\n## One\n\n## Two that comes right after';
    const b1 = two.indexOf('\n');
    const b2 = two.indexOf('\n', two.indexOf('## One'));
    const m = mount(two.slice(0, b1));
    m.show();
    m.show({ text: two });
    F.owed = soon(60, 70, 40);
    const seen: number[] = [];
    for (let i = 0; i < 30; i++) seen.push(frame(m, 30));
    // The first break held at least a frame; the second was crossed as soon as the reveal got there.
    expect(seen.filter((n) => n > 0 && n <= b1 + 2).length).toBeGreaterThan(1);
    // A wait shows the break itself, frame after frame: never two frames on it at the second one.
    const heldAtSecond = seen.filter((n, i) => i > 0 && n === b2 && seen[i - 1] === b2).length;
    expect(heldAtSecond).toBe(0);
    expect(seen.at(-1)).toBe(two.length);
  });

  it('never a wait once the stream has ended: the rest drains', () => {
    const m = mount(TEXT.slice(0, nl));
    m.show();
    m.show({ text: TEXT, streaming: false });
    F.owed = soon(60, 70, 40);
    const seen: number[] = [];
    for (let i = 0; i < 12; i++) seen.push(frame(m));
    // Never held at the break (a wait stood there for several frames).
    expect(seen.filter((n) => n <= nl + 2).length).toBeLessThanOrEqual(1);
    expect(seen.at(-1)).toBe(TEXT.length);
  });

  it('let go after a wait, one line opens in that frame, never several', () => {
    const code = 'Intro.\n\n```ts\na = 1;\nb = 2;\nc = 3;\nd = 4;\ne = 5;\nf = 6;\n```';
    const first = code.indexOf('\n');
    const m = mount(code.slice(0, first));
    m.show();
    m.show({ text: code });
    F.owed = soon(60, 70, 60);
    for (let i = 0; i < 2; i++) expect(frame(m, 30)).toBe(first);
    F.owed = soon(0, 70);
    const n = frame(m, 48);
    expect(n).toBeGreaterThan(first);
    // The fence's first line at most: the position ran on meanwhile, but no second line opens in this frame.
    const opened = code.slice(first, n).split('\n').filter((l) => l.trim()).length;
    expect(opened).toBeLessThanOrEqual(1);
  });
});

/** A follow that owes `owed0` px from now and comes home at the bound (0.72 px/ms): its owed way and its own path, read at the test's clock. */
function lag(owed0: number, room: number) {
  const t0 = now;
  const owed = () => Math.max(0, owed0 - 0.72 * (now - t0));
  return {
    get owed() {
      return owed();
    },
    room,
    until: (x: number) => Math.max(0, (owed() - x) / 0.72),
  };
}

describe('whitespace, words and the stillness bound (review of round 6, findings 3 and 4)', () => {
  it('the blank line before a heading neither waits nor spends the wait: the heading waits for its room', () => {
    const text = 'Intro line here.\n\n## Heading that opens at once';
    const nl = text.indexOf('\n');
    const head = text.indexOf('##');
    const m = mount(text.slice(0, nl));
    m.show();
    m.show({ text });
    const t0 = now;
    F.owed = lag(60, 70);
    const seen: { n: number; t: number }[] = [];
    for (let i = 0; i < 40; i++) seen.push({ n: frame(m), t: now - t0 });
    // The blank line never stands alone on screen, and the heading opens only once the follow made room for it.
    expect(seen.some((s) => s.n > nl && s.n <= head)).toBe(false);
    const opened = seen.find((s) => s.n > head)!;
    expect(opened.t).toBeGreaterThanOrEqual(((60 - (70 + 12 - 64)) / 0.72) - 17);
    expect(opened.t).toBeLessThanOrEqual(90 + 17);
  });

  it("a code line's indent does not end the wait for its line", () => {
    const text = 'const a = 1;\n        const b = 2;';
    const nl = text.indexOf('\n');
    const m = mount(text.slice(0, nl));
    m.show();
    m.show({ text });
    const t0 = now;
    F.owed = lag(80, 70);
    let at = -1;
    for (let i = 0; i < 30 && at < 0; i++) if (frame(m) > nl + 9) at = now - t0;
    // Its line takes 30 px: it opens once the follow owes no more than 52 px, about 38 ms in, not at the indent.
    expect(at).toBeGreaterThanOrEqual(38 - 17);
  });

  it("a word's one-frame wait never spends a break's budget", () => {
    const text = 'Words that run on and on here.\n\n## A heading right after';
    const brk = text.indexOf('\n');
    const head = text.indexOf('##');
    const m = mount(text.slice(0, 5));
    m.show();
    m.show({ text });
    F.owed = lag(75, 70);
    let rearmed = false;
    const seen: number[] = [];
    for (let i = 0; i < 60; i++) {
      const n = frame(m);
      seen.push(n);
      // The follow owes a block's worth again as the reveal reaches the break (a paragraph that wrapped).
      if (!rearmed && n >= brk - 3) {
        rearmed = true;
        F.owed = lag(60, 70);
      }
    }
    // The break waited (the text stood on it for frames), though a word's wait came less than 600 ms before.
    expect(seen.filter((n) => n === brk).length).toBeGreaterThan(1);
    expect(seen.at(-1)).toBe(text.length);
    expect(seen.some((n) => n > head)).toBe(true);
  });

  it('never still for more than about 90 ms since the text last changed, whatever the follow says', () => {
    const text = 'First paragraph done.\n\n## Heading that never fits';
    const nl = text.indexOf('\n');
    const m = mount(text.slice(0, nl));
    m.show();
    m.show({ text });
    F.owed = { owed: 60, room: 70, until: () => 40 };
    let last = now;
    let still = 0;
    let n0 = nl;
    for (let i = 0; i < 40; i++) {
      const n = frame(m);
      if (n !== n0) {
        still = Math.max(still, now - last);
        last = now;
        n0 = n;
      }
    }
    expect(n0).toBe(text.length);
    expect(still).toBeLessThanOrEqual(90 + 17);
  });
});
