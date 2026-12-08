import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { followsByGlide, openHold, sizedAll } from '../src/features/timeline/follow';
import { frameContent, STEADY_MS, stillSizing } from '../src/features/genui/WidgetFrame';

// 6 Dec: a chat that ends on a widget this window had never drawn moved every line above the widget by 15 to 25 px
// after the first visible frame (the widget's frame drew it some hundreds of ms after the open, and the kept end
// moved everything above it). Nothing could know that height before: no window had drawn it. The open now keeps
// its text unseen until such a widget in view has its height (bounded), and shows it in its final place.
// The review of that fix (cook/compare/bugs-r01-review.md) found the hold releasing into a follow glide (1), a
// first draw let go on its bare page (4) and a wait that showed an empty column, a skeleton and a pop (5).

const box = (o: Partial<{ isConnected: boolean; sizing: boolean; anims: number }>) => ({
  isConnected: o.isConnected ?? true,
  hasAttribute: (n: string) => n === 'data-sizing' && !!o.sizing,
  getAnimations: () => Array.from({ length: o.anims ?? 0 }),
});

describe('an open waits for the widgets it draws for the first time (follow.ts sizedAll)', () => {
  it('waits while a box still sizes or its height is still on its way', () => {
    expect(sizedAll([box({ sizing: true })])).toBe(false);
    expect(sizedAll([box({ anims: 1 })])).toBe(false);
    expect(sizedAll([box({}), box({ sizing: true })])).toBe(false);
  });
  it('lets go once every box has its height, and never waits for a box that left the page', () => {
    expect(sizedAll([box({}), box({})])).toBe(true);
    expect(sizedAll([box({ isConnected: false, sizing: true })])).toBe(true);
    expect(sizedAll([])).toBe(true);
  });
});

describe('no follow glide while the open holds (follow.ts openHold, followsByGlide; finding 1)', () => {
  /** What the conversation's observer does with growth at the end of `d` px, in a live conversation. */
  const glides = (hold: ReturnType<typeof openHold>, d = 22) => followsByGlide({ d, live: true, opening: hold.quiet(), reduced: false });

  it('a widget that settles 700 ms after the open, long after the conversation is live: its height glides nothing', () => {
    const hold = openHold(2000);
    const w = { sizing: true };
    const boxes = [box({}), { ...box({}), hasAttribute: (n: string) => n === 'data-sizing' && w.sizing }];
    hold.begin(1000);
    // Frame after frame the open looks, before the frame's layout; the widget is not there yet.
    for (const t of [1016, 1300, 1600]) {
      expect(hold.due(boxes, t)).toBe(false);
      expect(glides(hold)).toBe(false);
    }
    // The widget's height is committed (a task); the next frame's look lets go and shows the text.
    w.sizing = false;
    expect(hold.due(boxes, 1716)).toBe(true);
    hold.end();
    // That same frame's observer answers the widget's 22 px: the end is kept, nothing glides (it used to draw
    // the conversation 22 px from its place and spring it home: the text's first frame was not its final place).
    expect(hold.held()).toBe(false);
    expect(glides(hold)).toBe(false);
    // From the next frame the conversation follows as ever.
    hold.after();
    expect(glides(hold)).toBe(true);
  });
  it('never holds longer than its bound, and a second look after the end changes nothing', () => {
    const hold = openHold(2000);
    hold.begin(1000);
    expect(hold.due([box({ sizing: true })], 2999)).toBe(false);
    expect(hold.due([box({ sizing: true })], 3001)).toBe(true);
    hold.end();
    expect(hold.due([box({ sizing: true })], 3100)).toBe(false);
    // Told "after" while it holds (a stale frame of an earlier open): still quiet.
    const again = openHold(2000);
    again.begin(0);
    again.after();
    expect(again.quiet()).toBe(true);
  });
  it('what the conversation follows otherwise is unchanged', () => {
    const idle = openHold(2000);
    expect(followsByGlide({ d: 22, live: true, opening: idle.quiet(), reduced: false })).toBe(true);
    expect(followsByGlide({ d: 0, live: true, opening: false, reduced: false })).toBe(false);
    expect(followsByGlide({ d: 22, live: false, opening: false, reduced: false })).toBe(false);
    expect(followsByGlide({ d: 22, live: true, opening: false, reduced: true })).toBe(false);
  });

  it('a chat that works is followed from its open, before the conversation is live (N1)', () => {
    // A line streamed between the reveal and the 400 ms after which a conversation is live stepped the text 23 to 33 px.
    expect(followsByGlide({ d: 23, live: false, working: true, opening: false, reduced: false })).toBe(true);
    // At rest, history being laid out is only kept, as before.
    expect(followsByGlide({ d: 23, live: false, working: false, opening: false, reduced: false })).toBe(false);
    // The open's hold for a widget's first height and reduced motion still win.
    expect(followsByGlide({ d: 23, live: false, working: true, opening: true, reduced: false })).toBe(false);
    expect(followsByGlide({ d: 23, live: false, working: true, opening: false, reduced: true })).toBe(false);
    expect(followsByGlide({ d: 0, live: false, working: true, opening: false, reduced: false })).toBe(false);
  });
});

