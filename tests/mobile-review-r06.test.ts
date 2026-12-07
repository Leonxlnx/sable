/**
 * The review of the phone's round 6 (cook/compare/r06-phone-review.md), as behaviour: the components run here
 * under a small stand-in for React's hooks (each render calls the component, effects run in order after it, a
 * changed dependency runs its effect again), with a fake canvas and a frame queue, so what is asserted is what
 * the Field, the Haze and the question sheet do, not what their source says.
 *
 * - #1: the haze's lift never keeps a frame loop alive: covered (`hidden`), the loop ends at once; on screen it
 *   ends when the rise reaches its target; under the battery saver it is simply there.
 * - #5: the Haze keeps its canvas and its image through the 700 ms ease (no new bitmap or image per frame).
 * - #2: in a chat's question sheet "Later" puts the question aside (it keeps waiting) and "Skip" answers it with
 *   none; the deck has only Later.
 * - #3: a foot under a list on the ink lights no cell above the list's last row, and keeps its tint there.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

type Hook = { current?: unknown; v?: unknown; deps?: unknown[]; cleanup?: () => void };
const R = vi.hoisted(() => ({ hooks: [] as Hook[], slot: 0, queue: [] as (() => void)[], saver: false, kb: 0, kbFns: new Set<(l: number) => void>(), pane: 0, light: 0 }));

vi.mock('react', () => {
  const useRef = (v: unknown) => {
    const i = R.slot++;
    return (R.hooks[i] ??= { current: v });
  };
  const useEffect = (fn: () => void | (() => void), deps?: unknown[]) => {
    const i = R.slot++;
    const prev = R.hooks[i];
    if (prev && deps && prev.deps && deps.length === prev.deps.length && deps.every((d, k) => Object.is(d, prev.deps![k]))) return;
    const h: Hook = { deps, cleanup: prev?.cleanup };
    R.hooks[i] = h;
    R.queue.push(() => {
      h.cleanup?.();
      const c = fn();
      h.cleanup = typeof c === 'function' ? c : undefined;
    });
  };
  const useState = (init: unknown) => {
    const i = R.slot++;
    const h = (R.hooks[i] ??= { v: typeof init === 'function' ? (init as () => unknown)() : init });
    return [h.v, (n: unknown) => (h.v = typeof n === 'function' ? (n as (x: unknown) => unknown)(h.v) : n)];
  };
  return {
    useRef,
    useEffect,
    useLayoutEffect: useEffect,
    useState,
    useMemo: (fn: () => unknown) => (R.slot++, fn()),
    useCallback: (fn: unknown) => (R.slot++, fn),
    createContext: (v: unknown) => ({ Provider: 'provider', _v: v }),
    useContext: (c: { _v: unknown }) => c._v,
    Fragment: 'fragment',
  };
});
// (the phone's sources take React from mobile/node_modules: the same stand-in there)
vi.mock('../mobile/node_modules/react', async () => await import('react'));
vi.mock('@m/lib/screen', () => ({ onScreen: () => true, onScreenChange: () => () => {} }));
vi.mock('@m/lib/saver', () => ({ saver: () => R.saver, onSaver: () => () => {} }));
vi.mock('@m/lib/haze', async () => await import('../mobile/src/lib/haze'));
// (review r07 #9: the cells' pane share and the band's light counted, to tell a pane-only update from a whole reshape)
vi.mock('@m/lib/band', async () => {
  const m = await import('../mobile/src/lib/band');
  return { ...m, paneCells: (...a: Parameters<typeof m.paneCells>) => (R.pane++, m.paneCells(...a)), bandLight: (...a: Parameters<typeof m.bandLight>) => (R.light++, m.bandLight(...a)) };
});
vi.mock('@m/lib/ridge', async () => await import('../mobile/src/lib/ridge'));
// (cook r17: the send's first draw drawn ahead and split; Field.tsx imports it by the app's alias)
vi.mock('@m/lib/field-press', async () => await import('../mobile/src/lib/field-press'));
vi.mock('@m/lib/keyboard', () => ({
  keyboardLift: () => R.kb,
  onKeyboard: (fn: (l: number) => void) => (R.kbFns.add(fn), () => R.kbFns.delete(fn)),
  onEdges: () => () => {},
}));
/** The keyboard comes (`lift` px) or goes (0), as lib/keyboard.ts tells its listeners. */
const keyboard = (lift: number) => {
  R.kb = lift;
  for (const fn of R.kbFns) fn(lift);
};

