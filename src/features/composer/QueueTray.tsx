import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { isRemote, may } from '@/lib/remote';
import { AnimatePresence, motion, Reorder, useDragControls, useReducedMotion } from 'motion/react';
import type { QueuedMessage } from '@shared/protocol';
import { Icon } from '@/icons';
import { Tip } from '@/ui';
import { dissolve, ghostOf } from '@/lib/dissolve';
import { play, reducedMotion } from '@/lib/motion';
import { PAUSED_WORDS, acknowledgedOrder, bindRow, keepByHandWord, keptByHand, keyOf, trayActs, withExpected, type ExpectedRow, type TrayAct } from './queue-rows';
import { landInTray, launchFromTray } from './flight';
import { RISE, aboveTray, clearFor, glideY, gliding, holdTogether, riseMs, rowMoves, trayShare } from './stack-glide';
import { cueCardLeft, cueTrayMoved } from '@/features/session/dock-glide';
import { trayGlide } from '@/features/prompts/seat';
import { removeQueued, reorderQueue, resumeQueue, sendQueuedNow } from '@/state/actions';
import { useStore } from '@/state/store';

const NONE: QueuedMessage[] = [];
const NOBODY: ReadonlySet<string> = new Set();
/** Rows the person removed or took back to edit: they leave without flying. */
const gone = new Set<string>();
export const NO_QUEUE = NONE;

const firstLine = (t: string) => t.split('\n').find((l) => l.trim())?.trim() ?? '';

// ── a row in place at the press ──
// A message queued from the composer has its row in the tray in the frame of the press, before
// the bridge has it: the dock takes its final layout at once and the words fly into a row that is
// there (they stood over the last row, or over nothing, for the bridge's round trip). When the
// bridge's row comes it takes the same element (keyed by submission); a refusal takes the row away again.

const expected = new Map<string, ExpectedRow[]>();
const expectWatch = new Set<() => void>();
const NO_EXPECT: ExpectedRow[] = [];
const deferredOrders = new Map<string, QueuedMessage[]>();

function commitOrder(sessionId: string, order: QueuedMessage[], queue: QueuedMessage[]) {
  const ids = acknowledgedOrder(order, queue);
  if (!ids) {
    deferredOrders.set(sessionId, order);
    return;
  }
  deferredOrders.delete(sessionId);
  if (ids.some((id, i) => id !== queue[i]?.id)) void reorderQueue(sessionId, ids);
}

const expectChanged = () => {
  for (const f of expectWatch) f();
};
const watchExpected = (f: () => void) => {
  expectWatch.add(f);
  return () => void expectWatch.delete(f);
};
const dropExpected = (sessionId: string, pid: string) => {
  const list = expected.get(sessionId);
  if (!list?.some((e) => e.pid === pid)) return;
  const next = list.filter((e) => e.pid !== pid);
  if (next.length) expected.set(sessionId, next);
  else expected.delete(sessionId);
  expectChanged();
};

/**
 * A message is being queued in `sessionId`: its row stands in the tray from now on. Call the
 * returned function with the bridge's answer: taken, the bridge's row takes this one's place (or,
 * not in the queue at all, it simply goes); refused, the row goes.
 */
export function expectQueued(sessionId: string, text: string, submitId: string): (ok: boolean) => void {
  const e: ExpectedRow = { pid: 'expect:' + submitId, text, submitId };
  expected.set(sessionId, [...(expected.get(sessionId) ?? NO_EXPECT), e]);
  expectChanged();
  const stop = useStore.subscribe((s, prev) => {
    const queue = s.data[sessionId]?.queue;
    if (!e.bound && queue && queue !== prev.data[sessionId]?.queue) e.bound = bindRow(e, queue);
  });
  return () => {
    stop();
    dropExpected(sessionId, e.pid);
    const order = deferredOrders.get(sessionId);
    if (!order) return;
    const queue = useStore.getState().data[sessionId]?.queue ?? NONE;
    // A refused or already delivered submission no longer participates in the reorder.
    const real = queue.find(q => q.submitId === submitId);
    commitOrder(sessionId, order.flatMap(q => q.id === e.pid ? real ?? [] : q), queue);
  };
}

