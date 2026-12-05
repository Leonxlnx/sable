import { play, reducedMotion, uiZoom } from '@/lib/motion';
import { drawnY, glideLeft, RISE, RISE_MIN_MS, RISE_SPEED } from '@/features/composer/stack-glide';

/**
 * A turn's end while the view keeps its end: its pieces gather into one line (TurnView). Laid out
 * frame by frame (each piece closing its height over 300 ms), the conversation above came down 52 to
 * 68 px between two presented frames: the page is busy at a turn's end (the turn settles, the acts
 * row, the field's beat), and a height that moves on the main thread steps whenever a frame comes
 * late (r05m, M07). Now, as the queue tray does it: the pieces' words go first, by opacity alone
 * (`GATHER_OUT_MS`, timeline.css `.tg[data-gather]`), then the layout takes its final shape in one
 * frame (`data-gathered`) and what came down is drawn where it stood and comes down by translate on
 * the rise's curve, on the compositor; what stays (the anchor: the answer, the last words or the error
 * card, and everything after it) keeps its place on screen.
 *
 * The conversation's part is a `transform` of its own (`gatherDrawn`), apart from the follow's
 * `translate` (stack-glide.ts): the two add up. As one run, the follow that took over when the acts
 * row came under the answer carried the gather's whole way at its stiffest and was home in a tenth of
 * a second, while the answer's hold still ran the rise's clock: the answer sank behind the composer
 * for three frames and rose again. The transform is the gather's alone: a send's room-making lift
 * (composer/flight.ts `scrollAhead`) waits while a gather runs, and a turn does not gather while a send
 * is in the air to its conversation (`sendTo`).
 */

/** How long the words of the pieces that gather take to go, before the layout closes (ms). */
export const GATHER_OUT_MS = 110;
/** The longest the conversation takes to come down after a gather (ms). */
export const GATHER_MAX_MS = 900;
/** `RISE`'s steepest slope, times its mean speed (stack-glide.ts). */
const RISE_PEAK = 1.82;
/** A gather whose layout never closed (no observer answer: a hidden page) ends by itself this long after its start (ms). */
const CLOSE_SAFETY_MS = 1000;
/** Past its glide's own clock a gather ends by itself this much later, whatever its animation said (ms). */
const GLIDE_SAFETY_MS = 200;

/** The clock of a gather that brings the conversation down `travel` px (ms): its fastest frame at `RISE_SPEED`, within bounds. */
export function gatherMs(travel: number): number {
  return Math.round(Math.min(GATHER_MAX_MS, Math.max(RISE_MIN_MS, (Math.abs(travel) * RISE_PEAK) / RISE_SPEED)));
}

/**
 * Which of a turn's direct children stays where it is while the turn gathers (pure): the first one
 * after the last piece that closes (a `.tl-fold` that lost `data-open`), so the answer, the last
 * words before a failure, the error card or "Ended early", whatever the turn ended with. -1 when
 * nothing closes or nothing stands after the last piece that closes: no gather, the pieces close on
 * their own transitions. Anchored on the last `[data-answer]` instead, a failed turn (no answer: the
 * reply, above every fold, carries the mark) was drawn a fold's height too high and came back down,
 * error card and all, and a turn with no reply closed in one frame with nothing gliding.
 */
export function anchorAt(kids: readonly { fold: boolean; open: boolean }[]): number {
  const closing = (i: number) => kids[i].fold && !kids[i].open;
  let first = -1;
  let last = -1;
  for (let i = 0; i < kids.length; i++) {
    if (!closing(i)) continue;
    if (first < 0) first = i;
    last = i;
  }
  // A piece that never folds between two that close (a file card, a widget, a plan, output, a warning, a
  // steered message and its reply) moves up by the folds above it and down by those below: drawn with the
  // conversation it jumped up by the first and slid down. No gather then: the pieces close on their own transitions.
  for (let i = first + 1; i < last; i++) if (!closing(i)) return -1;
  return last >= 0 && last + 1 < kids.length ? last + 1 : -1;
}

/**
 * The glide for a gather (pure): the conversation is drawn `glide` px from its place and comes home,
 * and what stays is held by `hold` the other way on the same clock, so it stands still while what is
 * above comes down to it. `down` is what the turn's own pieces gave up above the anchor (its offset in
 * the turn before less after: negative where the turn's line is taller than what folded), never the
 * scroll's change, which also carries a dock or a row that changed in the same frame (Timeline.tsx
 * glides those). Only the part that can be seen travels (`inView`, how far below the view's top the
 * anchor is drawn): what stood above the view's top was not on screen.
 */
export function gatherPlan(r: { down: number; inView: number }): { glide: number; hold: number } {
  const way = Math.sign(r.down) * Math.min(Math.abs(r.down), Math.max(0, r.inView));
  if (!(Math.abs(way) > 0.5)) return { glide: 0, hold: 0 };
  return { glide: -way, hold: way };
}

