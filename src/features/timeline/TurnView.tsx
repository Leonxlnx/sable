import { emptyIndex } from '@/state/revision';
import { cloneElement, memo, startTransition, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement, type ReactNode, type RefObject } from 'react';
import type { NoticeItem, ThinkingItem, TimelineItem, ToolItem } from '@shared/protocol';
import { hasWork } from '@shared/work-label';
import { Tiles } from '@/art/Logo';
import { standInLineRecent, useStandIns } from './stand-in';
import { Collapse } from '@/components/Collapse';
import { Sweep, sweepOf } from '@/components/Sweep';
import { Icon } from '@/icons';
import { plural } from '@/lib/format';
import { play, reducedMotion } from '@/lib/motion';
import { glideMs, glideY } from '@/features/composer/stack-glide';
import { sendMessage, showRailTab } from '@/state/actions';
import { useStore, type Store } from '@/state/store';
import { useFresh, useItem, useTimeline } from './ctx';
import { foldKey, setFold, useFold } from './fold';
import { ItemList, ItemRow, estimate } from './items';
import { REVEAL_EVENT, rootOf, type RevealDetail } from './reveal';
import { foldedTurn } from './changes';
import { Tail } from './Tail';
import { TurnFoot } from './Turn';
import { checkpointStart, earlyWords, liveBelowCards, runSpan, shapeIndex, startingTurn, turnsIndex, type Group, type Segment, type StepsChunk, type TurnGroup } from './turns';
import { stabilize, type Kept } from './stabilize';
import { leadTitle } from './lead-in';
import { groupHeight } from './nav-model';
import { forgetLists, holdList, keptAt, listFor, rememberTurnSize, tailStart, TAIL, turnSizes, VIEWS } from './build-window';
import { stallAt } from './stall';
import { stepNoun, thoughtFor } from '@shared/step-word';
import { ROOM_GLIDE_EASE, ROOM_GLIDE_MS, ROOM_WAIT_MAX_MS, SWAP_CROSS_MS, crossFrom, roomWait, swapsAtOnce } from './live-title';
import { easeOf, standsAt } from '../composer/glide-from';
import { shortDuration, thinkingHeadline, useHeld, useTick } from './util';
import { startGather } from './gather';

/** How many more groups each step up builds (what an open builds: `build-window.ts`). */
const CHUNK = 8;
/**
 * Older groups built ahead of the reader in idle moments, a few at a time, up to this many beyond
 * the tail: scrolling up finds them built instead of building a chunk under a moving scroll.
 */
const AHEAD = 56;
const IDLE_CHUNK = 2;
/** How long the view must have been still before building ahead (ms). */
const STILL_MS = 400;
/**
 * A message far up that is asked for (a jump from the map, a find, Alt+Up) is built with a few
 * groups before it and more after it (what the view shows under it), as a run of its own, instead
 * of every turn from it down to the newest: a second spacer stands for the groups between, built
 * as the reader scrolls toward them.
 */
const BEFORE = 6;
const AFTER = 6;
/** A message this close to what is built already (groups) joins it instead. */
const REACH = 16;
/** How far beyond the view the spacers start building (px). */
const MARGIN = 1500;
/**
 * Scrolling up fast, the spacer starts building as far ahead as the scroll travels in this long
 * (ms), when that is further than `MARGIN`: at 36,000 px/s, 1,500 px is two frames, less than a
 * long turn takes to build, and the reader saw the spacer's empty band for 200 ms.
 */
const LOOK_AHEAD_MS = 600;
/** After an open, how long the build ahead waits at most for the veil to have gone (ms). */
const AFTER_REVEAL_MS = 1500;

interface BuiltState {
  /** Groups before this one are not built (null: not decided yet, the newest that fill a few views are: `build-window.ts`). */
  hidden: number | null;
  /** A run built on its own around a message far up: groups [from, to), short of `hidden`. */
  win: { from: number; to: number } | null;
}

/** A run that has reached the newest turns joins them. */
function settle(b: BuiltState): BuiltState {
  if (b.win && b.hidden !== null && b.win.to >= b.hidden) return { hidden: Math.min(b.hidden, b.win.from), win: null };
  return b;
}

/**
 * The estimated height of groups [from, to), as their spacer stands for them. A turn's estimate is
 * kept by its object in `known` (a turn that changes is a new object; a single item is read each
 * time, as a widget's height arrives later), so moving the spacer's edge by one group, as the
 * build after an open does once per task, no longer reads every turn of a long chat again.
 */
function spanHeight(groups: readonly Group[], from: number, to: number, sessionId: string, known?: WeakMap<object, number>): number {
  if (from >= to) return 0;
  const items = useStore.getState().data[sessionId]?.items ?? emptyIndex;
  let h = 0;
  for (let i = from; i < to; i++) {
    const g = groups[i];
    const size = turnSizes.get(`${sessionId}|${g.key}`);
    if (size !== undefined) {
      h += size;
      continue;
    }
    let e = g.kind === 'turn' ? known?.get(g) : undefined;
    if (e === undefined) {
      e = groupHeight(g, items, estimate);
      if (g.kind === 'turn') known?.set(g, e);
    }
    h += e;
  }
  return h;
}

/** Drops the kept lists of chats the window no longer holds (`build-window.ts` `forgetLists`). */
useStore.subscribe((s, prev) => {
  if (s.data !== prev.data) forgetLists((id) => !!s.data[id]?.loaded);
});

/**
 * The conversation as turns: each message, one quiet line for the work behind it (its checkpoints
 * while the turn runs), and the answer. A long transcript opens with only its last turns built; the ones above wait
 * behind a spacer of about their height and are built a few at a time as the reader scrolls up.
 * A message far up that is asked for is built with a few turns around it, as a run of its own (see
 * `BEFORE`, `AFTER`), so a jump there never builds the whole conversation at once.
 */