// ── a row taken back to edit ──
// The row leaves in the frame of the click (its words go into the field on the same clock,
// Composer `editQueued`), before the bridge has given the message back: a row that waited for that
// round trip vanished and its words came into the field a frame later. A refusal brings it back.
const taking = new Map<string, ReadonlySet<string>>();

/** The row `id` of `sessionId` is being taken back into the field; the returned function lets it show again (if still queued). */
/** Edit (take back into the field): a paired browser takes back only words (its take refuses attachments, as the phone's). */
const mayTakeBack = (q: QueuedMessage) => may('takeBack') && !(isRemote() && q.attachments?.length);

export function takeBackRow(sessionId: string, id: string): () => void {
  gone.add(id);
  tookByHand();
  const next = new Set(taking.get(sessionId) ?? NOBODY);
  next.add(id);
  taking.set(sessionId, next);
  expectChanged();
  return () => {
    const now = taking.get(sessionId);
    if (!now?.has(id)) return;
    const rest = new Set(now);
    rest.delete(id);
    if (rest.size) taking.set(sessionId, rest);
    else taking.delete(sessionId);
    if (useStore.getState().data[sessionId]?.queue.some((q) => q.id === id)) gone.delete(id);
    expectChanged();
  };
}

const isProvisional = (id: string) => id.startsWith('expect:');

/**
 * When the person last took a row out by hand (removed it, took it back to edit): the change that
 * follows waits for the page before it glides (`glideTray`, `foldTray` with `hold`). Such a click is
 * followed by a long frame (40 to 100 ms: the click's commit, the dock's observers and a style pass
 * of the whole page), and a glide that set off into it lost its first, fastest frames there. Held,
 * everything that moves (the tray, its rows, its copy, the strips, the conversation's end) stands
 * where it stood until frames come on time again, then sets off together on the dock's clock.
 */
let byHand = 0;
const tookByHand = () => {
  byHand = performance.now();
};
/** Whether the change being laid out now follows a row taken out by hand (once per click, within 400 ms). */
const takeByHand = (now = performance.now()) => {
  const hit = byHand > 0 && now - byHand <= 400;
  byHand = 0;
  return hit;
};

/** Rows settling after a drag or a move by keys (motion's own layout slide). */
const ROW = { type: 'spring' as const, stiffness: 520, damping: 38 };
/** How long the words of a row that leaves with the tray take to go (ms). */
const WORDS_OUT = 140;
/**
 * How long a removed row's words take to go while the row above comes down into its place (ms):
 * gone before that row's words reach them (`clearFor`: a 28 px row, 13 px of ink at 13 px type,
 * about 43 ms). At 80 ms the two lines read over each other for two or three frames.
 */
const WORDS_GONE = Math.max(16, Math.round(clearFor(28, 13)));

/** The tray's section (an exiting one may still stand beside a new one for a frame). */
const trayOf = (clip: HTMLElement) => [...clip.querySelectorAll<HTMLElement>(':scope > .cq')].find((el) => el.style.display !== 'none') ?? null;
const rowsOf = (clip: HTMLElement) => [...clip.querySelectorAll<HTMLElement>('[data-qrow]')].filter((el) => el.style.display !== 'none');

/** Each row's distance from the tray's lower edge, and the tray's height (0: not there). Reads only. */
function readTray(clip: HTMLElement): { height: number; rows: Map<string, number> } {
  const rows = new Map<string, number>();
  const cq = clip.style.display === 'none' ? null : trayOf(clip);
  if (!cq) return { height: 0, rows };
  const list = cq.querySelector<HTMLElement>('.cq-list');
  const h = cq.offsetHeight;
  for (const r of rowsOf(clip)) {
    const id = r.getAttribute('data-qid');
    if (id && list) rows.set(id, h - (list.offsetTop + r.offsetTop));
  }
  return { height: clip.offsetHeight, rows };
}

/**
 * The tray's rows changed (one came, left, was removed or taken back): the layout is already
 * final; everything is drawn where it stood and glides home on the dock's one clock
 * (`stack-glide.ts`): the tray by its change of height, the rows that stay by what is left of
 * their own move, a removed row's dead copy held where it was, and the strips and prompt cards
 * above by what the dock's height changed. The list does not clip meanwhile (a row held still at
 * its lower edge would be cut), unless it scrolls.
 */