const conn = vi.hoisted(() => ({ call: vi.fn(async () => ({})) }));
vi.mock('motion/react', () => ({ AnimatePresence: () => null, motion: new Proxy({}, { get: () => () => null }) }));
vi.mock('@m/lib/fit', () => ({ fit: (x: unknown) => x }));
vi.mock('@m/lib/back', () => ({ pushBack: () => () => {} }));
vi.mock('@m/lib/from-root', async () => await import('../mobile/src/lib/from-root'));
vi.mock('@m/lib/self-icon', async () => await import('../mobile/src/lib/self-icon'));
vi.mock('@m/lib/question-hop', () => ({ questionHop: () => ({ cancel: () => {}, pick: () => {} }) }));
vi.mock('@m/lib/conn', () => ({ conn }));
vi.mock('@m/lib/md', () => ({ diffRows: () => [], renderMarkdown: (t: string) => t }));
vi.mock('@m/lib/asks', async () => await import('../mobile/src/lib/asks'));
vi.mock('@m/lib/native', () => ({ haptic: () => {} }));
vi.mock('@m/lib/store', () => ({ sessionData: () => ({}), setState: () => {}, useStore: () => undefined }));
vi.mock('@m/lib/shown', () => ({ permissionShown: () => {} }));
vi.mock('@m/ui/AutoHeight', () => ({ AutoHeight: () => null }));
vi.mock('@m/ui/icons', () => ({ Icon: () => null, TOOL_ICON: {} }));
vi.mock('@m/ui/marks', () => ({ StatusMark: () => null }));
vi.mock('@m/ui/motion', () => ({ REVEAL: {}, SNAP: {} }));
vi.mock('@m/ui/Sheet', () => ({ Sheet: () => null }));

// ── a frame queue and a clock ──
let clock = 1000;
let nextId = 1;
const frames = new Map<number, (t: number) => void>();
vi.stubGlobal('performance', { now: () => clock });
vi.stubGlobal('requestAnimationFrame', (f: (t: number) => void) => (frames.set(nextId, f), nextId++));
vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
vi.stubGlobal('window', globalThis);
// (cook r17: Field.tsx warms the send's first draw ahead when the person types: it listens on the document)
vi.stubGlobal('document', { addEventListener: () => {}, removeEventListener: () => {} });
vi.stubGlobal('matchMedia', () => ({ matches: false }));
class NoObserver {
  constructor(_cb: () => void) {}
  observe() {}
  disconnect() {}
}
vi.stubGlobal('ResizeObserver', NoObserver);
vi.stubGlobal('MutationObserver', NoObserver);
vi.stubGlobal('Element', class {});
// a box's custom properties (Field reads a list's `--clear-foot`, changes.css)
vi.stubGlobal('getComputedStyle', (el: { clearFoot?: number }) => ({ getPropertyValue: (name: string) => (name === '--clear-foot' && el.clearFoot ? `${el.clearFoot}px` : '') }));

/** Runs the frames asked for, a vsync (16 ms) apart, until none is asked or `max` ran; how many ran. */
function drain(max = 400): number {
  let n = 0;
  while (frames.size && n < max) {
    clock += 16;
    const due = [...frames.values()];
    frames.clear();
    for (const f of due) f(clock);
    n++;
  }
  return n;
}