/** A gather's glide under way on a conversation: its animation, from where and on which clock, and what it holds. */
interface Glide {
  anim: Animation;
  from: number;
  ms: number;
  t0: number;
  /** Each held row and the hold it started with (a hold keeps the conversation's proportion of its way). */
  rows: Map<Element, number>;
  holds: Animation[];
  /** Taken over by a second gather: how long that one's clock still holds its rows (ms). */
  handed?: number;
}
const gathers = new WeakMap<Element, Glide>();

/**
 * How far a gather under way draws the conversation from its place right now (px; 0: none), worked out
 * from its own start (never read from a computed style).
 */
export function gatherDrawn(inner: Element | null | undefined, now = performance.now()): number {
  const g = inner ? gathers.get(inner) : undefined;
  if (!g || g.anim.playState !== 'running') return 0;
  const start = g.anim.startTime;
  if (start === null) return g.from;
  return glideLeft(g.from, now - (typeof start === 'number' ? start : g.t0), g.ms, RISE.at);
}

/**
 * How far everything that moves the conversation as a whole draws it from its layout right now (px):
 * the dock's glide or the follow (`translate`) and a turn's gather (`transform`). One reading for
 * whoever turns a drawn box into a place in the layout (the end kept, a send's landing, the navigator,
 * the find bar).
 */
export function drawnOff(inner: Element | null | undefined, now = performance.now()): number {
  return drawnY(inner, now) + gatherDrawn(inner, now);
}

/** Where `el` stands in the layout of `inner` (offsets, so no glide on the way counts). */
function layoutTop(el: HTMLElement, inner: HTMLElement): number {
  let y = 0;
  for (let n: HTMLElement | null = el; n; n = n.offsetParent as HTMLElement | null) y += n.offsetTop;
  for (let n: HTMLElement | null = inner; n; n = n.offsetParent as HTMLElement | null) y -= n.offsetTop;
  return y;
}

/** The turn's anchor (`anchorAt`) and what keeps its place with it: the rest of the turn and what follows the turn. */
function staying(tg: HTMLElement, inner: HTMLElement): { words: HTMLElement; rows: HTMLElement[] } | null {
  const kids = Array.from(tg.children) as HTMLElement[];
  const at = anchorAt(kids.map((k) => ({ fold: k.classList.contains('tl-fold'), open: k.hasAttribute('data-open') })));
  if (at < 0) return null;
  const rows = kids.slice(at);
  for (let n = tg.nextElementSibling; n && n.parentElement === inner; n = n.nextElementSibling) rows.push(n as HTMLElement);
  return { words: kids[at], rows };
}

/** One gather of one turn, from its start to its end: everything it made is its own to undo. */
interface Gathering {
  done: boolean;
  timers: number[];
  ro: ResizeObserver | null;
  /** Rows that mount while it glides are held with the rest (`holdWithGather`). */
  mo: MutationObserver | null;
  inner: HTMLElement | null;
  glide: Glide | null;
}

/**
 * Begins a turn's gather (TurnView, in the commit that settles the turn, only while the view keeps its
 * end and is live): the pieces' words go, then `close`. Returns what undoes it (a turn that runs again,
 * the view going): its timers, its observer, its glide and holds, its marks.
 */
export function startGather(tg: HTMLElement, kept: { current: boolean } = { current: true }): () => void {
  if (reducedMotion()) return () => {};
  tg.setAttribute('data-gather', '');
  const g: Gathering = { done: false, timers: [], ro: null, mo: null, inner: null, glide: null };
  const end = () => {
    if (g.done) return;
    g.done = true;
    for (const t of g.timers) window.clearTimeout(t);
    g.ro?.disconnect();
    g.ro = null;
    if (g.glide) {
      g.glide.anim.cancel();
      for (const a of g.glide.holds) a.cancel();
      if (g.inner && gathers.get(g.inner) === g.glide) gathers.delete(g.inner);
    }
    g.mo?.disconnect();
    // What it held goes with it (the closure lives as long as the turn's view).
    g.glide = null;
    g.inner = null;
    g.mo = null;
    tg.removeAttribute('data-gather');
    tg.removeAttribute('data-gathered');
  };
  // Which pieces close is known once this commit's own render has closed them (Collapse drops
  // `data-open` in the synchronous render right after this layout effect, before the frame): a turn
  // with nothing to stand still on gathers not at all, before its first frame.
  queueMicrotask(() => {
    if (g.done) return;
    const inner = tg.closest<HTMLElement>('.tl-content');
    if (!inner || !staying(tg, inner)) end();
  });
  g.timers.push(window.setTimeout(() => close(tg, g, end, kept), GATHER_OUT_MS));
  g.timers.push(window.setTimeout(() => !g.glide && end(), GATHER_OUT_MS + CLOSE_SAFETY_MS));
  return end;
}