function glideTray(clip: HTMLElement, session: string, was: { height: number; rows: Map<string, number> }, now: { height: number; rows: Map<string, number> }, hold = false) {
  const cq = trayOf(clip);
  if (!cq || reducedMotion()) return;
  const m = rowMoves(was.rows, now.rows, was.height, now.height);
  const share = trayShare(now.height) - trayShare(was.height);
  if (Math.abs(m.tray) < 0.5 && !m.rows.size) return;
  const t = performance.now();
  // One clock and one curve for the whole change, from what it does to the dock's height (the
  // conversation's end follows by the same, `cueTrayMoved`): the rise's (stack-glide.ts `RISE`), whose
  // fastest frame is under half the dock's. The first row lifts the dock by 64 px: on the dock's curve
  // that was 13 to 32 px between two presented frames, and 37 px across one late frame of a fold.
  const ms = riseMs(share);
  const ease = RISE;
  // A row that came sets off with the commit, on the compositor, in step with the send's line to it (which
  // keeps its own clock): held for the page on a gate of the main thread, the new words landed over the old
  // bottom row for as long as frames came late. Only a change by hand waits for the page (`hold`).
  const list = cq.querySelector<HTMLElement>('.cq-list');
  const open = list && list.scrollHeight <= list.clientHeight + 1;
  if (open) list.style.overflow = 'visible';
  if (Math.abs(share) > 0.5) cueTrayMoved(session);
  // By hand and shorter: the conversation's end, which follows the dock, waits with it (Timeline.tsx).
  if (hold && share < -0.5) cueCardLeft();
  const edge = glideY(cq, m.tray, t, { ms, ease, hold });
  for (const r of rowsOf(clip)) {
    const own = m.rows.get(r.getAttribute('data-qid') ?? '');
    if (own) glideY(r, own, t, { ms, ease, hold });
  }
  // A removed row's copy stands still where the row was: against the tray's glide.
  for (const g of clip.querySelectorAll<HTMLElement>('[data-qghost]')) {
    g.removeAttribute('data-qghost');
    glideY(g, -m.tray, t, { ms, ease, hold });
    // Its words are gone before the row coming down into its place reaches them (the rows have no
    // fill of their own: the two lines read over each other for a few frames).
    play(g.firstElementChild, [{ opacity: 1 }, { opacity: 0 }], { duration: WORDS_GONE, easing: 'ease-out', fill: 'forwards' });
  }
  // A card the seat holds under its turn (prompts/seat.ts) stays where it is drawn: the seat takes the move back.
  if (Math.abs(share) > 0.5) for (const el of aboveTray(clip)) glideY(el, trayGlide(el, share), t, { ms, ease, hold });
  if (edge && open && list) {
    // Not while a later glide of the tray goes on, also one that still waits for the page (`hold`,
    // paused at its first frame): a second removal right after the first cancelled this glide, and its
    // end let the list clip the rows of the second while they glided.
    const done = () => {
      if (!gliding(cq)) list.style.overflow = '';
    };
    edge.finished.then(done, done);
  }
}

/**
 * The tray empties: it goes down into the pane as one piece, the head with its last row. A dead
 * copy (`ghostOf`, held by its lower edge) slides down by what the tray added to the dock while
 * the tray itself is out of the layout in this frame, so the strips above and the conversation
 * (Timeline.tsx, the dock's shorter branch) come down with it on the same clock. A row whose words
 * are still in it (removed by hand, taken back to edit) lets them go first.
 */