export const TurnList = memo(function TurnList({ ids }: { ids: string[] }) {
  const { sessionId, scrolled, nav } = useTimeline();
  // What this chat's list worked out the last time it was on screen (build-window.ts `listFor`):
  // the shape index, the grouping and the stable turns, so a switch back reads nothing again.
  const keep = useMemo(() => listFor(sessionId, () => ({ shapes: shapeIndex(), grouping: turnsIndex(), cache: new Map<string, unknown>(), kept: new WeakMap<TurnGroup, Kept>(), heights: new WeakMap<object, number>() })), [sessionId]);
  useEffect(() => holdList(keep), [keep]);
  // One character per root item (see `turns.ts`), following the items write by write: a streamed
  // word re-reads the item it grew, not every root.
  const shapes = keep.shapes;
  const shape = useStore(useMemo(() => (s: Store) => shapes(s.data[sessionId], ids), [shapes, sessionId, ids]));
  const busy = useStore((s) => {
    const st = s.sessions[sessionId]?.status;
    return st === 'running' || st === 'starting' || st === 'awaiting';
  });
  // The grouping, regrouping only from the last message the timeline has not changed before (a new
  // step regroups the running turn, not the conversation), and the turns it kept.
  const { grouping, cache, heights } = keep;
  const kept = keep.kept as WeakMap<TurnGroup, Kept>;
  const layout = useMemo(() => {
    // The turn a check belongs to never changes, so reading it here (once per shape) is enough.
    const items = useStore.getState().data[sessionId]?.items;
    const checkOf = (id: string) => (items?.[id] as ToolItem | undefined)?.check?.turn;
    return stabilize(startingTurn(grouping(ids, shape, busy, checkOf), ids, shape, busy), cache, kept);
  }, [grouping, cache, kept, ids, shape, busy, sessionId]);
  const groups = layout.groups;
  const running = busy && groups.some((g) => g.kind === 'turn' && g.state === 'running');
  // A sent message's stand-in stands at the end with its own live line (StandIn.tsx): the conversation's
  // last line would say the same above it. From home it stood there for the first frames, "Starting"
  // over the card, and the card stood 32 px lower until it went.
  const standing = useStandIns().some((x) => x.session === sessionId);

  const [built, setBuilt] = useState<BuiltState>({ hidden: null, win: null });
  // React retries this render before committing. Newly arrived groups belong
  // above both built ranges, including a separate window around a jump.
  const [previousFirst, setPreviousFirst] = useState(groups[0]?.key);
  const builtAnchor = useRef<{ key: string; at: number } | null>(null);
  if (groups[0]?.key !== previousFirst) {
    setPreviousFirst(groups[0]?.key);
    const anchor = builtAnchor.current;
    const shift = anchor ? groups.findIndex(g => g.key === anchor.key) - anchor.at : 0;
    if (shift > 0 && built.hidden !== null) setBuilt({ hidden: built.hidden + shift,
      win: built.win && { from: built.win.from + shift, to: built.win.to + shift } });
  }
  const size = useRef(groups.length);
  size.current = groups.length;
  // Until it is decided (the first commit with groups), the newest groups that fill a few views by
  // their estimated height, and reach a kept reading place (build-window.ts).
  const first = useRef(0);
  if (built.hidden === null) {
    const items = useStore.getState().data[sessionId]?.items ?? emptyIndex;
    const view = typeof window === 'undefined' ? 900 : window.innerHeight;
    const from = Math.max(0, groups.length - TAIL);
    const heights = groups.slice(from).map((g) => turnSizes.get(`${sessionId}|${g.key}`) ?? groupHeight(g, items, estimate));
    first.current = from + tailStart(heights, VIEWS * view, (keptAt.get(sessionId) ?? 0) + view);
  }
  /** A state's first built group of the newest turns: decided, and within the groups there are. */
  const hiddenOf = (b: BuiltState) => Math.min(size.current, b.hidden ?? first.current);
  const hidden = hiddenOf(built);
  useLayoutEffect(() => {
    builtAnchor.current = groups[hidden] ? { key: groups[hidden].key, at: hidden } : null;
  }, [groups, hidden]);
  const win = built.win && built.win.from < built.win.to ? built.win : null;
  // Groups before `lead` wait behind the first spacer, groups [gapFrom, hidden) behind the second
  // (between a run built around a message far up and the newest turns); the rest are built.
  const lead = win ? Math.min(win.from, hidden) : hidden;
  const gapFrom = win && win.to < hidden ? win.to : hidden;
  useEffect(() => {
    if (built.hidden === null) {
      if (groups.length) setBuilt((b) => (b.hidden === null ? { ...b, hidden } : b));
    }
    // A run that has reached the newest turns joins them.
    else if (built.win && built.win.to >= hidden) setBuilt((b) => (b.win ? { hidden: Math.min(hiddenOf(b), b.win.from), win: null } : b));
  }, [built, groups.length, hidden]); // eslint-disable-line react-hooks/exhaustive-deps

  // The conversation's map follows what is built (after the commit, so it can measure it).
  useEffect(() => {
    nav?.set({ groups, built: { lead, gapFrom, hidden } });
  }, [nav, groups, lead, gapFrom, hidden]);

  const spacer = useRef<HTMLDivElement>(null);
  const spacerHeight = useMemo(() => spanHeight(groups, 0, lead, sessionId, heights), [lead, groups, sessionId, heights]);
  const gap = useRef<HTMLDivElement>(null);
  const gapHeight = useMemo(() => spanHeight(groups, gapFrom, hidden, sessionId, heights), [gapFrom, hidden, groups, sessionId, heights]);

  useEffect(() => {
    const el = spacer.current;
    if (!el || !lead) return;
    // Interruptible: a chunk built under a moving scroll yields to its frames. Above a run built
    // around a message, the run grows up; otherwise the newest turns do.
    const io = new IntersectionObserver(
      (entries) =>
        entries[0]?.isIntersecting &&
        startTransition(() =>
          setBuilt((b) => {
            const h = hiddenOf(b);
            if (b.win && b.win.to < h) return { hidden: h, win: { ...b.win, from: Math.max(0, b.win.from - CHUNK) } };
            return { hidden: Math.max(0, (b.win ? Math.min(b.win.from, h) : h) - CHUNK), win: null };
          }),
        ),
      { root: el.closest('.tl-scroll'), rootMargin: `${MARGIN}px 0px` },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [lead, hidden]);

  // The second spacer: coming down from the run above it, the run grows down; coming up from the
  // newest turns (or dropped into its middle), the newest turns grow up, as under the first one.
  useEffect(() => {
    const el = gap.current;
    if (!el || gapFrom >= hidden) return;
    const io = new IntersectionObserver(
      (entries) => {
        const e = entries[0];
        if (!e?.isIntersecting) return;
        const down = e.rootBounds ? e.boundingClientRect.top > e.rootBounds.top + MARGIN : false;
        startTransition(() =>
          setBuilt((b) => {
            const h = hiddenOf(b);
            if (!b.win || b.win.to >= h) return b;
            // What is left between them is short: all of it.
            if (h - b.win.to <= CHUNK) return { hidden: b.win.from, win: null };
            return down ? { hidden: h, win: { ...b.win, to: b.win.to + CHUNK } } : { hidden: h - CHUNK, win: b.win };
          }),
        );
      },
      { root: el.closest('.tl-scroll'), rootMargin: `${MARGIN}px 0px` },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [gapFrom, hidden]);

  // Scrolling up fast: the spacer builds as far ahead as the scroll goes in `LOOK_AHEAD_MS`, not
  // only within `MARGIN` (the observer above). Read in the scroll's own events, upward only.
  useEffect(() => {
    const el = spacer.current;
    const sc = el?.closest<HTMLElement>('.tl-scroll');
    if (!el || !sc || !lead) return;
    // Where the scroll stood is first read in the first scroll event (it has a speed from the second
    // on): read here, in the effect, it forced a style and layout of the whole conversation in every
    // commit that built a group (one per task after an open: some 20 ms each in the packaged app),
    // instead of leaving it to the frame.
    let at = 0;
    let was = 0;
    let asked = false;
    const onScroll = () => {
      const now = performance.now();
      const st = sc.scrollTop;
      const speed = at && st < was ? (was - st) / Math.max(1, now - at) : 0;
      at = now;
      was = st;
      const reach = speed * LOOK_AHEAD_MS;
      if (asked || reach <= MARGIN) return;
      if (el.getBoundingClientRect().bottom < sc.getBoundingClientRect().top - reach) return;
      asked = true;
      startTransition(() =>
        setBuilt((b) => {
          const h = hiddenOf(b);
          if (b.win && b.win.to < h) return { hidden: h, win: { ...b.win, from: Math.max(0, b.win.from - CHUNK) } };
          return { hidden: Math.max(0, (b.win ? Math.min(b.win.from, h) : h) - CHUNK), win: null };
        }),
      );
    };
    sc.addEventListener('scroll', onScroll, { passive: true });
    return () => sc.removeEventListener('scroll', onScroll);
  }, [lead, hidden]); // eslint-disable-line react-hooks/exhaustive-deps

  // Once the open's veil has gone, the older groups are built at once, nearest first, one group per
  // task after a frame (a transition, so React yields inside a long one between its blocks; off
  // screen a settled turn skips style, layout and paint), whether or not the view moves: a flick up
  // right after the open found the newest turns built and the rest behind the spacer (a 4,000-line
  // answer built only as the reader reached it, 200 ms of empty band; scratch/day7/polish).
  const [eager, setEager] = useState(false);
  useEffect(() => {
    const t0 = performance.now();
    let raf = 0;
    const look = () => {
      if (!document.querySelector('.veil') || performance.now() - t0 > AFTER_REVEAL_MS) setEager(true);
      else raf = requestAnimationFrame(look);
    };
    raf = requestAnimationFrame(look);
    return () => cancelAnimationFrame(raf);
  }, []);
  useEffect(() => {
    if (!eager || !hidden || groups.length - hidden >= TAIL + AHEAD) return;
    let t = 0;
    const raf = requestAnimationFrame(() => {
      t = window.setTimeout(() => startTransition(() => setBuilt((b) => settle({ ...b, hidden: Math.max(0, hiddenOf(b) - 1) }))), 0);
    });
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(t);
    };
  }, [eager, hidden, groups.length]); // eslint-disable-line react-hooks/exhaustive-deps

  // Ahead of the reader: in idle moments the nearest older groups are built a couple at a time (off
  // screen they skip layout and paint), so reading back up never waits for a chunk to build.
  // Never under a moving scroll (its idle moments between frames are not idle for the reader): the
  // build waits until the view has been still a moment. Before the eager build above starts.
  useEffect(() => {
    if (eager || !hidden || groups.length - hidden >= TAIL + AHEAD || typeof requestIdleCallback !== 'function') return;
    let id = 0;
    const build = () => {
      if (performance.now() - (scrolled?.current ?? 0) < STILL_MS) return void (id = requestIdleCallback(build, { timeout: 4000 }));
      startTransition(() => setBuilt((b) => settle({ ...b, hidden: Math.max(0, hiddenOf(b) - IDLE_CHUNK) })));
    };
    id = requestIdleCallback(build, { timeout: 4000 });
    return () => cancelIdleCallback(id);
  }, [eager, hidden, groups.length, scrolled]); // eslint-disable-line react-hooks/exhaustive-deps

  // Reveal requests (sable:reveal-item): build the target (with every turn from it down when it is
  // near, as a run of its own when it is far up), open the steps that hide it, then bring it into
  // view (unless the caller scrolls itself: `quiet`).
  const [reveal, setReveal] = useState<{ id: string; root: string; at: number; quiet?: boolean } | null>(null);
  useEffect(() => {
    const onReveal = (e: Event) => {
      const d = (e as CustomEvent<RevealDetail>).detail;
      if (!d || d.sessionId !== sessionId) return;
      const root = rootOf(useStore.getState().data[sessionId]?.items ?? emptyIndex, d.itemId);
      const idx = groups.findIndex((g) => (g.kind === 'item' ? g.id === root : g.ids.includes(root) || !!g.checks?.includes(root)));
      if (idx < 0) return;
      const g = groups[idx];
      // Inside a turn's fold: the turn's line opens, and the run that holds a step.
      if (g.kind === 'turn') {
        for (const seg of g.segments) {
          const run = seg.flow.find((c): c is StepsChunk => c.kind === 'steps' && c.ids.includes(root));
          const lead = seg.lead === root && !seg.steered && seg !== g.segments[0];
          if (!run && !lead && !seg.notes.includes(root)) continue;
          setFold(foldKey(sessionId, g.key), true);
          if (run) setFold(foldKey(sessionId, run.key, 'run'), true);
        }
      }
      setBuilt((b) => {
        const h = hiddenOf(b);
        const w = b.win;
        if (idx >= h || (w && idx >= w.from && idx < w.to)) return b.hidden === h ? b : { hidden: h, win: w };
        // Near the newest turns: build down to it, with a few above.
        if (h - idx <= REACH) return settle({ hidden: Math.max(0, idx - BEFORE), win: w });
        // Near the run built before: the run grows to it.
        if (w && idx >= w.from - REACH && idx < w.to + REACH) return settle({ hidden: h, win: { from: Math.min(w.from, Math.max(0, idx - BEFORE)), to: Math.max(w.to, idx + AFTER) } });
        return settle({ hidden: h, win: { from: Math.max(0, idx - BEFORE), to: Math.min(h, idx + AFTER) } });
      });
      setReveal({ id: d.itemId, root, at: Date.now(), quiet: d.quiet });
    };
    window.addEventListener(REVEAL_EVENT, onReveal);
    return () => window.removeEventListener(REVEAL_EVENT, onReveal);
  }, [sessionId, groups]);

  useLayoutEffect(() => {
    if (!reveal || reveal.quiet) return;
    let raf = 0;
    let tries = 0;
    let fix = 0;
    let clear = 0;
    const find = (id: string) => [...document.querySelectorAll<HTMLElement>(`[data-item-id="${CSS.escape(id)}"]`)].find((el) => el.closest('.tl-scroll'));
    // Folds mount their content a frame or two after they open: look until it is there.
    const go = () => {
      const el = find(reveal.id) ?? find(reveal.root);
      if (!el) {
        if (++tries < 30) raf = requestAnimationFrame(go);
        return;
      }
      const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      el.scrollIntoView({ block: 'center', behavior: smooth ? 'smooth' : 'auto' });
      el.removeAttribute('data-reveal');
      void el.offsetWidth;
      el.setAttribute('data-reveal', '');
      fix = window.setTimeout(() => {
        const r = el.getBoundingClientRect();
        if (r.bottom < 0 || r.top > window.innerHeight) el.scrollIntoView({ block: 'center' });
      }, 700);
      clear = window.setTimeout(() => el.removeAttribute('data-reveal'), 1800);
    };
    go();
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(fix);
      window.clearTimeout(clear);
    };
  }, [reveal]);

  const rows: ReactNode[] = [];
  for (let i = lead; i < groups.length; i++) {
    if (i === gapFrom && gapFrom < hidden) {
      rows.push(
        <div key="gap" ref={gap} className="tl-gap" style={{ height: gapHeight }} aria-hidden>
          {SKELETON}
        </div>,
      );
      i = hidden - 1;
      continue;
    }
    const g = groups[i];
    rows.push(g.kind === 'item' ? <ItemRow key={g.key} id={g.id} /> : <TurnView key={g.key} turn={g} />);
  }

  return (
    <>
      {lead > 0 && (
        <div ref={spacer} className="tl-older" style={{ height: spacerHeight }} aria-hidden>
          {SKELETON}
        </div>
      )}
      {rows}
      {layout.queued.map((id) => (
        <ItemRow key={id} id={id} />
      ))}
      {!running && !standing && <Tail />}
    </>
  );
});

/**
 * What a spacer shows where turns are not built yet, should the reader get there before they are:
 * the conversation's quiet skeleton in the column's measures (the veil's waiting lines, app.css
 * `.stage-wait`), one view of it held in view while the spacer passes (timeline.css `.tl-skel`).
 */
const SKEL_TEXT = [
  [92, 86, 64],
  [88, 94, 79, 46],
  [90, 72],
  [94, 88, 91, 58],
];
const SKELETON = (
  <div className="tl-skel">
    {[0, 1, 2, 3, 4, 5].map((i) => (
      <div key={i} className="tl-skel-turn">
        <i className="skel tl-skel-card" data-short={i % 2 || undefined} />
        <div className="tl-skel-text">
          {SKEL_TEXT[i % SKEL_TEXT.length].map((w, j) => (
            <i key={j} className="skel" style={{ width: `${w}%` }} />
          ))}
        </div>
      </div>
    ))}
  </div>
);

// ─────────────────────────────────── a turn ───────────────────────────────────

/**
 * A turn as a sequence of checkpoints. While it runs, each closed checkpoint reads as two lines
 * (its work, folded: "Worked 45s · 5 steps", and the note that closed it) and the live line stands
 * under the newest: nothing else of the past shows. When it ends everything gathers into one line
 * ("Worked 15m 52s · 36 steps") with what never folds after it, in order: things shown, a message
 * steered into the turn with the reply to it, the answer. That line opens the checkpoints one
 * level in, each opening to its own steps; a turn with a single run opens straight to its steps.
 *
 * Every piece keeps its element through all of it (a text that turns out the answer, a line that
 * turns into the summary): a piece folds by closing a wrapper of its own, so nothing is made again
 * when a checkpoint closes or the turn ends.
 */
const TurnView = memo(function TurnView({ turn }: { turn: TurnGroup }) {
  const { sessionId, live, stuck } = useTimeline();
  const last = turn.segments.length - 1;
  const running = turn.state === 'running';
  const [wanted, setWanted] = useFold(foldKey(sessionId, turn.key), false);
  // The segment that holds the first piece that folds (the turn's line stands there), and how many runs there are in all.
  let headSeg = -1;
  let runs = 0;
  for (let i = 0; i <= last; i++) {
    const s = turn.segments[i];
    if (headSeg < 0 && (s.work.length > 0 || s.notes.length > 0)) headSeg = i;
    for (const c of s.flow) if (c.kind === 'steps') runs++;
  }
  const open = !running && headSeg >= 0 && wanted;
  // Laid out as while the turn ran (every piece at the column's edge): the pieces keep that place
  // while they gather at its end. Opened again, they stand one level in.
  const [flat, setFlat] = useState(running);
  if (flat && open) setFlat(false);
  const toggle = useCallback(() => setWanted(!wanted), [setWanted, wanted]);
  const active = turn.liveSegment ?? last;
  const current = turn.segments[active];
  const liveAfterCards = liveBelowCards(turn, running);
  // A steer keeps the same keyed row from its send through its reply. Work in
  // progress stays above it. An empty live line waits below a taken card. While a
  // steer still waits, the live line stays above it whatever the work ends in: below
  // the cards after a note and above them once the next step began, the waiting card
  // went up by the line's height and came back at every note (win2 day 7 film: 600,
  // 562, 600 px), and with a real agent it stood up there for the whole pause.
  const rows: ReactNode[] = [];
  for (const [i, seg] of turn.segments.entries()) {
    if (seg.steered && seg.lead) rows.push(<ItemRow key={`card:${seg.lead}`} id={seg.lead} />);
    if (i > active) continue;
    rows.push(
      <SegmentView
        key={`seg:${seg.key}`}
        seg={seg}
        turn={i === headSeg ? turn : undefined}
        after={turn.stops?.[i] ?? turn.segments[i + 1]?.lead ?? turn.end ?? turn.early}
        cap={turn.end ?? (i === last ? turn.next : undefined)}
        index={i}
        place={headSeg < 0 || i < headSeg ? -1 : i === headSeg ? 0 : 1}
        running={running}
        live={running && i === active && !liveAfterCards}
        open={open}
        nest={!running && !flat}
        multi={runs > 1}
        onToggle={toggle}
      />,
    );
  }
  for (const id of turn.waiting ?? []) rows.push(<ItemRow key={`card:${id}`} id={id} />);
  if (liveAfterCards) {
    rows.push(<RunPiece key="live" run={null} from={current.flow.length ? null : current.lead} until={null} head={false} live first={!current.flow.length} settled={false} open={false} multi={runs > 1} nest={false} seg={current} onToggle={toggle} />);
  }
  // A settled turn skips layout while it is far from view (timeline.css), and stands in for its own
  // height until it is laid out (`auto` keeps the real one after that): the height it had when its
  // view last went (`turnSizes`), else its estimate. With one 360 px stand-in for every turn, a chat
  // of a few turns fit within Chrome's reach of the view on its first frame, so every turn was laid
  // out on open: a 4,000-line answer far above the end cost 220 ms and more under the veil on every
  // switch to the chat (scratch/day7/open). The height it had keeps a reading place restored in it
  // exact: with the estimate the place was counted from the end over the estimate, and landed
  // thousands of lines off once the turn was laid out.
  const sizeKey = `${sessionId}|${turn.key}`;
  const standIn = useMemo(
    () => (running ? undefined : (turnSizes.get(sizeKey) ?? Math.max(34, Math.round(groupHeight(turn, useStore.getState().data[sessionId]?.items ?? emptyIndex, estimate))))),
    [running, turn, sessionId, sizeKey],
  );
  const box = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    // Read as the view goes, while it is still in the page (its layout is settled by then).
    return () => rememberTurnSize(sizeKey, el?.offsetHeight ?? 0);
  }, [sizeKey]);
  // The turn ends while the view keeps its end: its pieces gather with the layout final in one frame
  // and the conversation above comes down by translate (gather.ts). In the commit that settles it, after
  // the pieces' own effects told them to close, before the frame's style is worked out.
  const ran = useRef(running);
  useLayoutEffect(() => {
    const was = ran.current;
    ran.current = running;
    const el = box.current;
    if (!el || !was || running || !live.current || !stuck.current) return;
    return startGather(el, stuck);
  }, [running, live, stuck]);
  return (
    <section ref={box} className="tg" data-state={turn.state} data-turn={turn.key} data-open={open || undefined} style={standIn ? { containIntrinsicSize: `auto ${standIn}px` } : undefined}>
      {rows}
      {turn.early && <EndedEarly turn={turn} />}
      <TurnFoot turn={turn} />
      {turn.checks?.map((id) => (
        <ItemRow key={id} id={id} />
      ))}
    </section>
  );
});