/**
 * The layout takes its final shape (`data-gathered`): the pieces close at once and the turn's line
 * opens at once. Read after the conversation kept its end (an observer made here runs after the
 * timeline's own, after layout and before paint, as `openSlot` in TurnView): what the turn's pieces
 * gave up above the anchor is what came down, and the conversation glides it on the compositor while
 * the anchor and what follows it are held.
 */
function close(tg: HTMLElement, g: Gathering, end: () => void, kept: { current: boolean }) {
  if (g.done) return;
  const inner = tg.closest<HTMLElement>('.tl-content');
  const scroller = inner?.parentElement;
  const stay = inner ? staying(tg, inner) : null;
  if (!inner || !scroller || !tg.isConnected || !stay) return end();
  g.inner = inner;
  // A send's lift already moves the conversation (a send in the first moments after the turn's end): the
  // property is the send's, and the pieces close on their own transitions. Given up after the layout had
  // closed, everything above the anchor dropped by the fold in one frame.
  if (liftedBySend(inner) || sending(inner)) return end();
  const at0 = layoutTop(stay.words, inner) - layoutTop(tg, inner);
  const pad0 = parseFloat(getComputedStyle(inner).paddingBottom) || 0;
  tg.setAttribute('data-gathered', '');
  const ro = new ResizeObserver(() => {
    ro.disconnect();
    g.ro = null;
    if (g.done) return;
    // Read again: rows the bridge added in this frame (a queued message's turn) are held with the rest.
    const now = staying(tg, inner);
    // A dock that changed in the same frame is the timeline's to glide (its own branches): the gather adds nothing to it.
    const pad1 = parseFloat(getComputedStyle(inner).paddingBottom) || 0;
    if (!now || !now.words.isConnected || !kept.current || Math.abs(pad1 - pad0) > 0.5 || liftedBySend(inner)) return end();
    const down = at0 - (layoutTop(now.words, inner) - layoutTop(tg, inner));
    const inView = (now.words.getBoundingClientRect().top - scroller.getBoundingClientRect().top) / uiZoom();
    const plan = gatherPlan({ down, inView });
    const glide = plan.glide ? glideGather(inner, now.rows, plan.glide, plan.hold) : null;
    if (!glide) return end();
    g.glide = gathers.get(inner) ?? null;
    // Rows that come while it glides (a queued message's turn, a notice, the last line) are held by what
    // it has left: drawn with the conversation they stood its remainder above their place, over the answer.
    if (typeof MutationObserver === 'function') {
      const mo = new MutationObserver((recs) => {
        // Only what comes after the anchor stands with it; a node above it (a turn built behind the spacer, a
        // piece of the turn mounted again) is drawn with the conversation like its neighbours.
        for (const r of recs) for (const n of r.addedNodes) if (n.nodeType === 1 && now.words.compareDocumentPosition(n) & 4) holdWithGather(inner, n as Element);
      });
      mo.observe(inner, { childList: true });
      mo.observe(tg, { childList: true });
      g.mo = mo;
    }
    // The marks go when the glide is home (the held rows stand below the turn's shrunken box until then).
    const off = () => {
      const mine = g.glide;
      if (!mine || mine.anim !== glide || g.done) return;
      // Taken over by a second gather: its rows are held on that one's clock, still painted past the turn's box.
      if (mine.handed) g.timers.push(window.setTimeout(end, mine.handed + GLIDE_SAFETY_MS));
      else end();
    };
    glide.finished?.then(off, off);
    g.timers.push(window.setTimeout(off, (g.glide?.ms ?? GATHER_MAX_MS) + GLIDE_SAFETY_MS));
  });
  g.ro = ro;
  ro.observe(inner);
}

/**
 * Whether a send's own lift moves the conversation right now (composer/flight.ts: a `transform` of the
 * conversation that is not a gather's): the property is the send's then, and the gather adds nothing.
 */
function liftedBySend(inner: Element): boolean {
  const own = gathers.get(inner)?.anim;
  return (inner.getAnimations?.() ?? []).some((a) => a !== own && a.playState === 'running' && ((a.effect as KeyframeEffect | null)?.getKeyframes?.() ?? []).some((k) => 'transform' in k));
}

/**
 * Draws the conversation `glide` px from its place (a `transform` of its own) and each of `rows` held
 * `hold` px the other way, and lets both go home on the rise's curve on one clock (made in the same
 * frame, pending together). A gather still under way on the conversation (two turns ending close
 * together) carries on from where it stands, and so do its holds: each is made again on the new clock
 * from what it had left, added to the new one where a row is held by both. Returns the conversation's
 * animation.
 */