function foldTray(clip: HTMLElement, session: string, height: number, fade: boolean, hold = false) {
  const share = trayShare(height);
  const ghost = reducedMotion() ? null : ghostOf(clip, { anchor: 'bottom' });
  clip.style.display = 'none';
  if (!ghost) return;
  const copy = ghost.firstElementChild as HTMLElement | null;
  // The copy is the tray's clip (`.cq-clip`): its clip-path, on a box that moves, made the GPU paint a
  // masked layer of the copy in the glide's first frames: one paint of 36 to 50 ms (a trace of the fold;
  // with the copy still, none), in which the dock's curve did most of its way, so the fold stepped 36 to
  // 45 px. The ghost's own box (`overflow: hidden`) cuts it as the pane does.
  if (copy) copy.style.clipPath = 'none';
  const t = performance.now();
  const ms = riseMs(share);
  cueTrayMoved(session);
  // (Words that already flew out of the row are hidden in it, and stay so in the copy.)
  if (fade) for (const w of ghost.querySelectorAll<HTMLElement>('.cq-text')) if (w.style.opacity !== '0') play(w, [{ opacity: 1 }, { opacity: 0 }], { duration: WORDS_OUT, easing: 'ease-out', fill: 'forwards' });
  const slide = copy ? play(copy, [{ translate: '0 0' }, { translate: `0 ${share}px` }], { duration: ms, easing: RISE.css, fill: 'forwards' }) : null;
  // Folded by hand: it waits for the page with the conversation's end (`takeByHand`); its words go at once.
  if (hold) {
    if (share > 0.5) cueCardLeft();
    holdTogether([slide]);
  }
  for (const el of aboveTray(clip)) glideY(el, trayGlide(el, -share), t, { ms, ease: RISE, hold });
  const off = () => ghost.remove();
  if (slide) slide.finished.then(off, off);
  else off();
}

/** How long the head's word takes to come in with the first message's words (ms). */
const HEAD_IN = 120;

/**
 * A tray that comes with its first message holds its head's word ("Queued") until the message's words
 * are in their row (composer/flight.ts `land` shows them): the line runs round the row first, and for
 * those 100 to 150 ms the word stood over an empty row. It comes in with the words, on a short fade.
 * Within a second whatever happens (a flight that never lands shows its row anyway).
 */
function headWithWords(host: HTMLElement, words: HTMLElement[]) {
  const title = host.querySelector<HTMLElement>('.cq-title');
  if (!title || reducedMotion()) return;
  title.style.opacity = '0';
  let done = false;
  const show = () => {
    if (done) return;
    done = true;
    seen.disconnect();
    window.clearTimeout(cap);
    title.style.opacity = '';
    if (title.isConnected) play(title, [{ opacity: 0 }, { opacity: 1 }], { duration: HEAD_IN, easing: 'ease-out' });
  };
  const seen = new MutationObserver(() => {
    if (words.some((w) => !w.isConnected || w.style.opacity !== '0')) show();
  });
  for (const w of words) seen.observe(w, { attributes: true, attributeFilter: ['style'] });
  const cap = window.setTimeout(show, 1000);
}

export interface QueueTrayProps {
  sessionId: string;
  queue: QueuedMessage[];
  running: boolean;
  steerable: boolean;
  /** Puts a queued message into the composer (swapping with the draft when there is one). */
  onEdit: (q: QueuedMessage) => void;
  onFocusComposer: () => void;
}

/**
 * Messages sent while the agent works: each goes by itself as the next turn when the running turn
 * is over. A tray tucked behind the composer's top edge, part of the composer: one head ("Queued",
 * or why the queue is paused with Resume), one-line rows on the field's text edge, drag (or
 * Alt+Arrow) to reorder, and quiet acts on hover or focus (Steer, Edit, Remove).
 */