/** Why the bridge says a turn was cut (`NoticeItem.early`), after "Ended early". */
const EARLY_WHY: Record<NonNullable<NoticeItem['early']>, string> = {
  died: "the agent's process ended",
  closed: "Sable closed the agent's process",
  restart: 'Sable closed while it worked',
};

/**
 * Whether the line of a cut turn may offer Continue: the chat is at rest (no turn, no sub-agent, no
 * background command still at work) and the turn is its newest (nothing but notices after its line).
 */
export function mayContinue(s: Store, sessionId: string, line: string): boolean {
  const meta = s.sessions[sessionId];
  const roots = s.data[sessionId]?.roots;
  if (!meta || !roots) return false;
  if (meta.status === 'running' || meta.status === 'awaiting' || meta.status === 'starting' || hasWork({ ...meta, tracked: undefined })) return false;
  for (let i = roots.length - 1, n = 0; i >= 0 && n < 40; i--, n++) {
    if (roots[i] === line) return true;
    if (s.data[sessionId]!.items[roots[i]]?.type !== 'notice') return false;
  }
  return false;
}

/**
 * A turn the bridge knows was cut before the agent finished (`TurnGroup.early`: its process ended,
 * Sable had to close it, Sable itself went down): one quiet line in the turn's own style with the
 * reason, so it never reads as a finished turn, and while it is the conversation's newest and the
 * chat is at rest, one way to carry on.
 */
