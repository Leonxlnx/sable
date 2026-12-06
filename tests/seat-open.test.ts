import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { SEAT_GAP, conversationOf, layoutY, seatCard, seatedShare, trayGlide } from '../src/features/prompts/seat';

/**
 * The seat of a waiting card (prompts/seat.ts), run against a stand-in of the stage: the review of desk
 * round 10 found it watched the first conversation in the page (the chat that leaves, when a card already
 * waits as its chat opens), read drawn boxes (zoomed under the interface size, and written back as a
 * translate, zoomed again) and let the queue tray's glide carry a seated card down and back.
 */

// ── a stand-in of the page: boxes with offsets (the layout, unzoomed) and drawn boxes (zoomed) ──
interface Fake {
  cls: string;
  view?: string;
  ahead?: boolean;
  offsetTop: number;
  offsetHeight: number;
  clientTop: number;
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
  offsetParent: Fake | null;
  parentElement: Fake | null;
  children: Fake[];
  connected: boolean;
  readonly isConnected: boolean;
  readonly lastElementChild: Fake | null;
  readonly previousElementSibling: Fake | null;
  style: { translate: string; props: Map<string, string>; setProperty(k: string, v: string): void; removeProperty(k: string): void };
  closest(sel: string): Fake | null;
  querySelector(sel: string): Fake | null;
  getBoundingClientRect(): { top: number; bottom: number; height: number };
}

let zoom = 1;

function box(cls: string, parent: Fake | null, top = 0, height = 0, more: Partial<Fake> = {}): Fake {
  const f: Fake = {
    cls,
    offsetTop: top,
    offsetHeight: height,
    clientTop: 0,
    scrollTop: 0,
    scrollHeight: height,
    clientHeight: height,
    offsetParent: parent,
    parentElement: parent,
    children: [],
    connected: true,
    get isConnected() {
      for (let n: Fake | null = this; n; n = n.parentElement) if (!n.connected) return false;
      return true;
    },
    get lastElementChild() {
      return this.children[this.children.length - 1] ?? null;
    },
    get previousElementSibling() {
      const sib = this.parentElement?.children ?? [];
      return sib[sib.indexOf(this) - 1] ?? null;
    },
    style: {
      translate: '',
      props: new Map(),
      setProperty(k, v) {
        this.props.set(k, v);
      },
      removeProperty(k) {
        this.props.delete(k);
      },
    },
    closest(sel) {
      for (let n: Fake | null = this; n; n = n.parentElement) if (n.cls === sel.slice(1)) return n;
      return null;
    },
    querySelector(sel) {
      // The two selectors the seat asks: a chat's own conversation, and a conversation's content.
      const m = /^\.stage-view\[data-view="([^"]+)"\]:not\(\[data-ahead\]\) \.tl-scroll$/.exec(sel);
      const all: Fake[] = [];
      const walk = (n: Fake) => n.children.forEach((c) => (all.push(c), walk(c)));
      walk(this);
      if (m) {
        const view = all.find((n) => n.cls === 'stage-view' && n.view === m[1] && !n.ahead);
        return view ? (all.find((n) => n.cls === 'tl-scroll' && n.closest('.stage-view') === view) ?? null) : null;
      }
      return all.find((n) => n.cls === sel.slice(1)) ?? null;
    },
    getBoundingClientRect() {
      // Drawn: under the root's zoom every box is zoomed (what the seat must never write back as a translate).
      let y = 0;
      for (let n: Fake | null = this; n; n = n.offsetParent) y += n.offsetTop;
      return { top: y * zoom, bottom: (y + this.offsetHeight) * zoom, height: this.offsetHeight * zoom };
    },
    ...more,
  };
  parent?.children.push(f);
  return f;
}

/** A chat's view: its scroller, its content and its last row ending at `end` (layout px from the stage's top). */
function view(host: Fake, id: string, end: number, ahead = false) {
  const v = box('stage-view', host, 0, 800, { view: id, ahead });
  const scroller = box('tl-scroll', v, 0, 800);
  const content = box('tl-content', scroller, 0, 800);
  content.offsetParent = scroller;
  box('tl-row', content, 28, end - 28 - 60).offsetParent = scroller;
  box('tl-row', content, end - 60, 60).offsetParent = scroller;
  return { v, scroller, content };
}

/** The stage: a dock whose card stands at `cardTop`. */
function stage(cardTop = 600) {
  const host = box('stage-body', null, 0, 800);
  const dock = box('dock', host, cardTop, 200);
  const inner = box('dock-inner', dock, 0, 200);
  inner.offsetParent = dock;
  const slot = box('pd-slot', inner, 0, 120);
  slot.offsetParent = dock;
  const seat = box('pd-seat', slot, 0, 120);
  seat.offsetParent = dock;
  return { host, dock, slot, seat };
}