/** A canvas 120 x 200 CSS px with a screen (its parent) that holds `kids` (selector to a box). */
function fakeCanvas(kids: Record<string, { top: number; bottom: number; scrolls?: boolean; rows?: number[]; clearFoot?: number }> = {}) {
  const ctx = { createImageData: vi.fn((w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h })), putImageData: vi.fn() };
  let w = 0;
  let sized = 0;
  const parent = {
    querySelector: (sel: string) => {
      const k = kids[sel];
      if (!k) return null;
      return {
        getBoundingClientRect: () => ({ top: k.top, bottom: k.bottom, left: 0, right: 120, width: 120, height: k.bottom - k.top }),
        scrollHeight: k.scrolls ? 9999 : k.bottom - k.top,
        clientHeight: k.bottom - k.top,
        children: (k.rows ?? []).map((b) => ({ getBoundingClientRect: () => ({ bottom: b }) })),
        clearFoot: k.clearFoot,
      };
    },
    addEventListener() {},
    removeEventListener() {},
    hasAttribute: () => false,
  };
  const canvas = {
    getContext: () => ctx,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 120, height: 200, right: 120, bottom: 200 }),
    parentElement: parent,
    get width() {
      return w;
    },
    set width(v: number) {
      w = v;
      sized++;
    },
    height: 0,
  };
  return { canvas, ctx, sized: () => sized };
}

// (by a path in a variable, as the other phone tests: the root type check does not follow the phone's own aliases)
const FIELD = '../mobile/src/ui/Field';
const PROMPTS = '../mobile/src/screens/Prompts';
type Props = Record<string, unknown>;
const { Field, Haze } = (await import(/* @vite-ignore */ FIELD)) as { Field: (p: Props) => unknown; Haze: (p: Props) => unknown };
const { QuestionBody } = (await import(/* @vite-ignore */ PROMPTS)) as { QuestionBody: (p: Props) => unknown };

/** One component instance: render(props) calls it with these hooks, puts the canvas in its first ref, runs the effects. */
function mount<P>(C: (p: P) => unknown, canvas?: unknown) {
  const hooks: Hook[] = [];
  return (p: P) => {
    R.hooks = hooks;
    R.slot = 0;
    const el = C(p);
    if (canvas && !hooks[0].current) hooks[0].current = canvas;
    const q = R.queue.splice(0);
    for (const f of q) f();
    return el;
  };
}

afterEach(() => {
  frames.clear();
  R.saver = false;
  R.kb = 0;
  R.kbFns.clear();
});

const BAND = { rise: 41, haze: true };