describe('a first draw keeps the shrink hold and says it is sizing until its height is decided (WidgetFrame; finding 4)', () => {
  /** One render of the widget's box: what it holds and whether it still says it is sizing. */
  function render(s: { settled: boolean; h: number | null; floor: number; held: number | null }) {
    const sizing = frameContent({ off: false, settled: s.settled, h: s.h, floor: s.floor, reserve: 160, shrink: s.held !== null && s.held === s.h });
    const holding = s.settled && s.h !== null && sizing.floor > s.h;
    return { ...sizing, holding, unsized: stillSizing({ firstDraw: true, settled: s.settled, holding, off: false }) };
  }
  it('a widget its script draws late: the bare page’s height releases nothing, the drawn height does', () => {
    // Not measured yet: the 160 px stand-in.
    let r = render({ settled: false, h: null, floor: 0, held: null });
    expect(r).toMatchObject({ content: 160, unsized: true });
    // Rendered and measured: its bare page, 44 px. The box keeps its stand-in and still says it is sizing.
    r = render({ settled: true, h: 44, floor: r.floor, held: null });
    expect(r).toMatchObject({ content: 160, holding: true, unsized: true });
    // The script draws: 312 px. Its own height, decided.
    r = render({ settled: true, h: 312, floor: r.floor, held: null });
    expect(r).toMatchObject({ content: 312, holding: false, unsized: false });
  });
  it('a widget really smaller than the stand-in: sizing until the smaller height has stayed, then that height, unseen', () => {
    let r = render({ settled: true, h: 120, floor: 160, held: null });
    expect(r).toMatchObject({ content: 160, unsized: true });
    // It stayed (SHRINK_MS): the box takes it and the open lets go in the same render.
    r = render({ settled: true, h: 120, floor: r.floor, held: 120 });
    expect(r).toMatchObject({ content: 120, holding: false, unsized: false });
  });
  it('a first measure that is not the last (173, then 184 a moment later): sizing until the measure has stayed', () => {
    // What the frame component passes for `settled`: drawn and measured, and that measure has stayed (`steady === h`).
    const sizingAt = (h: number, steady: number | null) => stillSizing({ firstDraw: true, settled: steady === h, holding: false, off: false });
    expect(STEADY_MS).toBeGreaterThanOrEqual(150);
    // 173 px measured: not believed yet. 184 px arrives before it has stayed: still sizing. 184 stays: decided.
    expect(sizingAt(173, null)).toBe(true);
    expect(sizingAt(184, null)).toBe(true);
    expect(sizingAt(184, 173)).toBe(true);
    expect(sizingAt(184, 184)).toBe(false);
  });
  it('a widget taller than the stand-in takes its height at once; one that is not a first draw, stopped or empty never says it is sizing', () => {
    expect(render({ settled: true, h: 184, floor: 160, held: null })).toMatchObject({ content: 184, unsized: false });
    expect(stillSizing({ firstDraw: false, settled: false, holding: false, off: false })).toBe(false);
    expect(stillSizing({ firstDraw: true, settled: false, holding: false, off: true })).toBe(false);
  });
});

// ── the veil keeps its cover while the open waits (finding 5) ──