// ── observers that run when the test says so ──
const observers: FakeRO[] = [];
const watchers: FakeMO[] = [];
class FakeRO {
  seen = new Set<unknown>();
  constructor(public cb: () => void) {
    observers.push(this);
  }
  observe(el: unknown) {
    this.seen.add(el);
  }
  unobserve(el: unknown) {
    this.seen.delete(el);
  }
  disconnect() {
    this.seen.clear();
  }
  fire() {
    if (this.seen.size) this.cb();
  }
  /** As the browser does: only when an observed box's size changed since it was last reported (a new one reports once). */
  sizes = new Map<unknown, number>();
  fireChanged() {
    let changed = false;
    for (const el of this.seen) {
      const h = (el as Fake).offsetHeight;
      if (this.sizes.get(el) !== h) changed = true;
      this.sizes.set(el, h);
    }
    if (changed) this.cb();
  }
}
class FakeMO {
  on = false;
  constructor(public cb: () => void) {
    watchers.push(this);
  }
  observe() {
    this.on = true;
  }
  disconnect() {
    this.on = false;
  }
  fire() {
    if (this.on) this.cb();
  }
}

beforeEach(() => {
  observers.length = 0;
  watchers.length = 0;
  zoom = 1;
  vi.stubGlobal('ResizeObserver', FakeRO);
  vi.stubGlobal('MutationObserver', FakeMO);
  vi.stubGlobal('requestAnimationFrame', (f: () => void) => (f(), 1));
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
});
afterEach(() => vi.unstubAllGlobals());

const asEl = (f: Fake) => f as unknown as HTMLElement;
const settle = () => observers.forEach((o) => o.fire());

describe('the seat watches its own chat’s conversation', () => {
  it('a card already waiting when its chat opens stands under its own turn, not under the chat that leaves', () => {
    const { host, seat } = stage(600);
    // The chat that leaves is still in the page, ahead of the new one (the veil holds it).
    const a = view(host, 'A', 500);
    const b = view(host, 'B', 300);
    const stop = seatCard(asEl(seat), 'B');
    settle();
    expect(seat.style.translate).toBe(`0 ${-(600 - 300 - SEAT_GAP)}px`);
    const ro = observers[0];
    expect(ro.seen.has(b.scroller) && ro.seen.has(b.content)).toBe(true);
    expect(ro.seen.has(a.scroller) || ro.seen.has(a.content)).toBe(false);
    // The leaving view goes: nothing of it is held, the card does not move.
    a.v.connected = false;
    host.children.splice(host.children.indexOf(a.v), 1);
    settle();
    expect(seat.style.translate).toBe('0 -260px');
    stop();
    expect(seat.style.translate).toBe('');
  });

  it('a view built ahead of a click is never the one watched', () => {
    const { host, seat } = stage(600);
    view(host, 'B', 450, true);
    const b = view(host, 'B', 300);
    seatCard(asEl(seat), 'B');
    settle();
    expect(observers[0].seen.has(b.scroller)).toBe(true);
    expect(seat.style.translate).toBe('0 -260px');
  });

  it('a conversation not in the page yet is watched for, and seated once it comes', () => {
    const { host, seat } = stage(600);
    view(host, 'A', 500);
    seatCard(asEl(seat), 'B');
    settle();
    expect(seat.style.translate).toBe('');
    expect(watchers[0]?.on).toBe(true);
    const b = view(host, 'B', 300);
    watchers[0].fire();
    settle();
    expect(observers[0].seen.has(b.scroller)).toBe(true);
    expect(watchers[0].on).toBe(false);
    expect(seat.style.translate).toBe('0 -260px');
  });

  it('a conversation that leaves the page is looked up again, and the old one let go', () => {
    const { host, seat } = stage(600);
    const old = view(host, 'B', 300);
    seatCard(asEl(seat), 'B');
    settle();
    // The view is built anew (a cold open after the window let the chat go): the old one is out of the page.
    old.v.connected = false;
    host.children.splice(host.children.indexOf(old.v), 1);
    const now = view(host, 'B', 340);
    settle();
    const ro = observers[0];
    expect(ro.seen.has(old.scroller) || ro.seen.has(old.content)).toBe(false);
    expect(ro.seen.has(now.scroller) && ro.seen.has(now.content)).toBe(true);
    expect(seat.style.translate).toBe(`0 ${-(600 - 340 - SEAT_GAP)}px`);
  });

  it('looks a chat up by its own id', () => {
    const host = box('stage-body', null);
    view(host, 'A', 500);
    const b = view(host, 'B', 300);
    expect(conversationOf(asEl(host), 'B')).toBe(b.scroller as unknown as HTMLElement);
    expect(conversationOf(asEl(host), 'C')).toBeNull();
  });
});

describe('the seat reads the layout, in the page’s own px', () => {
  for (const z of [0.9, 1, 1.2]) {
    it(`at ${Math.round(z * 100)}% the card rises by the layout’s distance, never the drawn one`, () => {
      zoom = z;
      const { host, seat } = stage(600);
      view(host, 'B', 300);
      seatCard(asEl(seat), 'B');
      settle();
      // 260 layout px at every size: drawn boxes would give 312 at 120% and 234 at 90%.
      expect(seat.style.translate).toBe('0 -260px');
    });
  }

  it('offsets, the borders of their boxes and what a scroller between has scrolled', () => {
    const host = box('stage-body', null);
    const outer = box('outer', host, 100, 400, { clientTop: 1 });
    const scroller = box('scroller', outer, 20, 300, { scrollTop: 30 });
    scroller.offsetParent = outer;
    const row = box('row', scroller, 50, 20);
    row.offsetParent = outer;
    expect(layoutY(asEl(row), asEl(host))).toBe(100 + 1 + 50 - 30);
  });
});

