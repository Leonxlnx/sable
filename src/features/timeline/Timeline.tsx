import { syntheticOf } from '@shared/synthetic';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useIsPresent } from 'motion/react';
import { Icon } from '@/icons';
import { EASE_OUT, play, reducedMotion, uiZoom } from '@/lib/motion';
import { interrupt } from '@/state/actions';
import { useAhead } from '@/app/ahead';
import { readStalled, STALL_MS, useStore } from '@/state/store';
import { EMPTY, TimelineCtx, type TimelineCtxValue } from './ctx';
import { navFeed } from './nav-bus';
import { Navigator } from './Navigator';
import { navReady } from './nav-model';
import { onFrameWheel, readerScrolls } from '@/features/genui/frames';
import { REVEAL_EVENT, type RevealDetail } from './reveal';
import { TurnList } from './TurnView';
import { StandInCards } from './StandIn';
import { standInRising, standInRose, useStandIns } from './stand-in';
import { keptAt } from './build-window';
import { DOCK_GLIDE_EASE, takeCardLeft, takeTrayMoved } from '@/features/session/dock-glide';
import { cardTop } from '@/features/session/dock-top';
import { drawnY, followOwed, followY, frameTime, glideMs, glideY, RISE, riseMs, type FollowLimit } from '@/features/composer/stack-glide';
import { END_EASY, INTENT_MS, endFollow, endMoved, endSnap, endStiffness, followsByGlide, frameWheel, carriedEnd, drawsOff, glideFrame, laidOutSince, openHold, sendFollower, pinTarget, snapStyle, tailGlide, tailPlace, travelledInSight, unheardReader, wordsPlace, type ScrollShape, type SeenEnd } from './follow';
import { waitForRoom } from './smooth';
import { drawnOff } from './gather';
import { useStaged } from '@/features/session/staged';
import { useTellVoid } from '@/features/session/void';
import { wholeEdges } from './whole-edges';
import { veilHold, waitingIn } from '@/art/veil';
import './timeline.css';

/** Within this distance of the end, new content keeps the view pinned to it. */
const STICK = 48;
/** Further than this from the end, the "jump to latest" button shows. */
const AWAY = 160;
/** Scrolled this far from the end, the end gap's own dissolve shows over the pane's top edge (timeline.css, `.tl-jump-pair::before`). */
const NEAR = 6;
/** The follower's natural frequency (rad/s): critically damped, so it never overshoots the end. */
const FOLLOW_W = 24;
/** The longest an open keeps its text unseen while a widget in view takes its first height (ms; `holdForWidgets`). */
const SIZING_MAX_MS = 2000;
/** Dev only: `?nonav` leaves the conversation's map out, to measure what it costs (scripts/perf-headless.mjs with SABLE_URL). */
const NO_NAV = import.meta.env.DEV && typeof location !== 'undefined' && new URLSearchParams(location.search).has('nonav');

/** `el`'s top in the conversation's own layout (offsets: no transform, no scroll), from the top of `inner`. Reads only. */
function layoutTop(el: HTMLElement, inner: HTMLElement): number {
  let y = 0;
  for (let n: HTMLElement | null = el; n; n = n.offsetParent as HTMLElement | null) y += n.offsetTop;
  for (let n: HTMLElement | null = inner; n; n = n.offsetParent as HTMLElement | null) y -= n.offsetTop;
  return y;
}

/** The last words (an answer or a message) of a turn, else the turn itself. Reads only. */
function lastWords(tg: Element): HTMLElement {
  const all = tg.querySelectorAll<HTMLElement>('.md, .user-card');
  return all[all.length - 1] ?? (tg as HTMLElement);
}

/** Where some words stood in the conversation's own layout (`exact`: read as a fraction, follow.ts `wordsPlace`). */
type Mark = { el: HTMLElement; at: number; exact: boolean };

/**
 * `el`'s place in the conversation's layout for the follow's comparison: its offsets, and where nothing
 * between it and the conversation is drawn off its place, the fraction its box gives (two box reads after
 * the layout, in the conversation's own pixels). Whole pixels alone could not tell a change under a pixel
 * above the words from growth below them. Reads only.
 */
function placeOf(el: HTMLElement, inner: HTMLElement): { at: number; exact: boolean } {
  return wordsPlace(layoutTop(el, inner), (el.getBoundingClientRect().top - inner.getBoundingClientRect().top) / uiZoom());
}

/** The conversation's last turn (`.tg`), or null. Reads only. */
function lastTurn(inner: HTMLElement): Element | null {
  let tg: Element | null = inner.lastElementChild;
  while (tg && !tg.classList.contains('tg')) tg = tg.previousElementSibling;
  return tg;
}

/**
 * The newest words of the conversation, the last answer or message of its last turn, then the last
 * words of the turn before and the message heading the last turn (follow.ts `endFollow`): what grows
 * below the newest grows at the end. When the newest are gone at the next change (a sent message's
 * stand-in turn handed over to the real one, which stands where it stood), the words above say it.
 * The first is always the last turn's. Reads only.
 */
function newestWords(inner: HTMLElement): Mark[] {
  const tg = lastTurn(inner);
  if (!tg) return [];
  let before: Element | null = tg.previousElementSibling;
  while (before && !before.classList.contains('tg')) before = before.previousElementSibling;
  const last = lastWords(tg);
  const head = tg.querySelector<HTMLElement>('.user-card');
  return [last, before && lastWords(before), head !== last && head]
    .filter((el): el is HTMLElement => !!el)
    .map((el) => ({ el, ...placeOf(el, inner) }));
}

/**
 * Something at the end that stays in view while the conversation follows: the live line while it
 * shows (not while the agent writes, when it is a quiet slot), or the conversation's last line. A last
 * line that has only just come is not drawn yet (its rise waits 120 ms, timeline.css
 * `.tail[data-enter]`): it stands for nothing. At a turn's end the line came for the frame between the
 * turn settling and the chat's status, and kept the end there, so the answer stepped up 35 to 42 px in
 * that frame. The live line's row, or 'tail', or null. Reads only.
 */
function standsAtEnd(inner: HTMLElement): HTMLElement | 'tail' | null {
  const head = inner.querySelector<HTMLElement>('.tl-work[data-live] > .work-head:not([data-quiet])');
  if (head) return head.parentElement;
  const tail = inner.querySelector<HTMLElement>(':scope > .tail:not([data-quiet])');
  if (!tail) return null;
  return !tail.hasAttribute('data-enter') || !tail.getAnimations().some((a) => a.playState === 'running' && (Number(a.currentTime) || 0) < 120) ? 'tail' : null;
}

/**
 * The glide a steered row of the last turn just began from where its card stood (User.tsx, the take:
 * a `transform` from its old place, made in this frame's commit, whether the row stayed the same
 * element or was mounted again where the agent took it), and the row, or null. Reads only.
 */
