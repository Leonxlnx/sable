import { play, reducedMotion } from '@/lib/motion';
import { glideLeft, RISE, RISE_MIN_MS, RISE_SPEED } from '@/features/composer/stack-glide';

/**
 * A turn's end while the view keeps its end: its pieces gather into one line (TurnView). Laid out
 * frame by frame (each piece closing its height over 300 ms), the conversation above came down 52 to
 * 68 px between two presented frames: the page is busy at a turn's end (the turn settles, the acts
 * row, the field's beat), and a height that moves on the main thread steps whenever a frame comes
 * late (r05m, M07). Now, as the queue tray does it: the pieces' words go first, by opacity alone
 * (`GATHER_OUT_MS`, timeline.css `.tg[data-gather]`), then the layout takes its final shape in one
 * frame (`data-gathered`) and what came down is drawn where it stood and comes down by translate on
 * the rise's curve, on the compositor; the answer and what follows it keep their place on screen.
 *
 * The conversation's part is a `transform` of its own (`gatherDrawn`), apart from the follow's
 * `translate` (stack-glide.ts): the two add up. As one run, the follow that took over when the acts
 * row came under the answer carried the gather's whole way at its stiffest and was home in a tenth of
 * a second, while the answer's hold still ran the rise's clock: the answer sank behind the composer
 * for three frames and rose again.
 */

/** How long the words of the pieces that gather take to go, before the layout closes (ms). */
export const GATHER_OUT_MS = 110;
/** The longest the conversation takes to come down after a gather (ms). */
export const GATHER_MAX_MS = 900;
/** `RISE`'s steepest slope, times its mean speed (stack-glide.ts). */
const RISE_PEAK = 1.82;

/** The clock of a gather that brings the conversation down `travel` px (ms): its fastest frame at `RISE_SPEED`, within bounds. */
export function gatherMs(travel: number): number {
  return Math.round(Math.min(GATHER_MAX_MS, Math.max(RISE_MIN_MS, (Math.abs(travel) * RISE_PEAK) / RISE_SPEED)));
}

/** What the gather's layout change did, read from the layout (never from a drawn box). */
export interface GatherRead {
  /** The scroller's position before and after the change. */
  scroll0: number;
  scroll1: number;
  /** Where the words that stay (the answer) stood in the conversation's layout before and after. */
  at0: number;
  at1: number;
  /** How far below the view's top the words that stay are drawn (px): only that much of the way can be seen. */
  inView: number;
}

/**
 * The glide for a gather (pure): the conversation is drawn `glide` px lower than its place (negative:
 * higher) and comes home, and the words that stay are held by `hold` on the same clock. In a view
 * that kept its end, everything above the pieces came down by what they gave up (`down`, the scroll's
 * change) and the answer stayed: the conversation is drawn that much higher and the answer is held
 * by the same, so it stands still while what is above comes down to it. Only the part that can be seen
 * travels (`inView`): what stood above the view's top was not on screen.
 */
export function gatherPlan(r: GatherRead): { glide: number; hold: number } {
  // Negative when the turn's line is taller than what folded (it went up): the same, the other way.
  const down = r.scroll0 - r.scroll1;
  const way = Math.sign(down) * Math.min(Math.abs(down), Math.max(0, r.inView));
  if (!(Math.abs(way) > 0.5)) return { glide: 0, hold: 0 };
  // What the answer itself moved on screen (0 where the end was kept).
  const moved = down - (r.at0 - r.at1);
  return { glide: -way, hold: way - moved };
}

/** The gather under way on a conversation: its own animation, from where and on which clock. */
const gathers = new WeakMap<Element, { anim: Animation; from: number; ms: number; t0: number }>();

/**
 * How far a gather under way draws the conversation from its place right now (px; 0: none), worked out
 * from its own start (never read from a computed style). Timeline.tsx takes it off with the follow's
 * own (`followRoom`), where it reads the conversation's box.
 */
export function gatherDrawn(inner: Element | null | undefined, now = performance.now()): number {
  const g = inner ? gathers.get(inner) : undefined;
  if (!g || g.anim.playState !== 'running') return 0;
  const start = g.anim.startTime;
  if (start === null) return g.from;
  return glideLeft(g.from, now - (typeof start === 'number' ? start : g.t0), g.ms, RISE.at);
}

/** Where `el` stands in the layout of `inner` (offsets, so no glide on the way counts). */
function layoutTop(el: HTMLElement, inner: HTMLElement): number {
  let y = 0;
  for (let n: HTMLElement | null = el; n; n = n.offsetParent as HTMLElement | null) y += n.offsetTop;
  for (let n: HTMLElement | null = inner; n; n = n.offsetParent as HTMLElement | null) y -= n.offsetTop;
  return y;
}