describe('#1 the haze lift never keeps a frame loop alive', () => {
  const base = { palette: 'mint' as const, amount: 0.82, focusX: 0.5, spread: 0.8, under: '.composer', band: BAND, glow: 0.9, steady: 0.5 };

  it('covered while a turn starts: no frame after the one that hears it (it looped on every vsync before)', () => {
    const { canvas } = fakeCanvas();
    const render = mount(Field, canvas);
    render({ ...base, lift: false, hidden: false });
    drain();
    render({ ...base, lift: true, hidden: true });
    expect(drain()).toBeLessThanOrEqual(1);
    expect(frames.size).toBe(0);
    // and when it ends while covered, the same
    render({ ...base, lift: false, hidden: true });
    expect(drain()).toBeLessThanOrEqual(1);
    expect(frames.size).toBe(0);
  });

  it('on screen: it eases for about 700 ms and then asks for no frame', () => {
    const { canvas } = fakeCanvas();
    const render = mount(Field, canvas);
    render({ ...base, lift: false });
    drain();
    render({ ...base, lift: true });
    const n = drain();
    expect(n).toBeGreaterThan(30);
    expect(n).toBeLessThan(60);
    expect(frames.size).toBe(0);
    render({ ...base, lift: false });
    expect(drain()).toBeLessThan(60);
    expect(frames.size).toBe(0);
  });

  it('under the battery saver the lift is simply there: no ease', () => {
    const { canvas } = fakeCanvas();
    const render = mount(Field, canvas);
    render({ ...base, lift: false });
    drain();
    R.saver = true;
    render({ ...base, lift: true });
    // (cook r14: a frame asked for sooner than FIELD_FRAME_MS after the last draw waits one more; still no ease)
    expect(drain()).toBeLessThanOrEqual(2);
  });

  it('the Haze: ends when covered and when the rise is there, and keeps its canvas and image through the ease (#5)', () => {
    const { canvas, ctx, sized } = fakeCanvas();
    const render = mount(Haze, canvas);
    render({ palette: 'mint', lift: false });
    drain();
    expect(sized()).toBe(1);
    expect(ctx.createImageData).toHaveBeenCalledTimes(1);
    render({ palette: 'mint', lift: true });
    const n = drain();
    expect(n).toBeGreaterThan(30);
    expect(n).toBeLessThan(60);
    expect(frames.size).toBe(0);
    // one bitmap and one image for the whole ease; each frame puts only the haze's own rows
    expect(sized()).toBe(1);
    expect(ctx.createImageData).toHaveBeenCalledTimes(1);
    const puts = ctx.putImageData.mock.calls.slice(1);
    expect(puts.length).toBeGreaterThan(20);
    for (const c of puts) expect(c.length).toBe(7);
    // covered as the turn ends: one frame hears it, none after
    render({ palette: 'mint', lift: false, hidden: true });
    expect(drain()).toBeLessThanOrEqual(1);
    expect(frames.size).toBe(0);
    // shown again under the battery saver: the haze is where it goes at once
    R.saver = true;
    render({ palette: 'mint', lift: false });
    expect(drain()).toBeLessThanOrEqual(1);
  });

  it('the Haze rises and settles back to the same picture (the rows it left are cleared)', () => {
    const { canvas, ctx } = fakeCanvas();
    const render = mount(Haze, canvas);
    render({ palette: 'mint', lift: false });
    drain();
    const img = ctx.createImageData.mock.results[0].value as { data: Uint8ClampedArray };
    const rest = img.data.slice();
    render({ palette: 'mint', lift: true });
    drain();
    expect(img.data.some((v, i) => v !== rest[i])).toBe(true);
    render({ palette: 'mint', lift: false });
    drain();
    expect(img.data.every((v, i) => v === rest[i])).toBe(true);
  });
});

describe('#3 a foot under a list on the ink lights no cell above its rows', () => {
  const foot = { palette: 'mint' as const, amount: 0.8, focusX: 0.5, spread: 0.9, band: { rise: 0, ink: false }, steady: 0.72, glow: 0.8 };
  /** The rows (canvas rows of 2 px) in which some cell is lit at full alpha in the palette's own colours (tint has alpha < 255). */
  const litRowsOf = (ctx: ReturnType<typeof fakeCanvas>['ctx']) => {
    const img = ctx.createImageData.mock.results[0].value as { data: Uint8ClampedArray; width: number; height: number };
    const rows = new Set<number>();
    for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) if (img.data[(y * img.width + x) * 4 + 3] === 255) rows.add(y);
    return { rows: [...rows].sort((a, b) => a - b), img };
  };

  it('with no list, cells light in the foot', () => {
    const { canvas, ctx } = fakeCanvas();
    mount(Field, canvas)(foot);
    drain();
    expect(litRowsOf(ctx).rows.length).toBeGreaterThan(0);
  });

  it('a list that ends 100 px down: no cell above it and its gap; the tint is still there over its rows', () => {
    const { canvas, ctx } = fakeCanvas({ '.changes-scroll': { top: 0, bottom: 200, rows: [60, 100] } });
    mount(Field, canvas)({ ...foot, clear: '.changes-scroll' });
    drain();
    const { rows, img } = litRowsOf(ctx);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0] * 2).toBeGreaterThanOrEqual(100 + 12);
    // tint (a partial cover) stands under the rows (80 to 100 px), where no cell is
    let tint = 0;
    for (let y = 40; y < 50; y++) for (let x = 0; x < img.width; x++) if (img.data[(y * img.width + x) * 4 + 3] > 0) tint++;
    expect(tint).toBeGreaterThan(0);
  });

  it('a list that scrolls to the screen\'s edge (a diff): its rows can stand anywhere, so no cell at all', () => {
    const { canvas, ctx } = fakeCanvas({ '.diff-scroll': { top: 0, bottom: 200, scrolls: true } });
    mount(Field, canvas)({ ...foot, clear: '.diff-scroll' });
    drain();
    expect(litRowsOf(ctx).rows).toEqual([]);
  });

  it("a list that scrolls under an ink fade of its own (the diff's foot): cells only inside that fade, under its gap", () => {
    const { canvas, ctx } = fakeCanvas({ '.diff-scroll': { top: 0, bottom: 200, scrolls: true, clearFoot: 60 } });
    mount(Field, canvas)({ ...foot, clear: '.diff-scroll' });
    drain();
    const { rows } = litRowsOf(ctx);
    expect(rows.length).toBeGreaterThan(0);
    // canvas rows are 2 px: the first lit cell stands at or under the fade's top (140) and its gap (12)
    expect(rows[0] * 2).toBeGreaterThanOrEqual(200 - 60 + 12);
  });
});