class FakeAnim {
  startTime: number | null = null;
  playState = 'running';
  id = '';
  finished = Promise.resolve();
  constructor(public frames: Keyframe[] = [], public opts: unknown = {}) {}
  cancel() {
    this.playState = 'idle';
  }
  play() {}
}
class FakeEl {
  children: FakeEl[] = [];
  parent: FakeEl | null = null;
  style: Record<string, string> = {};
  className = '';
  classList = { add: () => {} };
  anims: FakeAnim[] = [];
  constructor(public name = '') {}
  animate(frames: Keyframe[], opts: unknown) {
    const a = new FakeAnim(frames, opts);
    this.anims.push(a);
    return a;
  }
  getAnimations() {
    return this.anims.filter((a) => a.playState !== 'idle');
  }
  appendChild(c: FakeEl) {
    c.parent = this;
    this.children.push(c);
    return c;
  }
  remove() {
    if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this);
    this.parent = null;
  }
  get isConnected(): boolean {
    return this.name === 'host' || !!this.parent?.isConnected;
  }
  contains(o: FakeEl | null) {
    for (let n = o; n; n = n.parent) if (n === this) return true;
    return false;
  }
  setAttribute() {}
  querySelector() {
    return null;
  }
}
const el = (x: FakeEl) => x as unknown as HTMLElement;
/** The last keyframe of an element's newest animation: where it ends. */
const endsAt = (x: FakeEl) => (x.getAnimations().at(-1)?.frames.at(-1) as { opacity?: number } | undefined)?.opacity;