export function glideGather(inner: Element, rows: Element[], glide: number, hold: number, now = performance.now()): Animation | null {
  const prev = gathers.get(inner);
  const left = gatherDrawn(inner, now);
  const held = new Map<Element, number>();
  if (prev) {
    // What the old holds have left, in the conversation's own proportion (they run on its clock).
    const share = Math.abs(prev.from) > 0.5 ? left / prev.from : 0;
    prev.anim.cancel();
    for (const a of prev.holds) a.cancel();
    for (const [row, h] of prev.rows) if (Math.abs(h * share) >= 0.5 && (row as { isConnected?: boolean }).isConnected !== false) held.set(row, h * share);
    gathers.delete(inner);
  }
  for (const row of rows) held.set(row, (held.get(row) ?? 0) + hold);
  const from = glide + left;
  if (Math.abs(from) < 0.5) return null;
  const ms = gatherMs(from);
  // The turn that gathered first keeps its marks (its rows still painted past its box) for this clock.
  if (prev) prev.handed = ms;
  const anim = play(inner, [{ transform: `translateY(${from.toFixed(2)}px)` }, { transform: 'none' }], { duration: ms, easing: RISE.css });
  if (!anim) return null;
  const holds: Animation[] = [];
  for (const [row, h] of held) {
    if (Math.abs(h) < 0.5) continue;
    const a = play(row, [{ translate: `0 ${h.toFixed(2)}px` }, { translate: '0 0' }], { duration: ms, easing: RISE.css });
    if (a) holds.push(a);
  }
  const g: Glide = { anim, from, ms, t0: now, rows: held, holds };
  gathers.set(inner, g);
  const done = () => {
    if (gathers.get(inner) === g) gathers.delete(inner);
  };
  anim.finished?.then(done, done);
  return anim;
}

/** Sends in the air to a conversation (composer/flight.ts, from the press to the landing). */
const sends = new WeakMap<Element, number>();

/**
 * A send's flight to the conversation `inner` begins (composer/flight.ts); returns its end. While one is
 * in the air a turn that ends does not gather (`close`): the card is aimed at its row from the
 * conversation's drawn place, and a row the gather holds does not carry the gather's part of it, so a
 * queued message the bridge sent at the turn's end landed below its row by what the gather still had to go.
 */
export function sendTo(inner: Element | null | undefined): () => void {
  if (!inner) return () => {};
  sends.set(inner, (sends.get(inner) ?? 0) + 1);
  let done = false;
  return () => {
    if (done) return;
    done = true;
    const n = (sends.get(inner) ?? 1) - 1;
    if (n > 0) sends.set(inner, n);
    else sends.delete(inner);
  };
}

/** Whether a send is in the air to the conversation, or its stand-in already stands in it. */
function sending(inner: Element): boolean {
  return (sends.get(inner) ?? 0) > 0 || !!inner.querySelector?.(':scope > [data-standin]');
}

/**
 * How far the gather's hold draws the row holding `el` from where the conversation draws it (px; 0: no
 * row of a gather under way holds it): what a reader adds to `drawnOff` for a held row (a send's card
 * landing on a row that mounted while the gather glides, composer/flight.ts `targetAt`).
 */
export function heldOff(el: Element | null | undefined, now = performance.now()): number {
  const inner = el?.closest?.('.tl-content');
  const g = inner ? gathers.get(inner) : undefined;
  if (!el || !g || g.anim.playState !== 'running' || Math.abs(g.from) < 0.5) return 0;
  const share = gatherDrawn(inner, now) / g.from;
  for (const [row, h] of g.rows) if (row === el || row.contains(el)) return h * share;
  return 0;
}

/**
 * Holds a row that mounted in the conversation while a gather glides (a queued message's turn draining at
 * the turn's end, a notice, the conversation's last line): the gather's whole hold on its own clock and
 * start, so the row stands at its place from its first frame, as the rows held when the glide began.
 */
export function holdWithGather(inner: Element, row: Element): Animation | null {
  const g = gathers.get(inner);
  if (!g || g.anim.playState !== 'running' || g.rows.has(row)) return null;
  const a = play(row, [{ translate: `0 ${(-g.from).toFixed(2)}px` }, { translate: '0 0' }], { duration: g.ms, easing: RISE.css });
  if (!a) return null;
  if (g.anim.startTime !== null) a.startTime = g.anim.startTime;
  g.holds.push(a);
  g.rows.set(row, -g.from);
  return a;
}

/** Whether a gather's glide is under way on the conversation. */
export function gathering(inner: Element | null | undefined): boolean {
  const g = inner ? gathers.get(inner) : undefined;
  return !!g && g.anim.playState === 'running';
}