const EndedEarly = memo(function EndedEarly({ turn }: { turn: TurnGroup }) {
  const { sessionId } = useTimeline();
  const line = turn.early ?? '';
  const note = useItem<NoticeItem>(line);
  const why = note?.type === 'notice' && note.early ? EARLY_WHY[note.early] : '';
  // The process's own words, when it left any: they follow the bridge's reason in the notice's detail.
  const words = note?.type === 'notice' ? earlyWords(note.detail) : '';
  const [shown, setShown] = useState(false);
  const canContinue = useStore((s) => mayContinue(s, sessionId, line));
  const [sent, setSent] = useState(false);
  const carryOn = () => {
    if (sent) return;
    setSent(true);
    void sendMessage(sessionId, 'Continue').then((r) => !r.ok && setSent(false));
  };
  return (
    <div className="tl-item turn" data-state="early" data-item-id={line || undefined}>
      <div className="turn-line">
        {words ? (
          <button type="button" className="turn-note early-toggle" aria-expanded={shown} onClick={() => setShown(!shown)}>
            <Icon name="circle-dashed" size={12} />
            Ended early
            {why && <span className="work-time">{why}</span>}
            <Icon name="caret-right" size={10} className="row-caret" />
          </button>
        ) : (
          <span className="turn-note">
            <Icon name="circle-dashed" size={12} />
            Ended early
            {why && <span className="work-time">{why}</span>}
          </span>
        )}
        {canContinue && (
          <button type="button" className="btn btn-sm" onClick={carryOn} disabled={sent}>
            Continue
          </button>
        )}
      </div>
      {words && (
        <Collapse open={shown} className="tl-fold">
          <div className="early-words">{words}</div>
        </Collapse>
      )}
    </div>
  );
});

interface SegmentProps {
  seg: Segment;
  /** The turn, for the segment its line stands in. */
  turn?: TurnGroup;
  /** What follows the segment: the next segment's message, else the turn's end (it closes the last run). */
  after: string | null | undefined;
  /** The turn record covering the checkpoint, or the next root bounding unrecorded work. */
  cap?: string;
  index: number;
  /** Where the segment stands to the turn's line: before it (-1), holding it (0), after it (1). */
  place: -1 | 0 | 1;
  running: boolean;
  /** The running turn's last segment: the live line stands at its end. */
  live: boolean;
  /** The finished turn's fold is open. */
  open: boolean;
  nest: boolean;
  multi: boolean;
  onToggle: () => void;
}

/**
 * One segment's pieces in the order they happened: its message, then runs of work and what closed
 * each. A steered message and the reply to it stand as a pair and never fold; a notification the
 * agent took up mid-turn is part of the work and folds with it.
 */
const SegmentView = memo(function SegmentView({ seg, turn, after, cap, index, place, running, live, open, nest, multi, onToggle }: SegmentProps) {
  const settled = !running;
  const shown = running || open;
  const flow = seg.flow;
  // Where the turn's line stands, when it stands in this segment: on its first run, or before a note that came first.
  const headAt = place === 0 ? flow.findIndex((c) => c.kind === 'steps' || (c.kind === 'text' && seg.notes.includes(c.id))) : -1;

  const out: ReactNode[] = [];
  if (seg.lead && !seg.steered) {
    if (index > 0) out.push(<LeadPiece key={seg.lead} id={seg.lead} open={place < 1 || shown} nest={place === 1 && nest} />);
    else out.push(<ItemRow key={seg.lead} id={seg.lead} />);
  }
  let ord = 0;
  for (let i = 0; i < flow.length; i++) {
    const c = flow[i];
    if (i === headAt && c.kind !== 'steps' && turn) out.push(<FoldLine key="line" turn={turn} shown={settled} open={open} onToggle={onToggle} />);
    if (c.kind === 'show') {
      out.push(<ItemRow key={c.id} id={c.id} answer={c.id === seg.answer} />);
      continue;
    }
    if (c.kind === 'text') {
      const note = seg.notes.includes(c.id);
      // A steered reply inside the open fold shares its inset. The opening reply stays on the message's edge.
      const insetReply = seg.steered && c.id === seg.reply && open && place >= 0;
      out.push(<TextPiece key={c.id} id={c.id} open={!note || shown} nest={(note && nest) || insetReply} answer={c.id === seg.answer || c.id === seg.reply} tail={seg.tail.includes(c.id)} />);
      continue;
    }
    const head = i === headAt;
    const isLive = live && i === flow.length - 1;
    const next = flow[i + 1];
    out.push(
      <RunPiece
        key={`w${ord++}`}
        run={c}
        from={i === 0 && seg.lead ? seg.lead : c.ids[0]}
        until={(next ? (next.kind === 'steps' ? next.ids[0] : next.id) : after) ?? null}
        cap={cap}
        head={head}
        live={isLive}
        first={i === 0}
        settled={settled}
        open={open}
        multi={multi}
        nest={nest}
        seg={isLive ? seg : undefined}
        turn={head ? turn : undefined}
        onToggle={onToggle}
      />,
    );
  }
  // Nothing to do yet, or the agent is saying something: the live line waits at the end for its run.
  if (live && (!flow.length || flow[flow.length - 1].kind !== 'steps'))
    out.push(<RunPiece key={`w${ord}`} run={null} from={flow.length ? null : seg.lead} until={null} head={false} live first={!flow.length} settled={false} open={false} multi={multi} nest={false} seg={seg} onToggle={onToggle} />);
  // The opened block's guide ends at the last row it holds, not at that piece's foot (r35 G-oversize-steps: it ran
  // 25 px past "1 step" and stopped in the air over the answer): the last nested piece before one that is not says so.
  for (let i = 0; i < out.length; i++) {
    const p = (out[i] as ReactElement<{ nest?: boolean; multi?: boolean; head?: boolean }>).props;
    const nested = (q: typeof p | undefined) => !!q?.nest && (q.multi === undefined || (!!q.multi && !q.head));
    if (nested(p) && !nested((out[i + 1] as ReactElement<typeof p> | undefined)?.props)) out[i] = cloneElement(out[i] as ReactElement<{ end?: boolean }>, { end: true });
  }
  return <>{out}</>;
});