export const QueueTray = memo(function QueueTray({ sessionId, queue, running, steerable, onEdit, onFocusComposer }: QueueTrayProps) {
  const reduced = useReducedMotion();
  // Words from the composer land on a new row; a row the agent takes (or that is sent now) flies
  // up to the conversation. Rows removed or taken back to edit just go. Read here, not in the
  // tray's body: a tray that empties keeps its last rows on screen while it folds away.
  const clip = useRef<HTMLDivElement>(null);
  // Removed by the person: out of the tray in the frame of the click, before the bridge has said so
  // (the row broke up where it stood and the tray closed some hundred ms later, in steps). A
  // removal the bridge did not take brings the row back.
  const [left, setLeft] = useState(NOBODY);
  // A row that comes back is a new element (its key counts its returns): the one that left may still
  // be in the page, hidden and folding away, and would have come back unseen.
  const lives = useRef(new Map<string, number>());
  const provisional = useStore(s => s.data[sessionId]?.provisional);
  const paused = useStore(s => s.sessions[sessionId]?.queuePaused);
  const held = useRef(queue);
  held.current = queue;
  const leave = useCallback((id: string, on: boolean) => {
    if (!on) {
      if (held.current.some((q) => q.id === id)) {
        // Still in the queue: the bridge did not take the removal. The row comes back, and when the
        // agent takes it later it flies as any row.
        lives.current.set(id, (lives.current.get(id) ?? 0) + 1);
        gone.delete(id);
      } else lives.current.delete(id);
    }
    setLeft((prev) => {
      if (prev.has(id) === on) return prev;
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);
  const waiting = useSyncExternalStore(watchExpected, () => expected.get(sessionId) ?? NO_EXPECT);
  const all = useMemo(() => withExpected(queue, waiting), [queue, waiting]);
  const takingNow = useSyncExternalStore(watchExpected, () => taking.get(sessionId) ?? NOBODY);
  const shown = left.size || takingNow.size ? all.filter((q) => !left.has(q.id) && !takingNow.has(q.id)) : all;
  const shownKey = shown.map((q) => q.id).join('\n');
  // The rows' elements on screen after the last commit (a bridge row keeps its provisional row's).
  const landed = useRef<ReadonlySet<string>>(new Set());
  const before = useRef<QueuedMessage[]>(NONE);
  const beforeSession = useRef(sessionId);
  // Where the tray and its rows stood after the last commit (`readTray`): what the next change glides from.
  const geo = useRef<{ height: number; rows: Map<string, number> }>({ height: 0, rows: new Map() });
  useLayoutEffect(() => {
    const host = clip.current;
    const prev = before.current;
    before.current = queue;
    // Another chat's queue (a switch): its rows neither land nor leave here, and nothing glides.
    const same = beforeSession.current === sessionId;
    beforeSession.current = sessionId;
    if (!host) return;
    const keys = new Set(shown.map((q) => keyOf(q)));
    const wasKeys = landed.current;
    landed.current = keys;
    if (!same) {
      host.style.display = shown.length ? '' : 'none';
      geo.current = readTray(host);
      return;
    }
    // (The row itself, never one removed by hand that is still folding away, hidden.)
    const textOf = (id: string) => [...host.querySelectorAll<HTMLElement>(`[data-qid="${CSS.escape(id)}"]`)].find((el) => el.style.display !== 'none')?.querySelector<HTMLElement>('.cq-text') ?? null;
    // A row that is new on screen (a provisional row at the press, or one from elsewhere): words in the air land in it.
    const inAir: HTMLElement[] = [];
    for (const q of shown) {
      if (wasKeys.has(keyOf(q))) continue;
      const el = textOf(q.id);
      if (el && landInTray(el, q.text, sessionId, q.submitId ?? q.id)) inAir.push(el);
    }
    // A tray that comes with its first message: its word comes with the message's words.
    if (geo.current.height === 0 && inAir.length && inAir.length === shown.length) headWithWords(host, inAir);
    if (prev !== queue) {
      const now = new Set(queue.map((q) => q.id));
      for (const q of prev) {
        if (now.has(q.id) || gone.delete(q.id)) continue;
        const el = textOf(q.id);
        // While a turn runs a row that leaves goes into it as a steer: a steer's flight, at its tone.
        if (el) launchFromTray(el, q.text, sessionId, q.submitId ?? q.id, running);
      }
    }
    const was = geo.current;
    const hold = takeByHand();
    if (!shown.length) {
      // The tray empties: it folds into the pane in one piece (an exiting section still stands).
      if (host.style.display !== 'none' && was.height > 0) foldTray(host, sessionId, was.height, true, hold);
      else host.style.display = 'none';
      geo.current = { height: 0, rows: new Map() };
      return;
    }
    host.style.display = '';
    // A row that left goes out of the layout in this frame (motion would hold its place until its
    // exit ends). One whose words are still in it (taken back to edit, removed elsewhere) breaks into
    // the tray's dither where it stood, as a removal by hand does.
    const ids = new Set(shown.map((q) => q.id));
    const first = trayOf(host)?.querySelector<HTMLElement>('.cq-list')?.firstElementChild;
    for (const r of host.querySelectorAll<HTMLElement>('[data-qrow]')) {
      if (ids.has(r.getAttribute('data-qid') ?? '') || r.style.display === 'none') continue;
      const words = r.querySelector<HTMLElement>('.cq-text');
      if (words && words.style.opacity !== '0' && first instanceof HTMLElement && !reducedMotion()) dissolve(r, { ground: '--panel', anchor: 'bottom', before: first })?.ghost.setAttribute('data-qghost', '');
      r.style.display = 'none';
    }
    const now = readTray(host);
    glideTray(host, sessionId, was, now, hold);
    geo.current = now;
  }, [queue, shownKey, sessionId]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="cq-clip" ref={clip} inert={provisional}>
      <AnimatePresence initial={false}>
        {shown.length > 0 && (
          <motion.section
            key="tray"
            className="cq"
            data-spot
            aria-label="Queued messages"
            // The tray's own motion is the dock's glide (`glideTray`, `foldTray`): nothing here moves it.
            exit={{ opacity: 1, transition: { duration: 0 } }}
          >
            <TrayBody sessionId={sessionId} queue={shown} held={queue} lives={lives.current} running={running} steerable={steerable} paused={running ? undefined : paused} onEdit={onEdit} onFocusComposer={onFocusComposer} reduced={!!reduced} onLeave={leave} />
          </motion.section>
        )}
      </AnimatePresence>
    </div>
  );
});

function TrayBody({ sessionId, queue, held, lives, running, steerable, paused, onEdit, onFocusComposer, reduced, onLeave }: QueueTrayProps & { held: QueuedMessage[]; lives: ReadonlyMap<string, number>; paused?: keyof typeof PAUSED_WORDS; reduced: boolean; onLeave: (id: string, on: boolean) => void }) {
  // While a row is dragged the order is local; it goes to the bridge when the row is dropped.
  const [order, setOrder] = useState(queue);
  const dragging = useRef(false);
  const listRef = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (!dragging.current) setOrder(queue);
  }, [queue]);

  // The list the bridge has, in the order shown (a message that left mid-drag is dropped).
  const live = new Set(queue.map((q) => q.id));
  const rows = order.filter((q) => live.has(q.id)).map((q) => queue.find((x) => x.id === q.id) ?? q);
  for (const q of queue) if (!rows.some((r) => r.id === q.id)) rows.push(q);
  const shown = useRef(rows);
  shown.current = rows;
  // When motion measures the rows for its own slides: only a change of order among the same rows
  // (a drag, a move by keys). A row that comes or goes is the dock's glide (`glideTray`), and two
  // slides would add up.
  const measured = useRef({ set: '', measure: '' });
  const ids = rows.map((q) => q.id);
  const set = [...ids].sort().join();
  if (set !== measured.current.set) measured.current = { set, measure: measured.current.measure };
  else measured.current.measure = ids.join();
  const measure = measured.current.measure;
  const commit = (next: QueuedMessage[]) => commitOrder(sessionId, next, held);

  const focusRow = (i: number) => {
    window.requestAnimationFrame(() => {
      // (A row removed by hand is out of the layout but still in the page for a moment.)
      const els = [...(listRef.current?.querySelectorAll<HTMLElement>('[data-qrow]') ?? [])].filter((el) => el.style.display !== 'none');
      const el = els[Math.min(i, els.length - 1)];
      if (el) el.focus({ preventScroll: true });
      else onFocusComposer();
    });
  };

  // The row breaks into the tray's own dither where it stood and is out of the list in this frame,
  // so the tray closes on the click (the tray's layout effect glides it, `glideTray`). Its dead copy
  // (`lib/dissolve.ts`) is held by the list's lower edge and stands under the rows: one that comes
  // down into its place covers it. The last row is not taken out alone: the tray folds into the
  // pane with it (`foldTray`), its words going on the way.
  const remove = (q: QueuedMessage, i: number, el: Element | null) => {
    gone.add(q.id);
    tookByHand();
    const focused = !!el?.contains(document.activeElement);
    const list = listRef.current;
    const row = el instanceof HTMLElement ? el : null;
    const first = list?.firstElementChild;
    const last = rows.length <= 1;
    if (row && !last) {
      const leaving = first instanceof HTMLElement && !reducedMotion() ? dissolve(row, { ground: '--panel', anchor: 'bottom', before: first }) : null;
      leaving?.ghost.setAttribute('data-qghost', '');
      row.style.display = 'none';
    }
    onLeave(q.id, true);
    void removeQueued(sessionId, q.id)
      .then((res) => {
        // Gone from the queue but not removed: the agent took it between the row and the click.
        if (res && res.ok === false && !shown.current.some((x) => x.id === q.id)) useStore.getState().toast('That message had already gone out.');
      })
      .finally(() => window.setTimeout(() => onLeave(q.id, false), 600));
    if (focused) focusRow(i);
  };

  const move = (i: number, by: -1 | 1) => {
    const j = i + by;
    if (j < 0 || j >= rows.length) return;
    const next = [...rows];
    [next[i], next[j]] = [next[j], next[i]];
    setOrder(next);
    commit(next);
    focusRow(j);
  };

  return (
    <>
      {/* The words of the head and of every row start where the field's own words do (16 in). One
          word, once, for every row and no number: the rows themselves say how many. A paused queue
          says why in its place, with the one act for the whole tray. */}
      <div className="cq-head" data-paused={paused ? '' : undefined}>
        <span className="cq-title truncate" role={paused ? 'status' : undefined}>
          {paused ? PAUSED_WORDS[paused] : 'Queued'}
        </span>
        {paused && (
          <button type="button" className="cq-resume" onClick={() => void resumeQueue(sessionId)}>
            <Icon name="play" size={11} />
            Resume
          </button>
        )}
      </div>
      <Reorder.Group as="ul" axis="y" values={rows} onReorder={setOrder} className="cq-list scroll" ref={listRef} role="list">
        <AnimatePresence initial={false}>
          {rows.map((q, i) => (
            <Row
              key={`${keyOf(q)}/${lives.get(q.id) ?? 0}`}
              q={q}
              i={i}
              count={rows.length}
              running={running}
              steerable={steerable}
              reduced={reduced}
              measure={measure}
              onDragStart={() => (dragging.current = true)}
              onDragEnd={() => {
                dragging.current = false;
                commit(shown.current);
              }}
              onSend={() => void sendQueuedNow(sessionId, q.id)}
              onEdit={() => {
                gone.add(q.id);
                onEdit(q);
              }}
              onRemove={(el) => remove(q, i, el)}
              onKey={(e) => {
                if (e.target !== e.currentTarget || isProvisional(q.id)) return;
                // (Live rows only: one removed by hand is still in the page for a moment, hidden.)
                const els = [...(listRef.current?.querySelectorAll<HTMLElement>('[data-qrow]') ?? [])].filter((el) => el.style.display !== 'none');
                const at = els.indexOf(e.currentTarget);
                if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
                  e.preventDefault();
                  move(i, e.key === 'ArrowUp' ? -1 : 1);
                } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                  e.preventDefault();
                  els[((at < 0 ? i : at) + (e.key === 'ArrowDown' ? 1 : els.length - 1)) % els.length]?.focus();
                } else if ((e.key === 'Enter' || e.key === 'F2') && mayTakeBack(q)) {
                  e.preventDefault();
                  gone.add(q.id);
                  onEdit(q);
                } else if (e.key === 'Delete' || e.key === 'Backspace') {
                  e.preventDefault();
                  remove(q, i, e.currentTarget);
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  onFocusComposer();
                }
              }}
            />
          ))}
        </AnimatePresence>
      </Reorder.Group>
    </>
  );
}