function takeGlideIn(inner: HTMLElement): { row: HTMLElement; anim: Animation } | null {
  const tg = lastTurn(inner);
  if (!tg) return null;
  for (const row of tg.querySelectorAll<HTMLElement>('.user[data-steered]')) {
    for (const a of row.getAnimations()) {
      if (a.playState !== 'running' || (Number(a.currentTime) || 0) > 1) continue;
      const k = (a.effect as KeyframeEffect | null)?.getKeyframes?.();
      if (k && /^translate\(/.test(String(k[0]?.transform ?? ''))) return { row, anim: a };
    }
  }
  return null;
}

/** Moves the start of a `translate(x, y)` glide by `dy` (its end stays home). */
function shiftGlide(a: Animation, dy: number) {
  const effect = a.effect as KeyframeEffect | null;
  const k = effect?.getKeyframes?.();
  const m = k && /^translate\(\s*(-?[\d.]+)px,\s*(-?[\d.]+)px\)/.exec(String(k[0]?.transform ?? ''));
  if (!effect || !k || !m) return;
  effect.setKeyframes([{ transform: `translate(${m[1]}px, ${(Number(m[2]) + dy).toFixed(1)}px)` }, { transform: String(k[k.length - 1].transform) }]);
}

/**
 * How far the conversation may be drawn below its place while it follows its end (stack-glide.ts
 * `followStart`): the room between the newest words at rest and the dock's top edge (`--dock-cut`, set
 * on the stage's body by SessionView), less 2 px. Drawn further, the line being written stood behind
 * the composer's edge. Null when there is no dock to measure. Reads only (after the layout).
 *
 * Where the words rest is read from the layout (their offset in the conversation, `layoutTop`, from
 * where the conversation's box is laid out), never from a drawn box: a drawn box carries every glide
 * on the way (a taken steer's row is drawn where its card stood, 60 px and more below its place, which
 * left a room of 30 to 40 px and cut the take's follow).
 */
function followRoom(scroller: HTMLElement, inner: HTMLElement, words: HTMLElement | undefined): FollowLimit | null {
  const body = scroller.closest<HTMLElement>('.stage-body');
  const cut = body ? parseFloat(body.style.getPropertyValue('--dock-cut')) : NaN;
  if (!body || !words || !(cut > 0)) return null;
  const z = uiZoom();
  // Screen pixels to the conversation's own (the follow's translate is in those); the glide under way on the conversation
  // drawn off, and a turn's gather (gather.ts: its own transform, the newest words held against it).
  const top = inner.getBoundingClientRect().top / z - drawnOff(inner, frameTime());
  const rest = top + layoutTop(words, inner) + words.offsetHeight;
  // The dock's top as the eye sees it: the composer's own edge where it stands above the dock's cut (its
  // stack's top, which the cut names, lay a few px under the pane's edge, and a block opened into that
  // stood behind the pane's top for a frame or two). Read from the layout, as the cut is (session/dock-top.ts),
  // never from a drawn box: the composer may be gliding in. The dock's own card only: in the handoff from
  // home the leaving home view's card comes first in the page.
  const dock = body.querySelector<HTMLElement>('.stage-dock .dock');
  const edge = body.getBoundingClientRect().bottom / z - Math.max(cut, dock ? cardTop(dock) : 0);
  return { max: Math.max(0, edge - rest - 2), easy: END_EASY };
}

/**
 * Whether the conversation grew below its newest words of the last change and holds a sent message's
 * stand-in (StandIn.tsx renders only this chat's): the growth is that card at the end. Reads only.
 */
function standInBelow(inner: HTMLElement, prevWords: Mark[]): boolean {
  if (!inner.querySelector(':scope > .tg[data-standin]')) return false;
  const mark = prevWords.find((m) => m.el.isConnected);
  return !!mark && Math.abs(layoutTop(mark.el, inner) - mark.at) <= 2;
}

/** The live line stands held at the top of the view (sticky): a transform on the content would carry it off. Reads only. */
function heldLive(inner: HTMLElement, el: HTMLElement): boolean {
  const head = inner.querySelector<HTMLElement>('.tl-work[data-live]');
  if (!head) return false;
  const held = el.getBoundingClientRect().top + (parseFloat(getComputedStyle(head).top) || 0);
  return Math.abs(head.getBoundingClientRect().top - held) < 1;
}

/**
 * A conversation on screen before it is in the window (the launch gave up waiting for a long chat
 * the bridge still reads, a cold chat opened after `OPEN_HOLD_MS`): the quiet skeleton a slow change
 * of view shows on its veil (App.tsx `waitingChat`, app.css `.stage-wait`), in the column's measures,
 * on the veil's waiting clock (`waitingIn`). Never an empty stage. The conversation takes its place
 * in one commit, laid out at its end (the layout effect on `loaded`), with the dock where it stays.
 */
function Reading({ sessionId, stall = true }: { sessionId: string; stall?: boolean }) {
  const el = useRef<HTMLDivElement>(null);
  // On the clock of the open (the veil that began with the click, on the stage's body), else from here;
  // decided in the commit that mounts it (a passive effect waited behind the page's next long task).
  useLayoutEffect(() => waitingIn(el.current, el.current?.closest<HTMLElement>('.stage-body')), []);
  // Never a skeleton for ever: still reading after `STALL_MS`, the chat is asked again, and then the
  // view says it could not be read, with Try again (store.ts `readStalled`, SessionView).
  useEffect(() => {
    if (!stall) return;
    const t = window.setTimeout(() => readStalled(sessionId), STALL_MS);
    return () => window.clearTimeout(t);
  }, [sessionId, stall]);
  return (
    <div ref={el} className="tl-wait" style={{ opacity: 0 }} role="status" aria-label="Reading conversation">
      <i className="skel tl-skel-card" />
      <div className="tl-skel-text">
        {[92, 86, 64].map((w, i) => (
          <i key={i} className="skel" style={{ width: `${w}%` }} />
        ))}
      </div>
      <i className="skel tl-skel-card" data-short />
      <div className="tl-skel-text">
        {[88, 94, 79, 46].map((w, i) => (
          <i key={i} className="skel" style={{ width: `${w}%` }} />
        ))}
      </div>
    </div>
  );
}

/**
 * The conversation. A scroller that stays with the newest content until the reader
 * scrolls away, a centred reading column, and one component per item that subscribes
 * to that item alone, so streaming touches nothing that has settled.
 */
export function Timeline({ sessionId }: { sessionId: string }) {
  const loaded = useStore((s) => s.data[sessionId]?.loaded ?? false);
  const before = useStore(s => s.data[sessionId]?.provisional ? -1 : s.data[sessionId]?.itemsBefore ?? 0);
  const roots = useStore((s) => s.data[sessionId]?.roots) ?? EMPTY;
  const cwd = useStore((s) => s.sessions[sessionId]?.cwd ?? '');
  const home = useStore((s) => s.home);
  const busy = useStore((s) => {
    const st = s.sessions[sessionId]?.status;
    return st === 'running' || st === 'starting';
  });

  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  /** The chat on screen, for the size observer (made once per view). */
  const chat = useRef(sessionId);
  chat.current = sessionId;
  const stuck = useRef(true);
  /** The chat works (a turn runs or starts): what grows at its end is followed from the open on (follow.ts `followsByGlide`). */
  const working = useRef(busy);
  working.current = busy;
  // A streamed text of this conversation opens its next line or block once it fits the room under the
  // newest words (smooth.ts): this conversation's own follow, keyed by the flag its texts follow with.
  useEffect(() => {
    waitForRoom(stuck, () => followOwed(content.current));
    return () => waitForRoom(stuck, null);
  }, []);
  const lastTop = useRef(0);
  /** How far the view is from the end, as last measured (by a scroll or a resize): read by input handlers instead of the layout. */
  const room = useRef(0);
  /** When the reader last scrolled (ms): older turns wait to be built ahead until the view is still. */
  const scrolled = useRef(0);
  const live = useRef(false);
  const [away, setAway] = useState(false);
  // A little way from the end (the reader scrolled up, short of "Jump to latest"): the end gap's dissolve shows.
  const [near, setNear] = useState(false);
  // The conversation's map is not part of a first message's frames: it mounts after the landing.
  const mapped = useStaged('landed');
  // Nor is it drawn while older pages of the chat still come (store.ts `readOlder`, nav-model.ts
  // `navReady`): the rail was laid out again with every page (8, 21, 34, 23, 36 lines and the lit mark
  // between 328 and 428 px within 1.5 s of opening a long chat, desk2 `j3.mjs`). It comes once, when
  // the whole conversation is here, as for a chat already in the window.
  const whole = useStore((s) => navReady(s.data[sessionId]));

  // The turn list hands its layout to the conversation's map through this.
  const feed = useMemo(() => navFeed(), [sessionId]); // eslint-disable-line react-hooks/exhaustive-deps
  const ctx = useMemo<TimelineCtxValue>(() => ({ sessionId, cwd, home, live, stuck, scrolled, nav: feed }), [sessionId, cwd, home, feed]);

  /** The follower's state; `wrote` is the scroll position it set last, to notice a move made by anyone else. */
  const glide = useRef({ raf: 0, pos: 0, v: 0, last: 0, wrote: 0 });

  /** The room above the conversation as the browser laid it out (follow.ts `endSnap`, `snapStyle`; the size observer writes it). */
  const roomAbove = useRef(0);
  /** The browser's own end as last read with nothing drawn (`pin`, follow.ts `SeenEnd`). */
  const seenEnd = useRef<SeenEnd | null>(null);
  /** The conversation's end (the room above it and its box), the view's height and the scale, as fractions. Reads only. */
  const endShape = useCallback((el: HTMLElement) => {
    const inner = content.current;
    const z = uiZoom();
    return { end: inner ? roomAbove.current + inner.getBoundingClientRect().height / z : NaN, view: el.getBoundingClientRect().height / z, k: (window.devicePixelRatio || 1) * z };
  }, []);
  /** The browser's own end now, without a glide that draws the conversation off its place (follow.ts `carriedEnd`), or null. */
  const exactEnd = useCallback((el: HTMLElement): number | null => {
    const s = endShape(el);
    return carriedEnd(seenEnd.current, s.end, s.view, s.k);
  }, [endShape]);

  /**
   * The end of the conversation's own layout, as a scroll position. Drawn lower by a glide (the dock's,
   * a send's travel: a translate on the content), the content lengthens the scroller by as much, and
   * keeping that end while it ran pinned the view to a place the glide then took away: the conversation
   * jumped by what was left of the glide (+170 px, then clamped back frame by frame) whenever something
   * grew meanwhile. Drawn higher, nothing is added (overflow above the start is not scrollable). The
   * browser's own end carried since it was last read (`exactEnd`); the whole pixels less the glide where it
   * was not read.
   */
  const endOf = useCallback((el: HTMLElement) => exactEnd(el) ?? el.scrollHeight - el.clientHeight - Math.max(0, drawnOff(content.current)), [exactEnd]);

  const pin = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    // Past the end with nothing drawn: the browser's own exact end, read and kept (`seenEnd`). While a glide
    // draws the conversation off its place, that end carried by what grew since: never a device pixel into what
    // the glide lends, which the browser takes back as it runs out (follow.ts `pinTarget`, `carriedEnd`).
    const inner = content.current;
    const drawn = drawnOff(inner);
    el.scrollTop = pinTarget(el.scrollHeight, el.clientHeight, drawn, drawsOff(drawn) ? exactEnd(el) : null);
    // Read only with nothing running on the conversation at all (a send's lift is no glide of the follow's).
    if (!drawsOff(drawn) && inner && !inner.getAnimations().some((a) => a.playState === 'running')) seenEnd.current = { scroll: el.scrollTop, ...endShape(el) };
    lastTop.current = el.scrollTop;
    glide.current.pos = el.scrollTop;
    glide.current.wrote = el.scrollTop;
    glide.current.v = 0;
  }, [exactEnd, endShape]);

  /**
   * Where the view stood when the newest words were last read (the observer below), as it was drawn at the
   * end of that change: the scroll and the room above the conversation. What moved the newest words on
   * screen since then is read against this (follow.ts `endMoved`), never against `lastTop`: a scroll the
   * browser made by itself in between (scroll anchoring keeping the view's text in place while a widget
   * above it got its height, the scroll event that reported it moving `lastTop` along) read as no move of
   * the scroll while the words had moved down in the layout, and the conversation was thrown up by the
   * widget's growth and glided back down (12 px, a cold open of a long chat with a widget in its last turn).
   * A scroll the view travelled in sight goes along (the follower's steps, the reader's own, one with no
   * layout behind it: `travelledInSight`), or it would be followed a second time at the next change.
   */
  const wordsView = useRef({ scroll: 0, snap: 0 });

  /**
   * Once a glide that drew the conversation lower has run out (the dock's, a sent card's rise, a send from
   * further up), the end is kept once more: while it ran the scroll stood on the whole pixel the layout
   * names (`pinTarget`), and at 125% and 150% that is up to a device pixel short of the browser's own end.
   * Left there, the next change anywhere above moved the text in view by that pixel.
   */
  const pinAfter = useCallback(
    (a: Animation | null) => {
      const again = () => {
        if (stuck.current && !glide.current.raf && Math.abs(drawnOff(content.current)) < 0.5) pin();
      };
      a?.finished.then(again, () => {});
    },
    [pin],
  );

  const previousBefore = useRef(before);
  useLayoutEffect(() => {
    if (before !== previousBefore.current && (before < previousBefore.current || previousBefore.current === -1) && stuck.current) pin();
    previousBefore.current = before;
  }, [before, pin]);

  /**
   * Travels to the end with a critically damped motion: a sent message is scrolled to smoothly
   * instead of in one step. The target is read every frame, so it tracks whatever arrives
   * meanwhile; it stops the moment the reader lets go.
   */
  const follow = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    const g = glide.current;
    const gap = endOf(el) - el.scrollTop;
    // History being laid out, reduced motion, or a jump too large to travel: go straight there.
    if (!live.current || reducedMotion() || gap > el.clientHeight * 1.5) {
      pin();
      return;
    }
    if (g.raf || gap < 0.5) return;
    g.pos = el.scrollTop;
    g.wrote = el.scrollTop;
    g.last = performance.now();
    const tick = (now: number) => {
      g.raf = 0;
      if (!stuck.current) {
        g.v = 0;
        return;
      }
      const dt = Math.min(0.034, Math.max(0.001, (now - g.last) / 1000));
      g.last = now;
      // Exact for a long frame, and it goes on from a move anyone else made meanwhile (follow.ts).
      const step = glideFrame(g, el.scrollTop, endOf(el), FOLLOW_W, dt);
      // Arrived: at the end itself (`pin`), not at the whole pixel `endOf` names.
      if (step.done) pin();
      else el.scrollTop = step.top;
      lastTop.current = g.wrote = el.scrollTop;
      // Travelled in sight: not growth to follow at the next change (`wordsView`).
      wordsView.current.scroll = el.scrollTop;
      if (!step.done) g.raf = requestAnimationFrame(tick);
    };
    g.raf = requestAnimationFrame(tick);
  }, [pin, endOf]);

  /**
   * A message sent while the reader is up the conversation (a steer from further up): the scroll is at
   * the end in this frame and the conversation is drawn where it stood, gliding there by translate on
   * the dock's clock for the way (`glideMs`), on the compositor. The follower wrote that travel as
   * scroll per animation frame on the main thread, which is busy right after a send: it moved 67 to
   * 88 px between presented frames. Nothing else changes: content that grows meanwhile keeps the
   * layout's end (`keepEndFollowing`, `endOf`), a later change of the dock carries the glide on from where it
   * stands (`glideY`), and the send's flight lands where the row will rest (composer/flight.ts
   * `targetAt`: the scroller's extra length is the glide still to come). Further than the follower
   * travels (1.5 views), or under reduced motion: false, as before.
   */
  const travelFromAway = useCallback((atEnd = false) => {
    const el = scroller.current;
    const inner = content.current;
    if (!el || !inner || reducedMotion() || glide.current.raf) return false;
    const gap = endOf(el) - el.scrollTop;
    if (gap < 0.5 || gap > el.clientHeight * 1.5) return false;
    const top = el.scrollTop;
    pin();
    const moved = el.scrollTop - top;
    // On the rise's clock for the whole way it goes (`from`: a glide or follow under way is carried on), so
    // a steer during a rise keeps the curve's top speed. A follow's hold on the live line goes on (`glideY`).
    if (moved > 0.5) pinAfter(glideY(inner, moved, undefined, atEnd ? { ms: riseMs(moved + drawnY(inner)), ease: RISE } : { ms: glideMs(moved) }));
    return true;
  }, [pin, pinAfter, endOf]);

  useEffect(() => () => cancelAnimationFrame(glide.current.raf), []);

  // The working line glides to its new place when content appears above it, instead of jumping.
  // Its place is read from the end while the view keeps the end (follow.ts `tailPlace`): there a
  // height that changes above it moves the view with it, and the line stands still.
  const tailAt = useRef<{ place: number; stuck: boolean; anim: Animation | null } | null>(null);
  const glideTail = useCallback(() => {
    const tail = content.current?.querySelector<HTMLElement>(':scope > .tail');
    const el = scroller.current;
    if (!tail || !el) {
      tailAt.current = null;
      return;
    }
    const place = tailPlace(tail.offsetTop, stuck.current, el.scrollHeight, el.clientHeight);
    const prev = tailAt.current;
    tailAt.current = { place, stuck: stuck.current, anim: prev?.anim ?? null };
    if (!prev || !live.current || tail.hasAttribute('data-quiet')) return;
    // Where it is drawn right now (it may still be travelling from the last change).
    let drawn = 0;
    if (prev.anim && prev.anim.playState === 'running') {
      drawn = new DOMMatrixReadOnly(getComputedStyle(tail).transform).m42;
      prev.anim.cancel();
    }
    const d = tailGlide(prev, place, stuck.current, drawn);
    if (!d) {
      tailAt.current.anim = null;
      return;
    }
    tailAt.current.anim = play(tail, [{ transform: `translateY(${d}px)` }, { transform: 'translateY(0px)' }], { duration: 240, easing: EASE_OUT });
  }, []);

  // Where the reader left this conversation, until the content is tall enough to go back there
  // (the last turns build a moment after the view mounts).
  const restoreTo = useRef<number | null>(null);
  const restore = useCallback(() => {
    const el = scroller.current;
    const dist = restoreTo.current;
    if (!el || dist === null) return false;
    const max = el.scrollHeight - el.clientHeight;
    if (max < dist + STICK) return false;
    restoreTo.current = null;
    el.scrollTop = max - dist;
    lastTop.current = el.scrollTop;
    glide.current.pos = el.scrollTop;
    setAway(dist > AWAY);
    // Within STICK of its end the view keeps its end: no dissolve over the pane then.
    setNear(!stuck.current && dist > STICK && dist > NEAR);
    return true;
  }, []);

  /**
   * A widget in view that this window draws for the first time (`.gw-box[data-sizing]`, WidgetFrame) has
   * no known height until its frame has drawn it, some hundreds of ms after the conversation is there;
   * kept at its end, the conversation then moved every line above the widget by what it grew (15 to 25 px
   * on the first open of a chat that ends on one, 6 Dec). So an open with such a widget in view keeps its
   * text unseen (`.tl[data-sizing]`, opacity only: a hidden frame is never throttled) until every one of
   * them has its height, or `SIZING_MAX_MS`, its quiet skeleton standing on the open's own waiting clock
   * meanwhile; the first frame that shows the text is its final place. Once per view, at its open: a widget
   * the reader scrolls to later never hides anything. Read after the end was kept (a layout read the pin
   * has made anyway). Returns the cleanup.
   */
  const [sizing, setSizing] = useState(false);
  /** The open's hold as the frames see it; the conversation is quiet (its end kept, no glide) through the frame that ends it. */
  const opening = useMemo(() => openHold(SIZING_MAX_MS), []);
  const holdForWidgets = useCallback((): (() => void) | undefined => {
    const el = scroller.current;
    const inner = content.current;
    const tl = el?.parentElement;
    if (!el || !inner || !tl) return;
    const v = el.getBoundingClientRect();
    const boxes = [...inner.querySelectorAll<HTMLElement>('.gw-box[data-sizing]')].filter((b) => {
      const r = b.getBoundingClientRect();
      return r.bottom > v.top && r.top < v.bottom;
    });
    if (!boxes.length) return;
    tl.setAttribute('data-sizing', '');
    setSizing(true);
    opening.begin(performance.now());
    // Under a change of view the veil keeps its cover over this view meanwhile (veil.ts `veilHold`): the
    // conversation then resolves once, complete. Without one (a start into the chat, reduced motion, a
    // conversation read after its view was shown) the text is unseen behind the skeleton here.
    const unveil = veilHold(el.closest<HTMLElement>('.stage-body'), el);
    let raf = 0;
    let after = 0;
    const release = () => {
      if (!opening.held()) return;
      opening.end();
      tl.removeAttribute('data-sizing');
      setSizing(false);
      unveil();
      // This frame's own observer answers the widget's height with the conversation still quiet: the end is
      // kept and nothing glides (follow.ts `followsByGlide`). From the next frame it follows as ever.
      after = requestAnimationFrame(() => opening.after());
    };
    // In the frame itself, before its layout: the widget's height was committed in a task before it, and
    // the end is kept by this frame's own observer, before the frame is painted.
    const look = () => {
      if (opening.due(boxes, performance.now())) return release();
      raf = requestAnimationFrame(look);
    };
    raf = requestAnimationFrame(look);
    return () => {
      cancelAnimationFrame(raf);
      cancelAnimationFrame(after);
      release();
      cancelAnimationFrame(after);
      opening.after();
    };
  }, [opening]);

  // Land at the end of an existing transcript before the first paint, or where the reader left it.
  useLayoutEffect(() => {
    if (!loaded) return;
    const dist = keptAt.get(sessionId);
    // A conversation with nothing in it yet (a chat being started) has no end to go to: asking for
    // one laid the whole new view out inside the task that mounts it.
    if (dist === undefined) {
      if (!count) return;
      pin();
      return holdForWidgets();
    }
    stuck.current = false;
    restoreTo.current = dist;
    if (restore()) return;
    // The content never grew that tall (it changed meanwhile): the end, as usual.
    const t = window.setTimeout(() => {
      if (restoreTo.current === null) return;
      restoreTo.current = null;
      stuck.current = true;
      pin();
    }, 1500);
    return () => window.clearTimeout(t);
  }, [loaded, pin, holdForWidgets]); // eslint-disable-line react-hooks/exhaustive-deps

  // Leaving the conversation: remember the place when the reader was away from the end.
  useLayoutEffect(() => {
    const el = scroller.current;
    return () => {
      if (!el) return;
      const dist = restoreTo.current ?? el.scrollHeight - el.clientHeight - el.scrollTop;
      if (!stuck.current && dist > STICK) keptAt.set(sessionId, dist);
      else keptAt.delete(sessionId);
    };
  }, [sessionId]);

  // History is laid out without entrance animations; anything arriving after that rises in.
  useEffect(() => {
    if (!loaded) return;
    const t = window.setTimeout(() => (live.current = true), 400);
    return () => window.clearTimeout(t);
  }, [loaded]);

  // Whenever the content or the viewport changes size: stay pinned, or re-evaluate the jump button.
  // Observed from the commit that builds the view (a layout effect), so its first answer comes in the
  // first frame the view is drawn, after that frame's layout and before its paint. A settled turn that
  // skips layout stands in at its remembered height (`contain-intrinsic-size`), and the end the commit
  // pinned was the end of those stand-ins; the frame then lays out the turns in view at their real
  // height. Observed from a passive effect (after the first paint), the first frame of a long answer
  // showed the conversation 1,030 px above its end and the next one jumped there (N23, the tome).
  useLayoutEffect(() => {
    const el = scroller.current;
    const inner = content.current;
    if (!el || !inner) return;
    let pad = -1;
    let wide = el.clientWidth;
    let tall = el.clientHeight;
    // The room above the conversation, below one device pixel, that keeps its end on whole device pixels (follow.ts `endSnap`).
    let snap = roomAbove.current;
    // The newest words and where they stood in the layout at the last change (follow.ts `endFollow`).
    let words: Mark[] = [];
    /**
     * The end is kept, and when the change was at the end (follow.ts `endFollow`) the conversation is
     * drawn where it stood and follows on one spring (stack-glide.ts `followY`): a streamed line or a
     * new block rises into view at the pace the text comes, never a step of 23 to 80 px per line
     * (r01 of the motion track: every new line stepped the conversation up in one frame). The end
     * itself is kept in this frame as before (a ResizeObserver runs after layout and before paint):
     * a follower that scrolled after it on the main thread drew each new line a frame low first and
     * slid it back, and the live line and the newest words bobbed by a line all through a turn. The
     * glide is on the content, by transform, from where everything stood: only the new line itself
     * comes in lower, and it rises. Something at the end that stays in view (the live line while it
     * shows, the conversation's last line) keeps the old rule: the end is kept and nothing glides.
     */
    const keepEndFollowing = (prevWords: Mark[], prevView: { scroll: number; snap: number }) => {
      if (glide.current.raf) return;
      pin();
      let mark = prevWords.find((m) => m.el.isConnected) ?? null;
      // The agent took the waiting steer: its row moved into the turn and glides there from where it
      // stood (User.tsx), so the newest words say nothing of where the change was. The words above it
      // do (the turn before's, else the head of this turn): unchanged, everything grew inside the last
      // turn (the checkpoint it closed, the reply), and the conversation above follows instead of
      // stepping up 69 px in the frame of the take. The row may be the same element or one mounted
      // again in its new place (then the newest words are gone): its glide is found either way.
      // Only when the newest words moved or went: a steer just sent glides onto its row too, below words that stayed.
      const take = takeGlideIn(inner);
      let held: Animation | null = null;
      if (take) {
        const newest = prevWords[0];
        const stayed = newest?.el.isConnected && !take.row.contains(newest.el) && Math.abs(layoutTop(newest.el, inner) - newest.at) <= 2;
        if (!stayed) {
          held = take.anim;
          mark = prevWords.slice(1).find((m) => m.el.isConnected && !take.row.contains(m.el)) ?? null;
        }
      }
      const now = mark ? placeOf(mark.el, inner) : null;
      const d = endFollow(endMoved(el.scrollTop, snap, prevView), mark?.at ?? null, now?.at ?? null, el.clientHeight, !!mark?.exact && !!now?.exact);
      const stands = d ? standsAtEnd(inner) : null;
      if (stands !== 'tail' && followsByGlide({ d, live: live.current, working: working.current, opening: opening.quiet(), reduced: reducedMotion() }) && !heldLive(inner, el)) {
        // The live line keeps its place on screen while what grew above it rises (r02: the conversation
        // stepped up by the new lines in one frame, or the line was carried down 23 px and rose again).
        // It is held by the follow's own path the other way, on its row's ink (timeline.css
        // `[data-riding]`), so what rises comes out from under it. Where the change is taller than the row,
        // only the row's height is taken back: whatever rises stays covered by the row all the way, and
        // the line comes down by the rest and rises with it.
        const hold = stands ? { el: stands, share: Math.min(1, stands.offsetHeight / Math.abs(d)) } : undefined;
        // At a take the card's own glide holds the eye where it stood and the reply under it has only just
        // come: the follow is not cut to the room and leaves from rest, from the frame that first shows it,
        // as the card's glide does (one clock for both). Cut (r03), the conversation above stepped by the
        // cut in the frame of the take (4 to 36 px) and the card with it; on this frame's clock it stepped
        // by what it ran before the take's frame reached the screen (29 to 45 px in films).
        const limit = held ? undefined : followRoom(el, inner, words[0]?.el) ?? undefined;
        const at = frameTime();
        const drawn = drawnY(inner, at);
        const made = followY(inner, d, at, endStiffness, limit, hold, !!held);
        // The row's own glide starts where the eye saw it: the conversation now draws it lower by what the
        // follow really moved it (not `d`: a start cut or carried on moves it by another amount; none made, none).
        if (held && made) shiftGlide(held, -(drawnY(inner, at) - drawn));
      }
    };
    const ro = new ResizeObserver(() => {
      // The view itself got another width (the window resized, the side panel moving): every line
      // wraps again and the end moves by hundreds of pixels per frame. Gliding after it left the
      // reader looking at some earlier part of the conversation until the resize stopped: the end
      // is kept exactly instead. So for another height: the scroll moves by it while the newest words
      // stay where they are in the layout, which reads as growth at the end, and the conversation
      // lagged behind the window's edge on a spring.
      const w = el.clientWidth;
      const h = el.clientHeight;
      const resized = w !== wide || h !== tall;
      wide = w;
      tall = h;
      // The dock got lower (a permission or question card left): the end padding shrinks with it
      // and the browser clamps the scroll position, so the whole conversation used to drop by the
      // card's height in one frame. It glides down instead: the drop is undone by a transform that
      // runs out on the compositor. The live line, held at the top of the view while the card was
      // there, stays put until its own place reaches it.
      const padNow = parseFloat(getComputedStyle(inner).paddingBottom) || 0;
      const less = pad - padNow;
      const taller = pad >= 0 && less < -0.5;
      const fell = lastTop.current - el.scrollTop;
      // The dock's own glide took this change (below): the end is not followed again for it.
      let docked = false;
      // The queue tray is what changed the dock (QueueTray `cueTrayMoved`): the conversation's end takes the
      // tray's curve and clock, the rise's (and waits for the page only with a change made by hand, as the tray does).
      const byTray = pad >= 0 && Math.abs(less) > 0.5 && takeTrayMoved(chat.current);
      if (pad >= 0 && less > 24) {
        // A prompt card left (cued by the prompts): the page is busy for some 100 ms right now (the
        // card's copy is drawn, the bridge's answer brings the working line and the step), and a glide
        // on the compositor that starts into that loses its first, fastest frames: the conversation
        // stood 58 px above its end in one frame and 5 px above it in the next. It waits, drawn where
        // it stood, until frames come on time again (`glideY` with `hold`). A queue row the person took
        // out (removed, taken back to edit, the tray folding) cues the same (QueueTray `takeByHand`):
        // the tray, its copy, the strips and the conversation's end then wait on one gate and keep one
        // clock (stack-glide.ts `together`).
        const byCard = takeCardLeft();
        if (fell > 8 && stuck.current && live.current) {
          const d = Math.min(less, fell);
          const head = inner.querySelector<HTMLElement>('.tl-work[data-live]');
          const headTop = head?.getBoundingClientRect().top ?? 0;
          const held = head ? el.getBoundingClientRect().top + (parseFloat(getComputedStyle(head).top) || 0) : 0;
          // A glide of the dock still under way (a card came and was answered at once) carries on from where it stands.
          const fresh = Math.abs(drawnY(inner)) < 0.5;
          // The dock's clock for the way the conversation comes down (a short one that does not fill the view
          // comes less than the dock lost, on its own short clock); where it fills the view that is the dock's
          // change, so the queue tray's copy folding by the same keeps the same time (QueueTray `foldTray`).
          const ms = byTray ? riseMs(d) : glideMs(d);
          docked = true;
          glideY(inner, -d, undefined, {
            hold: byCard,
            ms,
            ease: byTray ? RISE : undefined,
            beside: () => {
              if (!head || !fresh || headTop - d >= held - 0.5) return [];
              const reach = Math.min(1, Math.max(0, 1 - (headTop - held) / d));
              const hold = play(head, [{ translate: `0 ${held - headTop + d}px`, offset: 0 }, { translate: '0 0', offset: reach }, { translate: '0 0', offset: 1 }], { duration: ms, easing: byTray ? RISE.css : DOCK_GLIDE_EASE });
              // Held by a transform, not by the layout: it keeps the ground it has while stuck, so the
              // lines coming down pass under it.
              if (hold) {
                head.setAttribute('data-held', '');
                const free = () => head.removeAttribute('data-held');
                hold.finished.then(free, free);
              }
              return [hold];
            },
          });
        }
      }
      pad = padNow;
      // Kept at the end, the end stands on whole device pixels: read here, after the layout and before
      // paint, and written as a margin above the conversation (no inherited property: nothing below
      // restyles; not part of the observed box: no second round). A conversation shorter than the view
      // has no scroll to round: it starts at the top as it is.
      if (stuck.current) {
        const z = uiZoom();
        const scrolls = el.scrollHeight - el.clientHeight > 1;
        const k = (window.devicePixelRatio || 1) * z;
        const e = scrolls ? endSnap(inner.getBoundingClientRect().height / z - padNow, k, snap) : 0;
        if (Math.abs(e - snap) > 1e-6) {
          snap = roomAbove.current = e;
          // In whole layout units, as the browser cuts it (follow.ts `snapStyle`): `snap` is then what it laid out.
          inner.style.marginTop = snapStyle(e, k);
        }
      }
      room.current = el.scrollHeight - el.clientHeight - el.scrollTop;
      glideTail();
      const prevWords = words;
      const prevView = wordsView.current;
      words = stuck.current ? newestWords(inner) : [];
      // Read once this change is done: the scroll it drew the newest words with (below).
      const viewed = () => (wordsView.current = { scroll: el.scrollTop, snap });
      if (restoreTo.current !== null && restore()) return void viewed();
      if (stuck.current) {
        if (resized) pin();
        // The dock got taller (a permission card, a question, the queue tray came): the conversation
        // travels up with it instead of stepping by the card's height.
        else if (taller && -less > 24 && live.current && !glide.current.raf && !heldLive(inner, el)) {
          // By a whole card or the queue tray: the end is kept in this frame and the conversation is
          // drawn where it stood, gliding up on the dock's clock (the tray and the strips glide on
          // the same, composer/stack-glide.ts). A scroll glide on the main thread stepped under load.
          const top = el.scrollTop;
          pin();
          const moved = el.scrollTop - top;
          // From where the conversation is drawn: a glide that still waits or runs (the card before was
          // just answered) is taken into this one, never played over it.
          if (moved > 0.5) pinAfter(glideY(inner, moved, undefined, byTray ? { ms: riseMs(moved), ease: RISE } : { ms: glideMs(moved) }));
        } else if (taller) follow();
        else if (standInRising(chat.current) && live.current && !glide.current.raf && !reducedMotion() && standInBelow(inner, prevWords)) {
          // A sent message's card was laid out at the end (stand-in.ts): the end is kept in this frame
          // and the conversation is drawn where it stood, gliding up on the dock's clock, so the last
          // lines make room at the key instead of stepping up by the card and its line in one frame.
          // The card's own arrival is the send's (composer/flight.ts lands where the row will rest:
          // `targetAt` takes the glide still to come off). Only this chat's card, in this conversation,
          // and only growth below the words that were newest: turns built above at their real height
          // in the same moment (a send right after a long chat opened) keep the end as before, never
          // a drop by the difference and a glide back.
          const top = el.scrollTop;
          pin();
          const moved = el.scrollTop - top;
          if (moved > 0.5) {
            standInRose();
            // On the rise's own curve and clock (stack-glide.ts `RISE`, `riseMs`): no frame moves the
            // conversation by more than about 12 px, where the dock's curve took the 121 px of a one-line
            // message at 26 to 66 px between two presented frames. The send's line waits for it: it
            // reaches the card's place once the last lines are out of it (composer/flight.ts `riseWait`).
            if (moved <= el.clientHeight) pinAfter(glideY(inner, moved, undefined, { ms: riseMs(moved), ease: RISE }));
          }
        } else if (docked) {
          // The conversation comes down with the dock (held with it when a card or a queue row left by
          // hand). Followed again here, the same fall was counted twice: the follow took the dock's
          // glide over from where it stood plus the fall once more (a queue row of 28 px came down 56,
          // at once and on a spring of its own while the tray still waited for the page).
          pin();
        } else keepEndFollowing(prevWords, prevView);
      } else {
        const off = el.scrollHeight - el.scrollTop - el.clientHeight;
        setAway(off > AWAY);
        setNear(off > NEAR);
      }
      viewed();
    });
    // Border box: the end padding follows the dock's height and must re-pin too.
    ro.observe(inner, { box: 'border-box' });
    ro.observe(el);
    return () => ro.disconnect();
  }, [follow, glideTail, pin, pinAfter, restore, opening]);

  // Only the reader lets go of the end. Layout moving the scroll position (rows above built
  // or settling to their real height, scroll anchoring, the dock resizing) never does.
  const intent = useRef(0);
  const dragging = useRef(false);
  /** When a widget's frame last told of a wheel over it (ms; `onFrameWheel`), and the last time the view was pinned back as pulled up by layout. */
  const frameWheeled = useRef(0);
  const pulled = useRef<{ at: number; by: number } | null>(null);
  /** When "Jump to latest" last sent the view to the end (ms): it travels there in sight. */
  const jumped = useRef(0);
  /** The scroller's height and view at the last scroll event (`onScroll`: whether anything was laid out since). */
  const seen = useRef<ScrollShape>({ h: 0, c: 0, content: 0 });
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const mark = () => (intent.current = performance.now());
    // The reader's own signs give up a reading place still to be restored, here, where they are heard: its
    // timer must not take the view to the end after that. A scroll never does (`onScroll`): while the place
    // waits, the content grows and scrolls by itself.
    const moved = () => {
      mark();
      restoreTo.current = null;
    };
    // Scrolling up with the wheel lets go at once, before the scroll event arrives. Nothing here
    // reads the layout or writes to the page: a wheel arrives every few ms during a flick, and a
    // style change on the conversation's root here (it once switched hover off while scrolling)
    // restyled every row twice per gesture, forced at once by the next read. The browser itself
    // leaves hover alone while a scroll runs.
    const onWheel = (e: WheelEvent) => {
      mark();
      // Widget frames let the wheel through while it scrolls (genui/frames.ts).
      readerScrolls();
      restoreTo.current = null;
      if (e.deltaY < 0 && room.current > 1) stuck.current = false;
    };
    const onKey = (e: KeyboardEvent) => {
      if (/^(Arrow(Up|Down)|Page(Up|Down)|Home|End| )$/.test(e.key)) moved();
    };
    const down = (e: PointerEvent) => {
      dragging.current = true;
      mark();
      // The scroll bar (the scroller itself, past its content's width): the reader moves the view.
      if (e.target === el && e.offsetX >= el.clientWidth) restoreTo.current = null;
    };
    // A wheel over a widget's frame in this conversation: the frame heard it and says so (genui/host.ts); the
    // conversation scrolls by it and hears no wheel of its own. It counts as the reader's for the scroll that
    // follows; the frames keep the pointer until that scroll comes (a widget's own scroller may have taken it).
    const offFrameWheel = onFrameWheel((frame, dir) => {
      if (!el.contains(frame)) return;
      const now = performance.now();
      const { undo } = frameWheel(dir, now, stuck.current ? pulled.current : null);
      intent.current = frameWheeled.current = now;
      pulled.current = null;
      if (!undo) return;
      // The scroll was here before the word and was pinned back as layout's: the reader's step, again.
      stuck.current = false;
      el.scrollTop -= undo;
      lastTop.current = wordsView.current.scroll = el.scrollTop;
      readerScrolls();
    });
    const up = () => (dragging.current = false);
    // Opening something (a turn's steps, a step's details) grows the content under the pointer:
    // the reader is reading there, so the view stays where it is instead of following the end.
    const onClick = (e: MouseEvent) => {
      const t = (e.target as HTMLElement | null)?.closest('[aria-expanded="false"]');
      if (t && el.contains(t) && el.scrollHeight - el.clientHeight - el.scrollTop <= STICK) stuck.current = false;
    };
    el.addEventListener('click', onClick, true);
    el.addEventListener('wheel', onWheel, { passive: true });
    el.addEventListener('touchmove', moved, { passive: true });
    el.addEventListener('keydown', onKey);
    el.addEventListener('pointerdown', down);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => {
      offFrameWheel();
      window.removeEventListener('pointercancel', up);
      el.removeEventListener('click', onClick, true);
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('touchmove', moved);
      el.removeEventListener('keydown', onKey);
      el.removeEventListener('pointerdown', down);
      window.removeEventListener('pointerup', up);
    };
  }, []);

  /** The map moves the view (a jump, a scrub, the wheel over it): as the reader would, it lets go of the end. */
  const hold = useCallback(() => {
    intent.current = performance.now();
    restoreTo.current = null;
    stuck.current = false;
    cancelAnimationFrame(glide.current.raf);
    glide.current.raf = 0;
    glide.current.v = 0;
  }, []);

  const onScroll = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    const top = el.scrollTop;
    const dist = el.scrollHeight - top - el.clientHeight;
    const now = performance.now();
    const byReader = dragging.current || now - intent.current < INTENT_MS;
    // Laid out since the last scroll: the scroller's height or view changed, or the conversation's own height
    // by any fraction (follow.ts `laidOutSince`, `unheardReader`). Read after `top`: the layout is clean.
    const shape = { h: el.scrollHeight, c: el.clientHeight, content: content.current?.getBoundingClientRect().height ?? 0 };
    const laidOut = laidOutSince(seen.current, shape);
    seen.current = shape;
    // The reader's though no wheel was heard here: a scroll up that no layout can have made.
    const fromFrame = unheardReader({ heard: byReader, laidOut, top, lastTop: lastTop.current });
    // A reading place still to be restored waits for the content, which grows and scrolls by itself
    // meanwhile: no scroll gives it up. The reader's own signs do, where they are heard (the wheel, the keys,
    // a touch, the scroll bar); a wheel over a widget's frame is heard only as its word and this scroll.
    if (restoreTo.current !== null) {
      if (now - frameWheeled.current >= INTENT_MS) return;
      restoreTo.current = null;
    }
    // Travelled in sight, with no layout behind it: not growth to follow at the next change (`wordsView`).
    if (travelledInSight({ byReader: byReader || now - jumped.current < 1000, laidOut })) wordsView.current.scroll = top;
    room.current = dist;
    scrolled.current = performance.now();
    // A scroll the reader made (also one a wheel over a widget handed on to the conversation), not
    // the view following the end: widget frames let the pointer through until it rests.
    if (byReader || fromFrame || !stuck.current) readerScrolls();
    if (top < lastTop.current - 1 && dist > 1) {
      if (byReader || fromFrame) {
        stuck.current = false;
        // The rest of the gesture is the reader's too (the frames let it through from now on).
        if (fromFrame) intent.current = performance.now();
      } else if (stuck.current) {
        // Pulled up by layout while following the end: go straight back. (Should a widget's frame say within
        // a moment that it was a wheel over it, the step is the reader's and is made again: `frameWheel`.)
        pulled.current = { at: now, by: lastTop.current - top };
        pin();
        return;
      }
    } else if (dist <= STICK && top >= lastTop.current) stuck.current = true;
    lastTop.current = top;
    setAway(!stuck.current && dist > AWAY);
    setNear(!stuck.current && dist > NEAR);
  }, [pin]);

  // A plain passive listener: a scroll event arrives every frame of a scroll, and React's synthetic
  // dispatch for it cost more than the handler itself.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, [onScroll]);

  const jump = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    stuck.current = true;
    setAway(false);
    setNear(false);
    lastTop.current = el.scrollTop;
    // The view travels there in sight (`wordsView`).
    jumped.current = performance.now();
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, []);

  // Sending a message always returns to the end.
  const count = roots.length;
  const lastId = roots[count - 1];
  // Each message is followed once: the agent taking a steer moves it to the end again (window-F4).
  const followsSend = useMemo(() => sendFollower(), [sessionId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!lastId) return;
    const item = useStore.getState().data[sessionId]?.items[lastId];
    // A notification Claude Code writes into the chat is not a send: a reader scrolled up stays put.
    if (followsSend(lastId, item, item?.type === 'user' && !!syntheticOf(item)) && live.current) {
      // The view travels to the message: it rises from behind the composer as the scroll catches up.
      // From the end that is the follower (the send's own lift hands over to it, composer/flight.ts);
      // from a reader's place further up, the dock's glide (`travelFromAway`).
      const away = !stuck.current;
      stuck.current = true;
      setAway(false);
      setNear(false);
      // From the end too (a steer into a running turn: its card is laid out at the end, the view kept
      // there): the scroll is at the end in this frame and the conversation rises by translate on the
      // rise's curve, as for a message sent at rest. The follower wrote those 83 px as scroll on the main
      // thread, in whole pixels, and was still at it when the card's copy handed over to its row.
      if (!travelFromAway(!away)) follow();
    }
  }, [lastId, sessionId, follow, travelFromAway, followsSend]);

  // Revealing an older item (TurnList builds and scrolls to it) lets go of the end first,
  // or the growth above would pin the view straight back down.
  useEffect(() => {
    const onReveal = (e: Event) => {
      if ((e as CustomEvent<RevealDetail>).detail?.sessionId !== sessionId) return;
      stuck.current = false;
    };
    window.addEventListener(REVEAL_EVENT, onReveal);
    return () => window.removeEventListener(REVEAL_EVENT, onReveal);
  }, [sessionId]);

  // Esc stops the turn, unless something else (a menu, a dialog, a field with its own Esc) wants the key.
  // Not in a view on its way out: while the veil closes over a change of chat both conversations
  // stand in the page, and one Escape would stop the turn of the chat just left too.
  // Nor in a view built ahead of its click (app/ahead.ts), which is in the page and not on screen.
  const present = useIsPresent();
  const ahead = useAhead();
  useEffect(() => {
    if (!busy || !present || ahead) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || e.repeat) return;
      if (document.querySelector('[data-radix-popper-content-wrapper], [role="dialog"], [role="menu"], [role="listbox"]')) return;
      void interrupt(sessionId);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, present, ahead, sessionId]);

  // A chat whose first message waits for spare quota (or a reset) is not empty: the strip above the composer says when it starts.
  const waiting = useStore((s) => !!s.sessions[sessionId]?.spare);
  // A message on its way stands at the end already (stand-in.ts): the chat is not empty.
  const standing = useStandIns().some((x) => x.session === sessionId);
  const empty = loaded && count === 0 && !waiting && !standing;
  // Not in the window yet and still being read: its skeleton (a read that failed says so above it, SessionView).
  const reading = useStore((s) => !s.data[sessionId]?.loaded && !s.data[sessionId]?.historyFailed);

  // The empty stage under a short conversation, for the ground's bloom (session/void.ts): observers only.
  useTellVoid(sessionId, scroller, content, loaded && !ahead);

  // The fades end on whole lines at rest (whole-edges.ts): never while the view follows a turn that streams.
  const tl = useRef<HTMLDivElement>(null);
  const covers = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const t = tl.current;
    const el = scroller.current;
    const c = covers.current;
    if (!t || !el || !c || !loaded) return;
    return wholeEdges(t, el, c, () => {
      const status = useStore.getState().sessions[sessionId]?.status;
      return !(stuck.current && (status === 'running' || status === 'starting'));
    });
  }, [loaded, sessionId]);

  return (
    <TimelineCtx.Provider value={ctx}>
      {/* Away from the end the conversation sinks into ink above the dock (`.tl[data-away]::after`, a layer of the timeline's own that fades by a transition: an element with an animation of its own there sent every wheel step to the main thread). */}
      <div className="tl" ref={tl} data-away={away || undefined} data-near={(near && !away) || undefined}>
        {sizing && (
          <div className="tl-sizing" aria-hidden>
            <Reading sessionId={sessionId} stall={false} />
          </div>
        )}
        <div className="tl-scroll scroll" ref={scroller} tabIndex={-1}>
          <div className="tl-content" ref={content} data-empty={empty || undefined}>
            {empty ? <p className="tl-empty">Send a message to start.</p> : loaded ? <TurnList ids={roots} /> : reading && <Reading sessionId={sessionId} />}
            {loaded && <StandInCards sessionId={sessionId} />}
          </div>
        </div>
        {/* The whole-line covers (whole-edges.ts): two pseudo-elements of a box with no layout of its own. */}
        <div className="tl-covers" ref={covers} aria-hidden />
        {!NO_NAV && mapped && whole && !ahead && <Navigator key={sessionId} sessionId={sessionId} feed={feed} scroller={scroller} content={content} hold={hold} />}
        {/* "Jump to latest": the pill of glass is drawn and takes no pointer; the button is a plain box of the
            pill's size laid over it that paints nothing. The glass (a layer of its own, its blur, its shadow
            reaching past it) as the hit target sent every wheel step over and round it to the main thread.
            Both stand in one box of no layout of its own (`display: contents`), which the button names as the
            scope of its icon (icons/animated/play.ts), so the arrow on the glass answers the button. The
            button holds the icon's room with an empty box, so only the arrow that shows moves. */}
        <div className="tl-jump-pair">
          {away && (
            <button type="button" className="tl-jump tl-jump-hit" onClick={jump} aria-label="Jump to latest" data-ai-scope=".tl-jump-pair">
              <i className="tl-jump-room" />
              <span>Jump to latest</span>
            </button>
          )}
          <AnimatePresence>
            {away && (
              <motion.div
                key="jump"
                className="tl-jump tl-jump-glass glass"
                aria-hidden
                initial={{ opacity: 0, y: 8, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 6, scale: 0.97 }}
                transition={{ type: 'spring', stiffness: 460, damping: 34 }}
              >
                <Icon name="arrow-down" size={13} />
                Jump to latest
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </TimelineCtx.Provider>
  );
}