describe('#13 the Field\'s own drawing: no cell over the words above the prompt bar, a beat included', () => {
  it('draws cells only from the bar\'s top edge down, at rest and through a send beat', async () => {
    const { canvas, ctx } = fakeCanvas();
    const host = canvas.parentElement as unknown as { querySelector: (s: string) => unknown };
    const bar = { offsetTop: 120, offsetLeft: 10, offsetWidth: 100, offsetParent: host };
    host.querySelector = (sel: string) => (sel === '.composer' ? bar : null);
    const render = mount(Field, canvas);
    render({ palette: 'mint', amount: 0.82, focusX: 0.5, spread: 0.8, under: '.composer', band: BAND, glow: 0.9, steady: 0.5 });
    drain();
    const img = ctx.createImageData.mock.results[0].value as { data: Uint8ClampedArray; width: number; height: number };
    // the bar's top edge is 120 px down: row 60 of 2 px cells. A cell is one of the palette's three steps exactly
    // (the band's ink is opaque too, but a dark mix of the page's ink and the tint)
    const MINT = [[11, 100, 68], [69, 220, 152], [228, 255, 236]];
    const isCell = (i: number) => img.data[i * 4 + 3] === 255 && MINT.some((c) => c[0] === img.data[i * 4] && c[1] === img.data[i * 4 + 1] && c[2] === img.data[i * 4 + 2]);
    const cellAbove = () => {
      for (let y = 0; y < 60; y++) for (let x = 0; x < img.width; x++) if (isCell(y * img.width + x)) return y;
      return -1;
    };
    // (cook r16: under the bar, all of it within the foot's ramp here, a cell is dimmed toward the foot, `footGain`: never
    // under 0.55 of its colour, where the ground's tint is half of the deepest step at the most, green 54: an opaque
    // pixel greener than 56 is a cell)
    let below = 0;
    for (let y = 60; y < img.height; y++) for (let x = 0; x < img.width; x++) if (isCell(y * img.width + x) || (img.data[(y * img.width + x) * 4 + 3] === 255 && img.data[(y * img.width + x) * 4 + 1] > 56)) below++;
    expect(cellAbove()).toBe(-1);
    expect(below).toBeGreaterThan(0);
    const { fieldBeat } = (await import(/* @vite-ignore */ FIELD)) as { fieldBeat: (k: string, at?: { x: number; y: number }) => void };
    fieldBeat('send', { x: 60, y: 180 });
    let ran = 0;
    for (; ran < 120 && frames.size; ran++) {
      clock += 16;
      const due = [...frames.values()];
      frames.clear();
      for (const f of due) f(clock);
      expect(cellAbove()).toBe(-1);
    }
    expect(ran).toBeGreaterThan(20);
    expect(frames.size).toBe(0);
  });
});