/**
 * Something the agent said, in a wrapper that folds it away with the work: a note along the way is
 * in view while the turn runs and inside the turn's line after; the answer, the reply to a person's
 * message and the words of a turn with no work behind them never fold. One element through all of
 * it, so a note that turns out the answer is not made again. `tail`: a nod said after the answer
 * ("Committed."), in view under it as a quiet last line.
 */
const TextPiece = memo(function TextPiece({ id, open, nest, answer, tail, end }: { id: string; open: boolean; nest: boolean; answer: boolean; tail: boolean; end?: boolean }) {
  return (
    <Collapse open={open} className={`tl-fold fold-text${nest ? ' nest' : ''}${tail ? ' fold-tail' : ''}${end ? ' rail-end' : ''}`}>
      <ItemRow id={id} answer={answer} mid={!answer} />
    </Collapse>
  );
});

/** A notification the agent took up while it worked ("Agent finished"): one more line of the turn's story, folded with it. */
const LeadPiece = memo(function LeadPiece({ id, open, nest, end }: { id: string; open: boolean; nest: boolean; end?: boolean }) {
  return (
    <Collapse open={open} className={`tl-fold fold-lead${nest ? ' nest' : ''}${end ? ' rail-end' : ''}`}>
      <ItemRow id={id} />
    </Collapse>
  );
});

/** A run of steps: nothing while folded (not even mounted), one line each when opened. */
const Steps = memo(function Steps({ ids, open, nest }: { ids: string[]; open: boolean; nest?: boolean }) {
  return (
    <Collapse open={open} className={`tl-steps${nest ? ' nest' : ''}`}>
      <div className="story">
        <ItemList ids={ids} />
      </div>
    </Collapse>
  );
});

interface RunProps {
  /** The run of work, or null for the live line before its first step. */
  run: StepsChunk | null;
  /** The item whose time opens the run; null when nothing is counted yet. */
  from: string | null;
  /** What closed it (see `runSpan`). */
  until: string | null;
  /** The root after the turn, when nothing closed the run (see `runSpan`). */
  cap?: string;
  /** The turn's own line stands on this run: once the turn has ended it reads the whole turn and opens the fold. */
  head: boolean;
  live: boolean;
  /** Nothing of the segment stands before it. */
  first: boolean;
  settled: boolean;
  /** The finished turn's fold is open. */
  open: boolean;
  /** The turn has more than one run: opened, each has a line of its own, one level in. */
  multi: boolean;
  nest: boolean;
  /** Given to the live piece only, so a closed checkpoint skips rendering when a step joins the turn. */
  seg?: Segment;
  /** Given to the head only. */
  turn?: TurnGroup;
  /** The last nested piece before what is not: the opened block's guide ends at its last row. */
  end?: boolean;
  onToggle: () => void;
}

/**
 * One checkpoint's work: its line and, opened, its steps. The same element from the live line
 * ("Run the tests · 12s · 2 steps") through the closed checkpoint ("Worked 45s · 5 steps") to its
 * place in the finished turn's fold; on the turn's first run the line then reads the whole turn.
 */
const RunPiece = memo(function RunPiece({ run, from, until, cap, head, live, first, settled, open, multi, nest, seg, turn, end, onToggle }: RunProps) {
  const { sessionId } = useTimeline();
  const [runOpen, setRunOpen] = useFold(foldKey(sessionId, run?.key ?? '', 'run'), false);
  const toggleRun = useCallback(() => setRunOpen(!runOpen), [setRunOpen, runOpen]);
  const total = head && settled;
  // A single run opens straight to its steps: no line of its own inside the fold.
  const bare = settled && !multi;
  // One level in, a run of one row opens straight to that row: its line only said again what the row says ("1 step"
  // over one step, "Thought for 1s" over "Thought 1s", r35 G-oversize-steps). The row stands in the line's place.
  const single = settled && multi && !!run && run.ids.length === 1;
  const stepsOpen = settled ? open && (bare || single || runOpen) : runOpen;
  const inside = nest && multi;
  const mode: LineMode = total ? 'total' : live ? 'live' : 'run';
  return (
    <Collapse open={head || !settled || open} className={`tl-fold fold-run${inside && !head ? ' nest' : ''}${end && inside && !head ? ' rail-end' : ''}`}>
      <div className="seg-work">
        {!(bare && nest && !head) && !(single && !head) && (
          <WorkHead mode={mode} run={run} from={from} until={until} cap={cap} first={first} seg={seg} turn={turn} open={total ? open : stepsOpen} onToggle={total ? onToggle : run ? toggleRun : undefined} />
        )}
        {head && run && !single && (
          <Collapse open={open && multi} className="tl-fold fold-run nest">
            <WorkHead mode="run" run={run} from={from} until={until} cap={cap} first={false} open={stepsOpen} onToggle={toggleRun} />
          </Collapse>
        )}
        {run && <Steps ids={run.ids} open={stepsOpen} nest={inside} />}
      </div>
    </Collapse>
  );
});

/** The finished turn's line where a note came before its first run: it takes the note's place as the pieces fold. */
const FoldLine = memo(function FoldLine({ turn, shown, open, onToggle }: { turn: TurnGroup; shown: boolean; open: boolean; onToggle: () => void }) {
  return (
    <Collapse open={shown} className="tl-fold fold-line">
      <div className="seg-work">
        <WorkHead mode="total" run={null} from={null} until={null} first={false} turn={turn} open={open} onToggle={onToggle} />
      </div>
    </Collapse>
  );
});

/** What a work line reads as: the running checkpoint, a closed one, or the whole finished turn. */
type LineMode = 'live' | 'run' | 'total';

interface HeadProps {
  mode: LineMode;
  run: StepsChunk | null;
  from: string | null;
  until: string | null;
  cap?: string;
  first: boolean;
  seg?: Segment;
  turn?: TurnGroup;
  open: boolean;
  onToggle?: () => void;
}

/** A work line in its place: live while its checkpoint runs, its summary once closed, the turn's once the turn has ended. */
function WorkHead({ mode, run, from, until, cap, first, seg, turn, open, onToggle }: HeadProps) {
  // A line that starts live in front of the reader: the first of a segment arrives with the sent
  // message, a later one simply fades in under the note before it.
  // The line of a turn just sent takes over from the stand-in's line (StandIn.tsx) in place: no entrance of its own then.
  const { sessionId: sid } = useTimeline();
  const [takeover] = useState(() => mode === 'live' && standInLineRecent(sid));
  const fresh = useFresh() && mode === 'live' && !takeover;
  // A checkpoint closing, and the turn ending: the line hands over to its summary, once.
  const [landed, setLanded] = useState(false);
  const was = useRef(mode);
  const el = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const before = was.current;
    was.current = mode;
    if (before === mode || mode === 'live') return;
    // Reduced motion: no travel, the summary line simply fades in.
    if (reducedMotion()) {
      el.current?.querySelector('.work-head')?.animate([{ opacity: 0.5 }, { opacity: 1 }], { duration: 200, easing: 'ease-out' });
      return;
    }
    setLanded(true);
    const t = window.setTimeout(() => setLanded(false), 700);
    return () => window.clearTimeout(t);
  }, [mode]);
  let line: ReactNode = null;
  if (mode === 'live' && seg) line = <LiveLine seg={seg} run={run} from={from} open={open} onToggle={run ? onToggle : undefined} />;
  else if (mode === 'total' && turn) line = <TotalLine turn={turn} open={open} onToggle={onToggle} landed={landed} />;
  else if (run) line = <RunLine run={run} from={from} until={until} cap={cap} open={open} onToggle={onToggle} landed={landed} />;
  if (!line) return null;
  return (
    <div ref={el} className="tl-item tl-work" data-live={mode === 'live' || undefined} data-enter={(fresh && first) || undefined} data-next={(fresh && !first) || undefined} data-open={open || undefined}>
      {line}
    </div>
  );
}