interface RowProps {
  q: QueuedMessage;
  i: number;
  count: number;
  running: boolean;
  steerable: boolean;
  reduced: boolean;
  onDragStart: () => void;
  onDragEnd: () => void;
  onSend: () => void;
  onEdit: () => void;
  onRemove: (el: Element | null) => void;
  onKey: (e: KeyboardEvent<HTMLLIElement>) => void;
  /** When motion measures this row for a slide of its own (see `measure`). */
  measure: string;
}

function Row({ q, i, count, running, steerable, reduced, onDragStart, onDragEnd, onSend, onEdit, onRemove, onKey, measure }: RowProps) {
  const controls = useDragControls();
  const ref = useRef<HTMLLIElement>(null);
  const [lifted, setLifted] = useState(false);
  const atts = q.attachments?.length ?? 0;
  const text = firstLine(q.text);
  // Steer (a turn runs and the agent takes a message mid-turn), Edit, Remove; Send only for a row
  // kept by hand at rest (queue-rows.ts `trayActs`). Nothing sends again what was sent.
  const hand = keptByHand(q);
  const acts = trayActs(q, running, steerable, mayTakeBack(q));
  const provisional = isProvisional(q.id);

  const grab = (e: ReactPointerEvent) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button')) return;
    controls.start(e);
  };

  return (
    <Reorder.Item
      as="li"
      ref={ref}
      value={q}
      dragListener={false}
      dragControls={controls}
      layout="position"
      layoutDependency={measure}
      className="cq-row"
      data-qrow
      data-qid={q.id}
      data-lifted={lifted || undefined}
      tabIndex={0}
      aria-label={`Queued message ${i + 1} of ${count}: ${text}${atts ? `, ${atts} attached` : ''}. ${hand ? `${keepByHandWord}. ` : ''}Alt+Arrow keys move it.`}
      // A row comes and goes with the dock's glide (QueueTray's layout effect): it is simply there,
      // its words brought by the message that flies in; one that leaves is out of the layout at once.
      initial={false}
      animate={{ scale: 1 }}
      exit={{ opacity: 0, transition: { duration: 0 } }}
      transition={reduced ? { duration: 0.12, layout: { duration: 0 } } : { layout: ROW, default: ROW }}
      whileDrag={reduced ? undefined : { scale: 1.015 }}
      onDragStart={() => {
        setLifted(true);
        onDragStart();
      }}
      onDragEnd={() => {
        setLifted(false);
        onDragEnd();
      }}
      onPointerDown={grab}
      onKeyDown={onKey}
      onDoubleClick={(e) => !provisional && acts.includes('edit') && !(e.target as HTMLElement).closest('button') && onEdit()}
    >
      {/* No number before the words: the order is the list's own, and the text keeps the field's edge. */}
      <span className="cq-text truncate">{text || ' '}</span>
      {/* Kept from a Spare wait: it goes out only when sent by hand, not when the turn ends. */}
      {hand && (
        <Tip label={keepByHandWord} side="top">
          <span className="cq-mark" data-hand>
            <Icon name="hand" size={12} />
          </span>
        </Tip>
      )}
      {atts > 0 && (
        <span className="cq-mark cq-att" aria-hidden>
          <Icon name="attach" size={12} />
          <span className="num">{atts}</span>
        </span>
      )}
      {/* The acts lie over the row's end on hover or focus: nothing in the row moves for them. A row
          standing in until the bridge has the message has nothing to act on yet. */}
      <span className="cq-actions" hidden={provisional || undefined}>
        {acts.map((a) => (
          <Act key={a} act={a} onClick={a === 'edit' ? onEdit : a === 'remove' ? () => onRemove(ref.current) : onSend} />
        ))}
      </span>
    </Reorder.Item>
  );
}

const ACT: Record<TrayAct, { icon: 'fast-forward' | 'arrow-up' | 'pencil' | 'trash'; label: string; tip: string }> = {
  steer: { icon: 'fast-forward', label: 'Steer', tip: 'Steer into the running turn' },
  send: { icon: 'arrow-up', label: 'Send', tip: 'Send' },
  edit: { icon: 'pencil', label: 'Edit', tip: 'Edit' },
  remove: { icon: 'trash', label: 'Remove', tip: 'Remove' },
};

/** One quiet act: an icon with its tooltip (the tray's acts are few and always the same). */
function Act({ act, onClick }: { act: TrayAct; onClick: () => void }) {
  const a = ACT[act];
  return (
    <Tip label={a.tip} side="top">
      <button type="button" className="cq-act" data-act={act} aria-label={a.label} onClick={onClick} onPointerDown={(e) => e.stopPropagation()}>
        <Icon name={a.icon} size={13} />
      </button>
    </Tip>
  );
}