describe('#2 a question\'s head acts do what their words say', () => {
  type El = { type: unknown; props: { className?: string; children?: unknown; onClick?: () => unknown } };
  const find = (node: unknown, cls: string): El | null => {
    if (!node || typeof node !== 'object') return null;
    if (Array.isArray(node)) {
      for (const n of node) {
        const f = find(n, cls);
        if (f) return f;
      }
      return null;
    }
    const el = node as El;
    if (el.type === 'button' && cls.split(' ').every((c) => (el.props?.className ?? '').split(' ').includes(c))) return el;
    return find(el.props?.children, cls);
  };
  const words = (el: El) => [el.props.children].flat(3).filter((c) => typeof c === 'string').join('').trim();
  const req = { id: 'q1', sessionId: 's', questions: [{ question: 'Which logger?', header: 'Logger', multiSelect: false, options: [{ label: 'pino' }, { label: 'winston' }] }] };

  it('in the chat\'s sheet: Later calls onLater and sends nothing; Skip answers with none', async () => {
    const onLater = vi.fn();
    conn.call.mockClear();
    const tree = mount(QuestionBody)({ sid: 's', req: req as never, onLater });
    const later = find(tree, 'q-later')!;
    const skip = find(tree, 'q-skip')!;
    expect(words(later)).toBe('Later');
    expect(words(skip)).toBe('Skip');
    later.props.onClick!();
    expect(onLater).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    expect(conn.call).not.toHaveBeenCalled();
    skip.props.onClick!();
    await Promise.resolve();
    expect(conn.call).toHaveBeenCalledWith('question.respond', { sessionId: 's', requestId: 'q1', answers: null });
    expect(onLater).toHaveBeenCalledTimes(1);
  });

  it('in the deck: only Later, and it puts the card aside', async () => {
    const onLater = vi.fn();
    conn.call.mockClear();
    const tree = mount(QuestionBody)({ sid: 's', req: req as never, onLater, deck: true });
    expect(find(tree, 'q-skip')).toBeNull();
    find(tree, 'q-later')!.props.onClick!();
    await Promise.resolve();
    expect(onLater).toHaveBeenCalledTimes(1);
    expect(conn.call).not.toHaveBeenCalled();
  });
});

describe("review r07 #6: a question only the desktop can answer is still dismissed from the chat's sheet", () => {
  type El = { type: unknown; props: { className?: string; children?: unknown; onClick?: () => unknown } };
  const find = (node: unknown, cls: string): El | null => {
    if (!node || typeof node !== 'object') return null;
    if (Array.isArray(node)) {
      for (const n of node) {
        const f = find(n, cls);
        if (f) return f;
      }
      return null;
    }
    const el = node as El;
    if (cls.split(' ').every((c) => (el.props?.className ?? '').split(' ').includes(c))) return el;
    return find(el.props?.children, cls);
  };
  const req = { id: 'q2', sessionId: 's', incomplete: true, questions: [{ id: 'a', question: 'Which logger?', header: 'Logger', multiSelect: false, options: [{ id: 'o1', label: 'pino' }] }] };

  it('says so, and Skip answers it with none; the deck has no Skip', async () => {
    conn.call.mockClear();
    const tree = mount(QuestionBody)({ sid: 's', req: req as never, onLater: vi.fn() });
    expect(find(tree, 'ask-desk q-desk')).not.toBeNull();
    const skip = find(tree, 'q-skip')!;
    expect(skip).not.toBeNull();
    skip.props.onClick!();
    await Promise.resolve();
    expect(conn.call).toHaveBeenCalledWith('question.respond', { sessionId: 's', requestId: 'q2', answers: null });
    expect(find(mount(QuestionBody)({ sid: 's', req: req as never, onLater: vi.fn(), deck: true }), 'q-skip')).toBeNull();
  });
});