/**
 * "Worked 45s · 5 steps": one closed checkpoint, opening to its steps. One level in, in an opened turn, the word
 * goes (`.work-word`, timeline.css: "6s · 2 commands", or "1 step" when no time is known), so the turn's summary
 * and its checkpoints are told apart at a glance; the element is the same from the live line to the fold.
 */
function RunLine({ run, from, until, cap, open, onToggle, landed }: { run: StepsChunk; from: string | null; until: string | null; cap?: string; open: boolean; onToggle?: () => void; landed: boolean }) {
  const { sessionId } = useTimeline();
  const { span, thought, noun, thoughtSpan } = useMemo(() => {
    const items = useStore.getState().data[sessionId]?.items ?? emptyIndex;
    const span = runSpan(items, run, from ?? run.ids[0], until, cap);
    // Work that was only thinking says so ("Thought for 6s"), with no count of steps.
    const thought = !run.count && run.ids.some((id) => items[id]?.type === 'thinking');
    return { span, thought, noun: stepNoun(items, run.ids, run.count), thoughtSpan: thought ? thoughtFor(items, run.ids, span) : 0 };
  }, [sessionId, run, from, until, cap]);
  const took = span && span >= 1000 ? shortDuration(span) : '';
  const mused = thoughtSpan ? shortDuration(thoughtSpan) : '';
  // With no time known the label is the word alone: one level in it goes whole and the count stands by itself
  // ("1 step", `data-bare`), one form with "6s · 2 commands" (round 18: it read "Worked · 1 step").
  const bare = !thought && !took && run.count > 0;
  return (
    <div className="work-head" data-landed={landed || undefined}>
      <button type="button" className="work-line" aria-expanded={open} onClick={onToggle}>
        <span className="work-label num" data-bare={bare || undefined}>
          {thought ? (
            mused ? `Thought for ${mused}` : 'Thought'
          ) : took ? (
            <>
              <span className="work-word">Worked </span>
              {took}
            </>
          ) : (
            'Worked'
          )}
        </span>
        {run.count > 0 && <span className="work-time num">{plural(run.count, noun)}</span>}
        <Icon name="caret-right" size={10} className="row-caret" />
      </button>
    </div>
  );
}

/** "Worked 4m 12s · 23 steps", and what changed: the whole of a finished turn behind one line. */
function TotalLine({ turn, open, onToggle, landed }: { turn: TurnGroup; open: boolean; onToggle?: () => void; landed: boolean }) {
  const { sessionId } = useTimeline();
  const { span, changes, steps, thought, noun, thoughtSpan } = useMemo(() => {
    const d = useStore.getState().data[sessionId];
    const items = d?.items ?? emptyIndex;
    const t = foldedTurn(items, d?.children ?? emptyIndex, turn);
    return { ...t, noun: stepNoun(items, t.work, t.steps), thoughtSpan: t.thought ? thoughtFor(items, t.work, t.span) : 0 };
  }, [sessionId, turn]);
  const took = span && span >= 1000 ? shortDuration(span) : '';
  const mused = thoughtSpan ? shortDuration(thoughtSpan) : '';
  const files = changes.files > 0;
  return (
    <div className="work-head" data-landed={landed || undefined}>
      <button type="button" className="work-line" aria-expanded={open} onClick={onToggle}>
        <span className="work-label num">{thought ? (mused ? `Thought for ${mused}` : 'Thought') : took ? `Worked ${took}` : 'Worked'}</span>
        {steps > 0 && <span className="work-time num">{plural(steps, noun)}</span>}
        {!files && <Icon name="caret-right" size={10} className="row-caret" />}
      </button>
      {files && (
        <button type="button" className="work-changes num" onClick={() => showRailTab('changes')} aria-label={`${plural(changes.files, 'file')} changed. Open Changes`}>
          <Icon name="diff" size={13} />
          <span>{plural(changes.files, 'file')}</span>
          {changes.add > 0 && <span className="t-add">+{changes.add}</span>}
          {changes.del > 0 && <span className="t-del">−{changes.del}</span>}
        </button>
      )}
      {/* With what changed on the line the caret ends it, after the figures: "Worked 23s · 9 steps · 2 files
          +42 −12 ›", one rhythm of dots and the line's one caret last (a caret in the middle, then a dot, read
          as a broken line). It is the toggle's: the pointer on it opens, the keys reach the toggle itself. */}
      {files && (
        <span className="work-end-caret" aria-hidden onClick={onToggle}>
          <Icon name="caret-right" size={10} className="row-caret" />
        </span>
      )}
    </div>
  );
}

/**
 * The shortest time the live line shows one title (ms). Long enough that a burst of quick steps (a
 * fleet of agents launched one after another) reads as titles, not as a line fading in and out.
 */
const TITLE_HOLD_MS = 900;
/** How long a finished step still names what the agent is doing, when nothing newer has started (ms). */
const RECENT_MS = 2000;

const NO_IDS: string[] = [];

/**
 * The lead-in that names what the agent does now, or '' when there is none: the newest one written
 * since the last piece in view, while the steps it announced run. A step started after one of those
 * had ended, or thinking, is the agent's next move: the lead-in has had its say.
 */
function currentLead(items: Record<string, TimelineItem>, seg: Segment, work: string[]): string {
  const id = seg.narr[seg.narr.length - 1];
  const it = id ? items[id] : undefined;
  if (it?.type !== 'text' || it.streaming) return '';
  const at = work.lastIndexOf(id);
  if (at < 0) return '';
  let ended = Infinity;
  for (let i = at + 1; i < work.length; i++) {
    const step = items[work[i]];
    if (!step) continue;
    if (step.type !== 'tool' || step.ts > ended) return '';
    if (step.endedAt) ended = Math.min(ended, step.endedAt);
  }
  return leadTitle(it.text);
}

/**
 * What the running checkpoint is doing right now: `${waiting}|${stall}|${quiet}|${title}`. `held`
 * keeps the title last given. Quiet: the agent is writing something in view (a note, the answer,
 * the reply to a steered message) and no step runs, so the words are the signal and the line steps
 * back until they end: it never rides down under a text line by line.
 */
function liveSelector(sessionId: string, seg: Segment, run: StepsChunk | null, held: { title: string }) {
  const work = run?.ids ?? NO_IDS;
  // The pieces in view (texts, widgets, plans), newest first: a widget being drawn or a text being written.
  const pieces: string[] = [];
  for (let i = seg.flow.length - 1; i >= 0 && pieces.length < 4; i--) {
    const c = seg.flow[i];
    if (c.kind === 'text' || c.kind === 'show') pieces.push(c.id);
  }
  return (s: Store): string => {
    const d = s.data[sessionId];
    const meta = s.sessions[sessionId];
    if (!d || !meta) return '0|0|0|Working';
    let waiting = meta.status === 'awaiting' || d.permissions.length > 0 || d.questions.length > 0;
    let title = '';
    // The earliest moment a running command is past its own limit (it is not answering after that).
    let stall = 0;
    let agents = 0;
    // The newest step, when it finished a moment ago: quick steps in a row read as one calm sequence
    // of their titles instead of flickering back to "Working" between them.
    let recent = '';
    // A lead-in being written: the line keeps what it says until the sentence is whole.
    let writing = false;
    // A step is under way.
    let stepping = false;
    for (let i = work.length - 1, n = 0; i >= 0 && n < 60; i--, n++) {
      const it = d.items[work[i]];
      if (!it) continue;
      if (it.type === 'tool' && (it.status === 'running' || it.status === 'pending' || it.status === 'awaiting')) {
        stepping = true;
        if (it.status === 'awaiting') waiting = true;
        if (it.kind === 'agent') agents++;
        const at = stallAt(it);
        if (at && (!stall || at < stall)) stall = at;
        if (!title) title = it.title;
      } else if (it.type === 'thinking' && it.streaming && !title) title = thinkingHeadline((it as ThinkingItem).text) || 'Thinking';
      else if (n === 0 && it.type === 'text' && it.streaming) writing = true;
      else if (n === 0 && it.type === 'tool' && it.endedAt && Date.now() - it.endedAt < RECENT_MS) recent = it.title;
    }
    // Several sub-agents at once: the line counts them.
    if (agents > 1) title = `Running ${agents} sub-agents`;
    // The agent's own words for what it does now, while the steps it announced run.
    else if (writing && held.title) title = held.title;
    else title = currentLead(d.items, seg, work) || title;
    // Something shown that is still being made (a widget being drawn) names the line. A text being
    // written does not: the line is quiet under it, and says what comes next when the words end.
    let speaking = false;
    // A plan waiting for its approval: the card in the dock asks ("Ready to code?"), and a line saying
    // "Waiting for you" under the plan's own row said it a second time.
    let planAsks = false;
    // The Disk cleaner's scan says its own progress in its line: the live line under it would repeat it.
    let shows = false;
    for (const id of pieces) {
      const it = d.items[id];
      if (it?.type === 'text' && it.streaming) speaking = true;
      else if (it?.type === 'tool' && it.kind === 'plan' && it.status === 'awaiting') planAsks = true;
      else if (it?.type === 'tool' && it.kind === 'disk' && (it.status === 'pending' || it.status === 'running')) shows = true;
      else if (!title && it?.type === 'tool' && (it.status === 'pending' || it.status === 'running')) title = it.title;
    }
    if (!title) title = recent || (meta.status === 'starting' ? 'Starting' : meta.activity || 'Working');
    held.title = title;
    const quiet = (speaking && !waiting && !stepping) || (planAsks && !stepping) || (shows && !waiting && !stepping);
    return `${waiting ? 1 : 0}|${stall}|${quiet ? 1 : 0}|${title}`;
  };
}