/** The pieces of the turn from the answer on, and what follows the turn in the conversation: what keeps its place. */
function staying(tg: HTMLElement, inner: HTMLElement): { words: HTMLElement; rows: HTMLElement[] } | null {
  const answers = tg.querySelectorAll<HTMLElement>(':scope .tl-item[data-answer]');
  const words = answers[answers.length - 1];
  if (!words) return null;
  let piece: HTMLElement | null = words;
  while (piece && piece.parentElement !== tg) piece = piece.parentElement;
  if (!piece) return null;
  const rows: HTMLElement[] = [];
  for (let n: Element | null = piece; n; n = n.nextElementSibling) if (n instanceof HTMLElement) rows.push(n);
  for (let n = tg.nextElementSibling; n && n.parentElement === inner; n = n.nextElementSibling) if (n instanceof HTMLElement) rows.push(n);
  return { words, rows };
}

/**
 * Begins a turn's gather (TurnView, in the commit that settles the turn, only while the view keeps its
 * end and is live): the pieces' words go, then `close`. Returns what undoes it (a turn that runs again,
 * the view going).
 */
export function startGather(tg: HTMLElement): () => void {
  if (reducedMotion()) return () => {};
  tg.setAttribute('data-gather', '');
  let done = false;
  const t = window.setTimeout(() => close(tg), GATHER_OUT_MS);
  const clear = window.setTimeout(end, GATHER_OUT_MS + GATHER_MAX_MS + 200);
  function end() {
    if (done) return;
    done = true;
    window.clearTimeout(t);
    window.clearTimeout(clear);
    tg.removeAttribute('data-gather');
    tg.removeAttribute('data-gathered');
  }
  return end;
}

/**
 * The layout takes its final shape (`data-gathered`): the pieces close at once and the turn's line
 * opens at once. Read after the conversation kept its end (an observer made here runs after the
 * timeline's own, after layout and before paint, as `openSlot` in TurnView): the scroll's change is
 * what came down, and the conversation glides it on the compositor while the answer is held.
 */
function close(tg: HTMLElement) {
  const inner = tg.closest<HTMLElement>('.tl-content');
  const scroller = inner?.parentElement;
  const stay = inner ? staying(tg, inner) : null;
  if (!inner || !scroller || !tg.isConnected) {
    tg.setAttribute('data-gathered', '');
    return;
  }
  const scroll0 = scroller.scrollTop;
  const at0 = stay ? layoutTop(stay.words, inner) : 0;
  tg.setAttribute('data-gathered', '');
  const ro = new ResizeObserver(() => {
    ro.disconnect();
    if (!stay || !stay.words.isConnected) return;
    const view = scroller.getBoundingClientRect().top;
    const plan = gatherPlan({ scroll0, scroll1: scroller.scrollTop, at0, at1: layoutTop(stay.words, inner), inView: stay.words.getBoundingClientRect().top - view });
    if (!plan.glide) return;
    glideGather(inner, stay.rows, plan.glide, plan.hold);
  });
  ro.observe(inner);
}

/**
 * Draws the conversation `glide` px from its place (a `transform` of its own) and each of `rows` held
 * `hold` px the other way, and lets both go home on the rise's curve on one clock (made in the same
 * frame, pending together). A gather still under way on the conversation (two turns ending close
 * together) carries on from where it stands. Returns the conversation's animation.
 */
export function glideGather(inner: Element, rows: Element[], glide: number, hold: number, now = performance.now()): Animation | null {
  const from = glide + gatherDrawn(inner, now);
  gathers.get(inner)?.anim.cancel();
  gathers.delete(inner);
  if (Math.abs(from) < 0.5) return null;
  const ms = gatherMs(from);
  const anim = play(inner, [{ transform: `translateY(${from.toFixed(2)}px)` }, { transform: 'none' }], { duration: ms, easing: RISE.css });
  if (!anim) return null;
  gathers.set(inner, { anim, from, ms, t0: now });
  const done = () => {
    if (gathers.get(inner)?.anim === anim) gathers.delete(inner);
  };
  anim.finished?.then(done, done);
  if (Math.abs(hold) >= 0.5) for (const row of rows) play(row, [{ translate: `0 ${hold.toFixed(2)}px` }, { translate: '0 0' }], { duration: ms, easing: RISE.css });
  return anim;
}