describe('review r07 #9: the keyboard reshapes only the pane share, and a covered field not until it shows', () => {
  const base = { palette: 'mint' as const, amount: 0.82, focusX: 0.5, spread: 0.8, under: '.composer', band: BAND, glow: 0.9, steady: 0.5 };
  const withBar = () => {
    const made = fakeCanvas();
    const host = made.canvas.parentElement as unknown as { querySelector: (s: string) => unknown };
    host.querySelector = (sel: string) => (sel === '.composer' ? { offsetTop: 120, offsetLeft: 10, offsetWidth: 100, offsetParent: host } : null);
    return made;
  };
  // the fake canvas is 120 x 200 CSS px: 60 x 100 cells of 2 px
  const CELLS = 60 * 100;

  it('on screen: one pass of the pane share per flip, no band light worked out again, and a frame drawn', () => {
    const { canvas } = withBar();
    const render = mount(Field, canvas);
    render({ ...base });
    drain();
    R.pane = 0;
    R.light = 0;
    keyboard(300);
    expect(R.pane).toBe(CELLS);
    expect(R.light).toBe(0);
    expect(frames.size).toBeGreaterThan(0);
    drain();
    // another height of the same keyboard is no flip
    R.pane = 0;
    keyboard(310);
    expect(R.pane).toBe(0);
    keyboard(0);
    expect(R.pane).toBe(CELLS);
    expect(R.light).toBe(0);
  });

  it('covered: nothing on the flips; the share is worked out once when it shows', () => {
    const { canvas } = withBar();
    const render = mount(Field, canvas);
    render({ ...base, hidden: true });
    drain();
    R.pane = 0;
    R.light = 0;
    keyboard(300);
    keyboard(0);
    keyboard(300);
    drain();
    expect(R.pane).toBe(0);
    expect(R.light).toBe(0);
    render({ ...base, hidden: false });
    drain();
    expect(R.pane).toBe(CELLS);
    expect(R.light).toBe(0);
  });
});

describe('#4 the held live line\'s ink is CSS on the line\'s own place (no observer, no frame late)', () => {
  const read = async (rel: string) => (await import('node:fs')).readFileSync(new URL(`../mobile/src/${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const rule = (css: string, sel: string) => {
    const at = css.indexOf(`\n${sel} {`);
    expect(at, sel).toBeGreaterThanOrEqual(0);
    return css.slice(at, css.indexOf('}', at));
  };
  it('the ink runs on a view timeline of the pin, whose inset is the sticky top, and the pin is out of the line', async () => {
    const css = await read('styles/chat.css');
    const ink = rule(css, '.work[data-live]::before');
    expect(ink).toContain('opacity: 0;');
    expect(ink).toContain('animation-timeline: --work-pin;');
    expect(ink).toContain('animation-range: exit 0% exit 100%;');
    const top = /top: (calc\([^;]+\));/.exec(rule(css, '.work[data-live]'))![1];
    const pin = rule(css, '.work-pin');
    expect(pin).toContain('position: absolute;');
    expect(pin).toContain('view-timeline: --work-pin block;');
    expect(pin).toContain(`view-timeline-inset: ${top} 0px;`);
    expect(rule(css, '.seg-work')).toContain('timeline-scope: --work-pin;');
    expect(css).not.toContain('[data-stuck]');
    const tl = await read('screens/Timeline.tsx');
    expect(tl).not.toContain('IntersectionObserver');
    expect(tl).not.toContain('data-stuck');
    // the pin is the line's sibling, never inside the sticky line
    expect(tl).toMatch(/<i className="work-pin" aria-hidden \/>\n\s*<div className="work" data-live/);
  });
});