/**
 * While the live line is quiet (the agent writes) and a steered message waits under it, the line's
 * empty slot gives way to the words being written: it is pulled up under them by as much as they
 * are tall, up to its own height, so the waiting card stands one item's gap under the last words
 * (it stood 46 px under them: the slot's 38 and its own 8) and still never moves up. Where the words
 * come in, the slot gives way by the same amount in the same frame, so the card stays where it was
 * until the words are taller than the slot and then moves down with each line, as any content
 * pushes it. Read and written in a ResizeObserver of the turn (after layout, before paint), only
 * while quiet: a margin on the fold's own element, the line in it invisible meanwhile (timeline.css
 * `.work-head[data-quiet]`). scratch/day7/polish (quiet-*.json): the card's top per frame.
 *
 * When the line comes back (the words ended and a step begins) the slot opens again: the layout is
 * final in that frame and nothing steps (`openSlot`; the card under it stepped 38 px in one frame,
 * or with the view kept at its end the words above it did). A line that goes altogether (the agent
 * took the steer: the turn is grouped again) gives the slot back in its own cleanup, inside the
 * commit, where the card's own glide to the place it was taken reads the layout.
 */
function useQuietSlot(head: RefObject<HTMLDivElement | null>, quiet: boolean, steers: number) {
  const refit = useRef<(() => void) | null>(null);
  // Declared first, so on the line's way out it is told before the slot's own cleanup runs.
  const gone = useRef(false);
  useLayoutEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
    };
  }, []);
  useLayoutEffect(() => {
    const fold = quiet ? head.current?.closest<HTMLElement>('.tl-fold') : null;
    const turn = fold?.closest<HTMLElement>('.tg');
    if (!fold || !turn) return;
    let given = 0;
    const fit = () => {
      const words = fold.previousElementSibling as HTMLElement | null;
      // A steered card under the line: waiting, or taken a moment ago and not yet moved to where the
      // agent took it (the take is its own glide; a slot that opened first made it wobble 13 px).
      const waits = [...turn.querySelectorAll(':scope > .tl-item > .user[data-steered]')].some((c) => fold.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING);
      const take = waits && words?.classList.contains('fold-text') ? Math.min(fold.offsetHeight, words.offsetHeight) : 0;
      if (take === given) return;
      given = take;
      fold.style.marginTop = take ? `${-take}px` : '';
    };
    fit();
    refit.current = fit;
    const ro = new ResizeObserver(fit);
    ro.observe(turn);
    return () => {
      ro.disconnect();
      refit.current = null;
      if (gone.current) fold.style.marginTop = '';
      else openSlot(fold, given);
    };
  }, [head, quiet]);
  // A steer arrives under the quiet line: the slot gives way in the commit that adds its row, before
  // that row reads where it stands (this line comes before the card, so its effect runs first). Left
  // to the observer, which runs after every layout effect, the sent copy flew to a place 38 px too
  // low, landed there, and the card then slid up under the words.
  useLayoutEffect(() => {
    refit.current?.();
  }, [steers]);
}

/** How many steered messages stand at the end of a chat (waiting, or just taken and not yet moved): the cards a quiet line makes room over. */
function steersAtEnd(s: Store, sessionId: string): number {
  const d = s.data[sessionId];
  if (!d?.roots) return 0;
  let n = 0;
  for (let i = d.roots.length - 1; i >= 0; i--) {
    const it = d.items[d.roots[i]];
    if (it?.type !== 'user' || !it.steered) break;
    n++;
  }
  return n;
}

/**
 * The quiet slot opens again (`take` px were given to the words): the margin goes, so the layout is
 * final in this frame, and what moved is drawn where it stood and glides home on the dock's clock,
 * by translate. What moved depends on the view: in a conversation shorter than the view the card
 * under the slot (and whatever follows it in the turn) goes down; in a view kept at its end the end
 * stays and everything above the slot goes up. Both are read after the conversation kept its end
 * (a ResizeObserver made here runs after the timeline's own, before paint): the words' own move is
 * the conversation's glide, and what stands under the slot gets the difference. The line returns
 * into the slot once it has opened far enough to hold it (it would stand over the card before).
 */
function openSlot(fold: HTMLElement, take: number) {
  const words = fold.previousElementSibling;
  const inner = fold.closest<HTMLElement>('.tl-content');
  const under: Element[] = [];
  for (let n = fold.nextElementSibling; n; n = n.nextElementSibling) under.push(n);
  if (take < 0.5 || !words || !inner || !under.length || reducedMotion()) {
    fold.style.marginTop = '';
    return;
  }
  const wordsAt = words.getBoundingClientRect().bottom;
  const underAt = under[0].getBoundingClientRect().top;
  fold.style.marginTop = '';
  const ro = new ResizeObserver(() => {
    ro.disconnect();
    if (!fold.isConnected) return;
    const above = wordsAt - words.getBoundingClientRect().bottom;
    const below = underAt - under[0].getBoundingClientRect().top - above;
    const ms = glideMs(Math.max(Math.abs(above), Math.abs(below)));
    glideY(inner, above, undefined, { ms });
    for (const el of under) glideY(el, below, undefined, { ms });
    play(fold.querySelector('.work-head[data-live] > .work-live'), [{ opacity: 0 }, { opacity: 0, offset: 0.4 }, { opacity: 1 }], { duration: ms, easing: 'linear' });
  });
  ro.observe(inner);
}

/** How long the live line stays back after the agent stopped writing (ms). */
const QUIET_LINGER_MS = 450;

/** True while `on`, and for `ms` after it turns off. */
function useLinger(on: boolean, ms: number): boolean {
  const [held, setHeld] = useState(on);
  useEffect(() => {
    if (on) return setHeld(true);
    const t = window.setTimeout(() => setHeld(false), ms);
    return () => window.clearTimeout(t);
  }, [on, ms]);
  return on || held;
}

/** One change of the live line's title: the title now, the one it replaces while the two cross (null: none), and which change it is. */
interface Cross {
  now: string;
  old: string | null;
  n: number;
  /** The opacity the old title leaves from (below one when it was still coming in itself). */
  from: number;
  /** How wide the old title stood (layout px), read while it was still the line's own; -1 unknown. */
  wide: number;
}

/**
 * A title that changes by crossing in place (live-title.ts): the new one is the line's own from
 * the frame the old one starts to go, and the old one is a copy over it that fades out while it
 * fades in. `widthNow`: the title's width on screen, read once as the change is noticed (after a
 * paint, never in a commit).
 */