describe('the veil holds its cover while an open waits for a widget’s height (veil.ts veilHold; finding 5)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('document', { createElement: () => new FakeEl(), timeline: {}, documentElement: {} });
    vi.stubGlobal('getComputedStyle', () => ({ position: 'relative', opacity: '0', getPropertyValue: () => '' }));
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('window', { setTimeout: (f: () => void, ms: number) => setTimeout(f, ms), clearTimeout: (t: number) => clearTimeout(t) });
    vi.stubGlobal('Animation', FakeAnim);
    vi.stubGlobal('KeyframeEffect', class {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  /** A stage with the chat that goes, the chat that comes (its conversation inside) and a third. */
  async function stage() {
    vi.resetModules();
    const veil = await import('../src/art/veil');
    const host = new FakeEl('host');
    const [a, b, c] = ['a', 'b', 'c'].map((n) => host.appendChild(new FakeEl(n)));
    const scroller = b.appendChild(new FakeEl('scroller'));
    const cover = () => host.children.find((x) => x.className === 'veil')!;
    const solid = () => cover().children.slice(0, 4).every((layer) => endsAt(layer) === 1);
    /** Whether a promise has settled, a turn of the loop on. */
    const settled = async (p: Promise<unknown>) => {
      let done = false;
      void p.then(() => (done = true));
      await vi.advanceTimersByTimeAsync(0);
      return done;
    };
    return { veil, host, a, b, c, scroller, cover, solid, settled };
  }

  it('a quick change to a chat that waits for a widget goes on to solid and switches nothing until the widget has its height', async () => {
    const s = await stage();
    // The row's click: the quick cover, three quarters of the dither (the old chat shows through).
    s.veil.veilCover(el(s.host), { quick: true });
    expect(s.solid()).toBe(false);
    // The new chat is built under it; its conversation finds a widget it draws for the first time.
    const release = s.veil.veilHold(el(s.host), el(s.scroller));
    const waiting = new FakeEl('waiting');
    const run = s.veil.veilReveal(el(s.host), { hide: [el(s.a)], show: [el(s.b)], waiting: () => el(waiting) });
    // Solid now, with the waiting state on it for a long wait; neither chat was switched; the reveal is still to come.
    expect(s.solid()).toBe(true);
    expect(s.cover().children).toContain(waiting);
    // The chat that goes is untouched; the one that comes is unseen (by opacity alone) while it waits.
    expect(s.a.anims.length).toBe(0);
    expect(endsAt(s.b)).toBe(0);
    expect(await s.settled(run.solid)).toBe(false);
    // Asked for and waiting: no cover is "held" for a lift to open.
    expect(s.veil.veilHeld(el(s.host))).toBe(false);
    await vi.advanceTimersByTimeAsync(700);
    expect(s.solid()).toBe(true);
    expect(await s.settled(run.solid)).toBe(false);
    // The widget has its height: the views switch under the solid cover and the quarters go off. Once.
    release();
    expect(s.b.getAnimations().length).toBe(1);
    expect(endsAt(s.b)).toBe(1);
    expect(endsAt(s.a)).toBe(0);
    expect(s.cover().children.slice(0, 4).every((layer) => endsAt(layer) === 0)).toBe(true);
    expect(await s.settled(run.solid)).toBe(true);
    release();
    expect(s.b.getAnimations().length).toBe(1);
  });

  it('never waits for a hold in another view, nor without a hold', async () => {
    const s = await stage();
    s.veil.veilCover(el(s.host));
    s.veil.veilHold(el(s.host), el(s.scroller));
    // The reveal shows `c`: the conversation in `b` holds nothing of it.
    const run = s.veil.veilReveal(el(s.host), { hide: [el(s.a), el(s.b)], show: [el(s.c)] });
    expect(s.c.anims.length).toBe(1);
    expect(await s.settled(run.solid)).toBe(true);
  });

  it('a widget that never draws: the reveal goes by itself after its bound', async () => {
    const s = await stage();
    s.veil.veilCover(el(s.host));
    s.veil.veilHold(el(s.host), el(s.scroller));
    const run = s.veil.veilReveal(el(s.host), { hide: [el(s.a)], show: [el(s.b)] });
    await vi.advanceTimersByTimeAsync(s.veil.VEIL_HOLD_MAX - 10);
    expect(endsAt(s.b)).toBe(0);
    await vi.advanceTimersByTimeAsync(20);
    expect(endsAt(s.b)).toBe(1);
    expect(s.b.getAnimations().length).toBe(1);
    expect(await s.settled(run.solid)).toBe(true);
  });

  it('another chat asked for while one waits: its reveal takes the waiting switch along, and the earlier promise settles with it', async () => {
    const s = await stage();
    s.veil.veilCover(el(s.host));
    const release = s.veil.veilHold(el(s.host), el(s.scroller));
    const first = s.veil.veilReveal(el(s.host), { hide: [el(s.a)], show: [el(s.b)] });
    // The person goes on to `c` (its row's click takes the cover over, then its view is there).
    s.veil.veilCover(el(s.host));
    // The widget of `b` gets its height meanwhile: the cover is the newer change's, nothing opens for `b`.
    release();
    expect(endsAt(s.b)).toBe(0);
    expect(s.solid()).toBe(true);
    const second = s.veil.veilReveal(el(s.host), { hide: [el(s.b)], show: [el(s.c)] });
    // `a` and `b` are both hidden, `c` shows.
    expect(endsAt(s.a)).toBe(0);
    expect(endsAt(s.b)).toBe(0);
    expect(endsAt(s.c)).toBe(1);
    expect(await s.settled(first.solid)).toBe(true);
    expect(await s.settled(second.solid)).toBe(true);
  });

  it('merges a waiting switch with the next (mergeSwitch)', async () => {
    const { veil, a, b, c } = await stage();
    expect(veil.mergeSwitch({ hide: [el(a)], show: [el(b)], rise: 0 }, { hide: [el(b)], show: [el(c)], rise: 8 })).toMatchObject({ hide: [el(a), el(b)], show: [el(c)], rise: 8 });
    // A lift (nothing to switch) keeps what waited.
    expect(veil.mergeSwitch({ hide: [el(a)], show: [el(b)], rise: 0 }, {})).toMatchObject({ hide: [el(a)], show: [el(b)], rise: 0 });
  });
});

describe('the parts that hold it', () => {
  const css = readFileSync('src/features/timeline/timeline.css', 'utf8');
  it('hides the text by opacity alone (a hidden frame is throttled and would never measure)', () => {
    expect(css).toMatch(/\.tl\[data-sizing\] > \.tl-scroll > \.tl-content \{\s*opacity: 0;\s*\}/);
    expect(css).not.toMatch(/\.tl\[data-sizing\][^{]*\.tl-content[^{]*\{[^}]*(visibility|display)/);
  });
});