describe('a seated card holds still while the queue tray changes', () => {
  it('the seat takes the tray’s move back while the card stays seated', () => {
    // A message queued (+64) or taken (-64) under a card seated 155 px above its layout place.
    expect(seatedShare(155, 64)).toBe(0);
    expect(seatedShare(155, -64)).toBe(0);
  });

  it('only what the composer’s stack pushes it by glides', () => {
    // Seated 30 px up, the stack comes up 64: the card is pushed 34 px, and that glides.
    expect(seatedShare(30, 64)).toBe(34);
    // Resting on the stack 20 px short of its seat, the stack goes down 64: it follows 20 px, then sits.
    expect(seatedShare(-20, -64)).toBe(-20);
    // Far short of its seat: it rests on the stack and goes with it.
    expect(seatedShare(-100, -64)).toBe(-64);
    expect(seatedShare(-100, 64)).toBe(64);
  });

  it('the tray asks the seat for the slot it holds, and moves everything else by the whole share', () => {
    const { host, slot, seat, dock } = stage(600);
    view(host, 'B', 300);
    const stop = seatCard(asEl(seat), 'B');
    settle();
    expect(trayGlide(slot as unknown as Element, 64)).toBe(0);
    expect(trayGlide(dock as unknown as Element, 64)).toBe(64);
    stop();
    expect(trayGlide(slot as unknown as Element, 64)).toBe(64);
  });

  it('the queue tray’s glides go through the seat', () => {
    const tray = readFileSync(resolve(__dirname, '..', 'src/features/composer/QueueTray.tsx'), 'utf8');
    expect(tray).toContain('glideY(el, trayGlide(el, share), t, { ms, ease, hold })');
    expect(tray).toContain('glideY(el, trayGlide(el, -share), t, { ms, ease: RISE, hold })');
    expect(tray).not.toMatch(/glideY\(el, -?share,/);
  });
});

describe('the seat follows the rows while a short conversation fits', () => {
  // The content stands at its min-height (the view's 800 px) while the rows inside it change: only the rows report.
  const changed = () => {
    for (let i = 0; i < 4; i++) {
      watchers.forEach((w) => w.fire());
      observers.forEach((o) => o.fireChanged());
    }
  };

  it('a fold opened above a seated card moves the card down with the last row', () => {
    const { host, seat } = stage(600);
    const b = view(host, 'B', 300);
    seatCard(asEl(seat), 'B');
    changed();
    expect(seat.style.translate).toBe('0 -260px');
    // A checkpoint above opens 120 px: the first row grows, the last moves down, the content keeps 800 px.
    const [first, last] = b.content.children;
    first.offsetHeight += 120;
    last.offsetTop += 120;
    changed();
    expect(seat.style.translate).toBe(`0 ${-(600 - 420 - SEAT_GAP)}px`);
    // And closes again.
    first.offsetHeight -= 120;
    last.offsetTop -= 120;
    changed();
    expect(seat.style.translate).toBe('0 -260px');
  });

  it('a row that comes is observed and seats the card under it; a row that goes is let go', () => {
    const { host, seat } = stage(600);
    const b = view(host, 'B', 300);
    seatCard(asEl(seat), 'B');
    changed();
    const row = box('tl-row', b.content, 300, 50);
    row.offsetParent = b.scroller;
    changed();
    expect(seat.style.translate).toBe(`0 ${-(600 - 350 - SEAT_GAP)}px`);
    expect(observers[0].seen.has(row)).toBe(true);
    // It goes: its box reports no size, the card sits under the row before it.
    b.content.children.splice(b.content.children.indexOf(row), 1);
    row.connected = false;
    row.offsetHeight = 0;
    changed();
    expect(seat.style.translate).toBe('0 -260px');
    expect(observers[0].seen.has(row)).toBe(false);
  });

  it('once the conversation scrolls, its rows are let go and the content alone is observed', () => {
    const { host, seat } = stage(600);
    const b = view(host, 'B', 300);
    const stop = seatCard(asEl(seat), 'B');
    changed();
    const ro = observers[0];
    expect(b.content.children.every((r) => ro.seen.has(r))).toBe(true);
    // A long answer: the content follows its rows past the view, which now scrolls.
    b.content.children[1].offsetHeight += 900;
    b.content.offsetHeight = 1700;
    b.scroller.scrollHeight = 1700;
    changed();
    expect(seat.style.translate).toBe('');
    expect(b.content.children.some((r) => ro.seen.has(r))).toBe(false);
    expect(ro.seen.has(b.content)).toBe(true);
    stop();
    expect(watchers.every((w) => !w.on)).toBe(true);
  });
});