function useCross(value: string, widthNow: () => number): Cross & { waited: (ms: number) => void } {
  const [st, set] = useState<Cross>({ now: value, old: null, n: 0, from: 1, wide: -1 });
  const [born] = useState(() => performance.now());
  const at = useRef(0);
  useEffect(() => {
    if (value === st.now) return;
    const t = performance.now();
    // A line still arriving (its words fading in, `next-in`) takes its first real title at once: the
    // whole line is coming in, and a cross inside it read as the line going out at every checkpoint.
    const cross = !(reducedMotion() || swapsAtOnce(born, t));
    const from = at.current ? crossFrom(t - at.current) : 1;
    at.current = cross ? t : 0;
    const wide = widthNow();
    set((s) => ({ now: value, old: cross ? s.now : null, n: s.n + 1, from, wide }));
  }, [value, st.now]); // eslint-disable-line react-hooks/exhaustive-deps
  /** A cross that waits for the figures to make room (`roomWait`) begins that much later: what the next change leaves from. */
  const waited = useCallback((ms: number) => {
    if (at.current) at.current += ms;
  }, []);
  // The copy goes once it has faded.
  useEffect(() => {
    if (st.old === null) return;
    const n = st.n;
    const t = window.setTimeout(() => set((s) => (s.n === n ? { ...s, old: null } : s)), SWAP_CROSS_MS + ROOM_WAIT_MAX_MS + 80);
    return () => window.clearTimeout(t);
  }, [st.n, st.old]);
  return { ...st, waited };
}

/**
 * The running checkpoint's one line: the working indicator, what it is doing now, the time since
 * the checkpoint began and how many steps it took; a click opens the steps (the stop button and Esc
 * stop the turn, with no hint here). It stays in view (sticky) while its opened steps grow past the
 * top, and steps back while the agent writes a note or the answer (`quiet`).
 */
const roomEase = easeOf(ROOM_GLIDE_EASE);
/** The glide each figure of the live line does now, so the next starts from where it stands. */
const roomGlides = new WeakMap<Element, { anim: Animation; from: number }>();

/**
 * A figure after the live title glides from `px` to its place. One animation per element that
 * replaces the last and starts from where that one stands, worked out from its own clock
 * (composer/glide-from.ts): never additive, which Chromium keeps off the compositor, so under load
 * the figures kept other time than the title's fades.
 */
function glideRoom(el: Element, px: number) {
  let start = px;
  const g = roomGlides.get(el);
  if (g && (g.anim.playState === 'running' || g.anim.pending)) {
    start += standsAt(g.from, Number(g.anim.currentTime) || 0, ROOM_GLIDE_MS, roomEase);
    g.anim.cancel();
  }
  const anim = play(el, [{ transform: `translateX(${start.toFixed(2)}px)` }, { transform: 'translateX(0px)' }], { duration: ROOM_GLIDE_MS, easing: ROOM_GLIDE_EASE });
  if (anim) roomGlides.set(el, { anim, from: start });
}

function LiveLine({ seg, run, from, open, onToggle }: { seg: Segment; run: StepsChunk | null; from: string | null; open: boolean; onToggle?: () => void }) {
  const { sessionId } = useTimeline();
  const [last] = useState(() => ({ title: '' }));
  const info = useStore(useMemo(() => liveSelector(sessionId, seg, run, last), [sessionId, seg, run, last]));
  const since = useStore(s => checkpointStart(s.data[sessionId]?.items ?? emptyIndex, run?.ids ?? [], from));
  const now = useTick();
  const [w, st, q, ...rest] = info.split('|');
  const waiting = w === '1';
  // The words have ended: the line waits a moment before it returns. A turn that ends right after
  // its answer (the usual end) never shows a line under it for a few frames.
  const quiet = useLinger(q === '1', QUIET_LINGER_MS);
  const head = useRef<HTMLDivElement>(null);
  const steers = useStore((s) => steersAtEnd(s, sessionId));
  useQuietSlot(head, quiet, steers);
  const stall = Number(st) || 0;
  // A command past its own time limit: the line says so, so a hung step never just counts on.
  const stalled = !waiting && stall > 0 && now >= stall;
  // Quick steps in a row: each title holds a moment instead of flickering past (waiting shows at once).
  const held = useHeld(rest.join('|'), TITLE_HOLD_MS);
  const label = useRef<HTMLSpanElement>(null);
  const ghost = useRef<HTMLSpanElement>(null);
  const cross = useCross(held, () => label.current?.offsetWidth ?? -1);
  const title = cross.now;
  const elapsed = since === undefined ? 0 : now - since;
  const steps = run?.count ?? 0;
  // A step joins the run as a new run object: the word is read again only then.
  const noun = useMemo(() => (run ? stepNoun(useStore.getState().data[sessionId]?.items ?? emptyIndex, run.ids, run.count) : 'step'), [sessionId, run]);
  // The working tiles keep their own animation: the line's ticks and title changes leave them alone.
  const tiles = useMemo(() => <Tiles size={12} />, []);
  // A new title: it is the line's own word from this frame, coming in while a copy of the old one
  // goes out over it, the two on one linear clock, so the line never stands without a word. The copy
  // lies where the old title stood, as wide as it stood (its sweep carries on where the title's own
  // is, so the word does not change tone as it becomes the copy), and is cut where the new title
  // ends: what stands after a shorter title is there at once. After a longer one the time and steps
  // glide to their new place instead of jumping there. The old width was read when the change was
  // noticed, the new one here as it arrives: never at mount, where a sent message is still in the air.
  useLayoutEffect(() => {
    const el = label.current;
    const was = cross.wide;
    const g = ghost.current;
    if (!el || !cross.n || was < 0) {
      // No line to copy from (it said "Waiting for you" a moment ago): the new title simply stands.
      if (g) g.style.display = 'none';
      return;
    }
    const wide = el.offsetWidth;
    if (g && cross.old !== null) {
      g.style.left = `${el.offsetLeft}px`;
      g.style.top = `${el.offsetTop}px`;
      g.style.width = `${was}px`;
      g.style.clipPath = wide < was ? `inset(0 ${(was - wide).toFixed(1)}px 0 0)` : '';
      // The old title's light carries on where the new one's stands: one sweep across the swap.
      const phase = Number(sweepOf(el)[0]?.currentTime ?? 0);
      for (const a of sweepOf(g)) a.currentTime = phase;
      // A longer title: the cross waits until the figures have made room (`roomWait`), the old word
      // whole and the new one unseen meanwhile, so the new words never come in under "2 steps".
      const wait = wide > was ? roomWait(wide - was, roomEase) : 0;
      if (wait) cross.waited(wait);
      play(g, [{ opacity: cross.from }, { opacity: 0 }], { duration: SWAP_CROSS_MS, delay: wait, easing: 'linear', fill: 'both' });
      play(el, [{ opacity: 1 - cross.from }, { opacity: 1 }], { duration: SWAP_CROSS_MS, delay: wait, easing: 'linear', fill: 'backwards' });
    }
    // A shorter title: the figures simply follow it (a glide from the old end left a hole after
    // the words for 180 ms). Only a longer title needs them to make room.
    // With no cross (a line still arriving takes its first title at once) there is nothing to make
    // room behind: the new words stand whole from this frame, so the figures stand at their place too.
    if (wide < was || Math.abs(was - wide) < 1 || cross.old === null) return;
    for (let n = el.nextElementSibling; n; n = n.nextElementSibling) if (n !== g) glideRoom(n, was - wide);
  }, [cross.n]); // eslint-disable-line react-hooks/exhaustive-deps
  const body = (
    <>
      {waiting ? (
        <span className="work-ind work-wait-icon">
          <Icon name="hourglass" size={13} />
        </span>
      ) : (
        <span className="work-ind">{tiles}</span>
      )}
      {waiting ? (
        <span ref={label} className="work-label work-waiting">
          Waiting for you
        </span>
      ) : (
        <span ref={label} className="work-label work-live-title shimmer truncate">
          {title}
          <Sweep text={title} />
        </span>
      )}
      {/* The title that was, going out over the new one (`useCross`): the line never stands without a word. */}
      {!waiting && cross.old !== null && (
        <span ref={ghost} key={cross.n} className="work-title-old shimmer truncate" aria-hidden>
          {cross.old}
          <Sweep text={cross.old} />
        </span>
      )}
      {elapsed >= 1000 && <span className="work-time num">{shortDuration(elapsed)}</span>}
      {steps > 0 && <span className="work-time num">{plural(steps, noun)}</span>}
      {stalled && <span className="work-time work-stall">Not answering</span>}
      {onToggle && <Icon name="caret-right" size={10} className="row-caret" />}
    </>
  );
  // One element whether or not there is anything to open yet: the line must not be made again when
  // its first step arrives, or its entrance (the words fading in last) would play a second time.
  return (
    <div ref={head} className="work-head" data-live data-quiet={quiet || undefined} role="status" aria-live="off">
      <button
        type="button"
        className="work-line work-live"
        aria-expanded={onToggle ? open : undefined}
        data-static={!onToggle || undefined}
        tabIndex={onToggle && !quiet ? undefined : -1}
        onClick={onToggle}
      >
        {body}
      </button>
      <span className="work-band" aria-hidden />
      <span className="work-fade" aria-hidden />
    </div>
  );
}
