import { play, reducedMotion } from '@/lib/motion';
import { DOCK_GLIDE_EASE, DOCK_GLIDE_MS } from '@/features/session/dock-glide';
import { bezier } from './signal-shape';

/**
 * The dock's one clock. The composer's stack (the prompt cards, the strips, the queue tray) stands
 * on the pane's top edge and grows upward: when the tray gets a row, loses one, comes or goes, the
 * layout takes its final shape in that frame and everything that moved is drawn where it stood and
 * glides to its place on this timing (a longer time for a longer way, `glideMs`, the same for all
 * that move together), by translate only (on the compositor). The conversation's end
 * follows on the same timing (Timeline.tsx, the dock's taller and shorter branches), so the tray,
 * the strips and the last line of the conversation travel as one.
 */
export const STACK_MS = DOCK_GLIDE_MS;
export const STACK_EASE = DOCK_GLIDE_EASE;
/** The same curve, worked out (for a glide that carries on from where it stands). */
const curve = bezier(0.32, 0.72, 0, 1);

/** Up to this travel (px) the dock keeps its own `STACK_MS`: a queue row, a strip, a short card. */
export const GLIDE_NEAR = 72;
/** The longest the dock's clock gets, whatever the way (ms). */
export const GLIDE_MAX_MS = 700;

/**
 * The dock's clock for a glide of `travel` px: one rule for everything that glides, and whatever moves
 * as one is given the same time: the queue tray, its rows and the strips above by the dock's change of
 * height, the conversation's end by its own way (which is that change wherever the conversation fills
 * the view; a short one comes less and keeps its short clock). Up to `GLIDE_NEAR` it is the dock's own
 * 260 ms; further, the time grows with the square root of the way, so the fastest frame grows only
 * with its root. The curve's steepest stretch (16 % in) runs at 4.2 times its mean speed: a 473 px
 * card leaving took 112 px in one frame in 260 ms (68 px: 16 px), and takes about 50 in 665 ms.
 * Never past `GLIDE_MAX_MS`.
 */
export function glideMs(travel: number): number {
  const a = Math.abs(travel);
  if (!(a > GLIDE_NEAR)) return STACK_MS;
  return Math.min(GLIDE_MAX_MS, Math.round(STACK_MS * Math.sqrt(a / GLIDE_NEAR)));
}

/** A glide's curve: what the compositor is given, and the same worked out (where a glide stands is never read from a computed style). */
export interface GlideEase {
  css: string;
  at: (u: number) => number;
}

/**
 * The curve a conversation rises on to make room for a sent message's card (Timeline.tsx). The dock's
 * own curve does most of its way in its first 80 ms (its steepest stretch runs at 4.2 times its mean
 * speed): right for a row of 28 px, but the 121 px a one-line message needs went by at up to 1,950 px/s,
 * 26 to 66 px between two presented frames, on every send. This one leaves at its mean speed (so the
 * press is answered in the first frame), peaks at 1.82 times it a quarter of the way in and lands
 * softly; with `riseMs` no frame of a 60 Hz screen moves the conversation by more than 12 px.
 */
export const RISE: GlideEase = { css: 'cubic-bezier(0.3, 0.3, 0.4, 1)', at: bezier(0.3, 0.3, 0.4, 1) };
/** `RISE`'s steepest slope (times its mean speed). */
const RISE_PEAK = 1.82;
/** The fastest a rise goes (px/ms): 12 px in a frame of 16.7 ms. */
export const RISE_SPEED = 0.72;
/** A rise never takes less, nor more (ms): a card of many lines goes faster than `RISE_SPEED` instead of dragging. */
export const RISE_MIN_MS = 240;
export const RISE_MAX_MS = 520;

/** The clock of a rise of `travel` px (ms): as long as keeps its fastest frame at `RISE_SPEED`. */
export function riseMs(travel: number): number {
  return Math.round(Math.min(RISE_MAX_MS, Math.max(RISE_MIN_MS, (Math.abs(travel) * RISE_PEAK) / RISE_SPEED)));
}

/** When (ms after its start) a rise of `travel` px on `ms` has covered `way` px of it (pure). */
export function riseReaches(travel: number, way: number, ms = riseMs(travel)): number {
  if (!(way > 0)) return 0;
  const share = Math.abs(travel) > 0 ? way / Math.abs(travel) : 1;
  if (share >= 1) return ms;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (RISE.at(mid) < share) lo = mid;
    else hi = mid;
  }
  return lo * ms;
}

/** How far a glide that started `from` px away still has to go `elapsed` ms after it started (on the dock's curve, or `ease`). */
export function glideLeft(from: number, elapsed: number, ms = STACK_MS, ease: (u: number) => number = curve): number {
  if (elapsed <= 0) return from;
  if (elapsed >= ms) return 0;
  return from * (1 - ease(elapsed / ms));
}

/**
 * How long (ms) a row gliding down `travel` px on the dock's clock keeps `ink` px of clear space
 * above the place it comes to: after that its words begin to cover the words that stood there. A
 * removed row's words (its dead copy, QueueTray `glideTray`) must be gone by then, or the two lines
 * read over each other (rows have no fill of their own): with 80 ms they did for two or three frames.
 */
export function clearFor(travel: number, ink: number, ms = STACK_MS): number {
  const reach = travel - ink;
  if (reach <= 0) return 0;
  if (reach >= travel) return ms;
  let lo = 0;
  let hi = ms;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (travel - glideLeft(travel, mid, ms) < reach) lo = mid;
    else hi = mid;
  }
  return lo;
}

/** How deep the tray is tucked behind the pane's top edge (composer.css `.cq-clip`, `.cq`). */
export const TUCK = 20;

/** What the tray adds to the dock's height: nothing when it is not there, else all but its tuck. */
export const trayShare = (clipHeight: number) => (clipHeight > 0.5 ? clipHeight - TUCK : 0);

export interface RowMove {
  /** The tray's own glide: where its top was drawn, relative to where it is now. */
  tray: number;
  /** Each row that stays: its own glide, inside the tray's (so the sum is where it stood). */
  rows: Map<string, number>;
}

/**
 * The glides for a change of the tray's rows (pure). `before` and `after` are each row's distance
 * from the tray's bottom edge (which stands on the pane and never moves), `trayBefore` and
 * `trayAfter` the tray's height (0: not there). The tray is drawn where its top stood (a new tray
 * from behind the pane: its whole height lower) and every row that was there before keeps its
 * place on screen in the first frame: its glide is its own move less the tray's. A row that is new
 * rises with the tray.
 */
export function rowMoves(before: ReadonlyMap<string, number>, after: ReadonlyMap<string, number>, trayBefore: number, trayAfter: number): RowMove {
  const tray = trayBefore > 0.5 ? trayAfter - trayBefore : trayAfter;
  const rows = new Map<string, number>();
  for (const [id, d] of after) {
    const was = before.get(id);
    if (was === undefined) continue;
    // Higher above the bottom edge is higher on screen: the row moved up by (d - was).
    const own = d - was - tray;
    if (Math.abs(own) > 0.5) rows.set(id, own);
  }
  return { tray, rows };
}

/**
 * Whether frames come on time again (pure; fed the time of every animation frame). A glide on the
 * compositor keeps the wall clock: frames the window cannot present are motion nobody sees, and the
 * dock's curve does most of its way in its first 80 ms. Right after a prompt card is answered the
 * window is busy for about that long (the card's copy is drawn, then the bridge's answer brings the
 * working line, the step and the task strip, each a burst of new tiles for the GPU): measured in the
 * packaged app, two frames came, then none for 75 ms, and the conversation stood 58 px from its end in
 * one frame and 5 px from it in the next. So a glide that follows a card waits, drawn where it stood,
 * until `need` frames in a row came no more than `late` ms after the one before; after `max` ms one
 * frame within twice that is enough.
 */
export function frameGate(need = 2, late = 24, max = 240): (now: number) => boolean {
  let first = -1;
  let last = -1;
  let ok = 0;
  return (now) => {
    if (first < 0) {
      first = last = now;
      return false;
    }
    const gap = now - last;
    last = now;
    ok = gap <= late ? ok + 1 : 0;
    // Past the limit it still wants this frame to follow the one before within a frame of a slow screen:
    // the first frame after a long task (300 ms of script right after a queue row was removed) is the one
    // that draws what the task left behind, and a fold let go into it showed 8 px and then 28 px in the
    // next 7 ms. A screen that draws every 33 ms (30 Hz, a remote desktop) has no frame within `late` and
    // goes there. `whenFlowing` has the last word (its timer).
    return ok >= need || (now - first >= max && gap <= late * 2);
  };
}

/** Calls `go` once frames flow again (`frameGate`), or after `cap` ms whatever happens (a hidden window draws no frame). */
export function whenFlowing(go: () => void, cap = 400): void {
  const flows = frameGate();
  let done = false;
  const run = () => {
    if (done) return;
    done = true;
    window.clearTimeout(timer);
    go();
  };
  const timer = window.setTimeout(run, cap);
  const tick = (now: number) => {
    if (done) return;
    if (flows(now)) run();
    else requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

/** How close together (ms) held glides must be made to wait on one gate (`together`). */
const JOIN_MS = 60;
let gate: { made: number; open: boolean; go: (() => void)[] } | null = null;

/**
 * Calls `go` once frames flow again, on ONE gate for everything held within `JOIN_MS` of the first:
 * the tray, its rows, its dead copy and the strips above are held in the click's commit, the
 * conversation's end in the observer of the frame after, and with a gate each they set off a frame
 * apart (the conversation's end and the tray's edge two clocks again). Opened, they all start in
 * the same frame.
 */
export function together(go: () => void, now = performance.now()): void {
  if (!gate || gate.open || now - gate.made > JOIN_MS) {
    const g = { made: now, open: false, go: [] as (() => void)[] };
    gate = g;
    whenFlowing(() => {
      g.open = true;
      if (gate === g) gate = null;
      for (const f of g.go) f();
    });
  }
  gate.go.push(go);
}

/**
 * Holds animations made for a change at their first frame (paused) and plays them from their start
 * when frames flow again (`together`): for what moves beside the dock's glides but is no glide of
 * its own (the folding tray's dead copy, its words going).
 */
export function holdTogether(anims: (Animation | null | undefined)[]): void {
  const all = anims.filter((a): a is Animation => !!a);
  if (!all.length) return;
  for (const a of all) a.pause();
  together(() => {
    for (const a of all) if (a.playState === 'paused') a.play();
  });
}

interface Run {
  from: number;
  t0: number;
  /** Its clock (`glideMs`). */
  ms: number;
  anim: Animation;
  /** Drawn where it stood and not started yet (it waits for the page, `whenFlowing`). */
  held: boolean;
  /** What is held and let go with it (the live line's hold while the conversation comes down). */
  beside: Animation[];
  /** Its curve when it is not the dock's (`GlideOpts.ease`). */
  ease?: GlideEase;
  /** A follow (`followY`): a critically damped spring of frequency `w` (rad/s) from `from` at `v0` px/s, in place of the dock's curve. */
  spring?: { w: number; v0: number };
  /** The follow's path as laid down (`followPath`): where it stands and how fast, every `SPRING_STEP_MS`. */
  path?: { xs: number[]; vs: number[] };
  /** The room the follow had under the newest words (`FollowLimit.max`; none: no bound). */
  room?: number;
}

/**
 * Where a critically damped spring toward 0 stands `t` s after it left `x0` at `v0` px/s, and its
 * speed then (exact: `x(t) = (x0 + (v0 + w x0) t) e^(-wt)`).
 */
export function springAt(x0: number, v0: number, w: number, t: number): { x: number; v: number } {
  if (t <= 0) return { x: x0, v: v0 };
  const c = v0 + w * x0;
  const e = Math.exp(-w * t);
  return { x: (x0 + c * t) * e, v: (v0 - w * c * t) * e };
}

/** Under half a pixel from home and slower than this (px/s), a follow has arrived. */
const SPRING_REST_V = 6;
/** One keyframe per this many ms of a follow: lines between them stay within a hundredth of a pixel of the curve's own path at the speeds a conversation moves. */
const SPRING_STEP_MS = 12;
/** The longest a follow is laid down for (ms); its tail is a few tenths of a pixel by then. */
const SPRING_MAX_MS = 1600;
/** A follow's first frame as the compositor reads it: up to its second sample (ms). */
const FIRST_FRAME_MS = 24;

/** The fastest a follow moves (px/s): 12 px in a frame of 60 Hz, as a rise (`RISE_SPEED`). */
export const FOLLOW_VMAX = RISE_SPEED * 1000;

/**
 * The path a follow takes (pure): a critically damped spring of frequency `w` from `x0` at `v0` px/s
 * home to 0, never faster than `vmax`: where the spring would go faster it keeps `vmax` until the
 * spring itself slows below it. Sampled every `SPRING_STEP_MS` (`xs`, and the speed there, `vs`), as
 * keyframes played linearly between, so the compositor runs it.
 *
 * Without the bound, a block that opened at once (a heading with its air, a list, a code block: 60
 * to 78 px) took a stiffness in proportion to its way and left at the speed that takes the excess
 * home at once (`followStart`): about 830 px/s, 14 px in a frame of 60 Hz, and more where the follow
 * still carried the last block's speed. Bounded, what the block adds comes over its next frames at no
 * more than 12 px a frame; the room under the newest words takes the lag (`FollowLimit`), and the
 * reveal does not open the next block before it fits (smooth.ts, `followOwed`).
 */
export function followPath(x0: number, v0: number, w: number, vmax = FOLLOW_VMAX, firstV = vmax): { frames: Keyframe[]; ms: number; xs: number[]; vs: number[] } {
  let x = x0;
  let v = Math.max(-vmax, Math.min(vmax, v0));
  const xs = [x];
  const vs = [v];
  let ms = 0;
  // Until it has arrived: a long way at the bound takes longer than `SPRING_MAX_MS` (1,500 px at 720 px/s is
  // 2.1 s), and a path cut there took the rest in its last frame (348 px).
  const until = SPRING_MAX_MS + (Math.abs(x0) / vmax) * 1000;
  while (ms < until) {
    // `firstV`: over its first frame (two samples, as the compositor reads between them) only its displacement
    // is bounded, when a cut already moved the conversation in that frame; its speed stays the hurried one, so
    // it leaves at once after (stood still and left from rest, the newest line sat on the dock's edge longer).
    const capX = (ms < FIRST_FRAME_MS ? Math.min(vmax, firstV) : vmax) / 1000;
    for (let k = 0; k < SPRING_STEP_MS; k++) {
      // Held at the bound while the spring would go faster still, else its own exact step (never more than the bound in it).
      const a = -w * w * x - 2 * w * v;
      let dx: number;
      if (Math.abs(v) >= vmax && Math.sign(a) === Math.sign(v)) dx = v / 1000;
      else {
        const s = springAt(x, v, w, 0.001);
        dx = s.x - x;
        v = Math.max(-vmax, Math.min(vmax, s.v));
      }
      x += Math.max(-capX, Math.min(capX, dx));
    }
    ms += SPRING_STEP_MS;
    xs.push(x);
    vs.push(v);
    if (Math.abs(x) < 0.25 && Math.abs(v) < SPRING_REST_V) break;
  }
  xs[xs.length - 1] = 0;
  vs[vs.length - 1] = 0;
  const frames: Keyframe[] = xs.map((p, i) => (i === xs.length - 1 ? { translate: '0 0', offset: 1 } : { translate: `0 ${p.toFixed(2)}px`, offset: (i * SPRING_STEP_MS) / ms }));
  return { frames, ms, xs, vs };
}

/** Where a laid-down path stands `elapsed` ms in (`at`: positions, or speeds), linearly between its samples as the compositor plays it. */
function onPath(at: number[], elapsed: number): number {
  const u = Math.max(0, elapsed) / SPRING_STEP_MS;
  const i = Math.floor(u);
  if (i >= at.length - 1) return at[at.length - 1];
  return at[i] + (at[i + 1] - at[i]) * (u - i);
}

/**
 * The path of a follow as keyframes (pure): `translate` from `x0` at `v0` px/s home to 0 on a
 * critically damped spring of frequency `w`, sampled every `SPRING_STEP_MS` and played linearly
 * between, so the compositor runs the spring itself. `ms` is how long it lasts.
 */
export function springPath(x0: number, v0: number, w: number): { frames: Keyframe[]; ms: number } {
  let ms = SPRING_STEP_MS;
  while (ms < SPRING_MAX_MS) {
    const s = springAt(x0, v0, w, ms / 1000);
    if (Math.abs(s.x) < 0.25 && Math.abs(s.v) < SPRING_REST_V) break;
    ms += SPRING_STEP_MS;
  }
  const frames: Keyframe[] = [];
  for (let t = 0; t < ms; t += SPRING_STEP_MS) frames.push({ translate: `0 ${springAt(x0, v0, w, t / 1000).x.toFixed(2)}px`, offset: t / ms });
  frames.push({ translate: '0 0', offset: 1 });
  return { frames, ms };
}

const runs = new WeakMap<Element, Run>();

/**
 * Who wants to know, in the frame it is made, that `el` has a new glide or follow (flight.ts: a sent card
 * that rides the conversation's rise is aimed at it right then; a timer or the next frame came too late on
 * a busy page, and the card opened where its row would rest, over the conversation still rising).
 */
const runWatchers = new Set<(el: Element) => void>();
export function onRun(fn: (el: Element) => void): () => void {
  runWatchers.add(fn);
  return () => void runWatchers.delete(fn);
}
function madeRun(el: Element) {
  for (const fn of runWatchers) {
    try {
      fn(el);
    } catch {
      /* a watcher's fault is its own */
    }
  }
}

const alive = (r: Run | undefined): r is Run => !!r && (r.anim.playState === 'running' || r.anim.playState === 'paused');

/**
 * Where a run is drawn at `now`, from its own start: the animation's start time once it has one. A
 * started animation is pending until the frame that first draws it and holds its first keyframe till
 * then: on a busy page that frame came 130 ms after the glide was made, and a reading from the moment
 * it was made said 74 px of it were gone while it was still drawn whole (Timeline.tsx keeps the
 * layout's end by it: the view went 74 px too far and was clamped back frame by frame).
 */
function leftOf(r: Run, now: number, ahead = false): number {
  if (r.held) return r.from;
  const start = r.anim.startTime;
  // Pending: still where it stood. (A stand-in without a timeline of its own, in tests: from when it was made.)
  // Asked ahead (`drawnYAhead`): from the frame after the one it was made in, where a pending start lands.
  if (start === null && !ahead) return r.from;
  // Asked ahead of a run still pending: it starts in the frame after the later of when it was made and now (a
  // busy page holds a start back; counted from when it was made, a card aimed at it opened 90 px over its row, N2b).
  const elapsed = now - (typeof start === 'number' ? start : ahead && start === null ? Math.max(r.t0, performance.now()) + PENDING_START : r.t0);
  if (r.path) return elapsed >= r.ms ? 0 : onPath(r.path.xs, elapsed);
  if (r.spring) return elapsed >= r.ms ? 0 : springAt(r.from, r.spring.v0, r.spring.w, elapsed / 1000).x;
  return glideLeft(r.from, elapsed, r.ms, r.ease?.at);
}

/** How fast a run moves at `now` (px/s, toward its place negative when it is drawn lower): a follow carries it on. */
function speedOf(r: Run, now: number): number {
  if (r.held) return 0;
  const start = r.anim.startTime;
  if (start === null) return r.spring?.v0 ?? 0;
  const elapsed = now - (typeof start === 'number' ? start : r.t0);
  if (elapsed >= r.ms) return 0;
  if (r.path) return onPath(r.path.vs, elapsed);
  if (r.spring) return springAt(r.from, r.spring.v0, r.spring.w, Math.max(0, elapsed) / 1000).v;
  // The dock's curve, by its slope over two milliseconds.
  return (glideLeft(r.from, elapsed + 1, r.ms, r.ease?.at) - glideLeft(r.from, Math.max(0, elapsed - 1), r.ms, r.ease?.at)) / (elapsed >= 1 ? 2 : 1) * 1000;
}

/**
 * Whether a glide or follow on `el` is under way or still waits to set off (held at its first frame,
 * `hold`): a glide that replaced another counts, so whoever waits for the end of the one it replaced
 * (the tray's list keeping its overflow visible) waits on.
 */
export function gliding(el: Element | null | undefined): boolean {
  return !!el && alive(runs.get(el));
}

/** How far from its place a glide on `el` is drawn right now (0: none, or it is over). Worked out from its own start. */
export function drawnY(el: Element | null | undefined, now = performance.now()): number {
  const r = el ? runs.get(el) : undefined;
  if (!alive(r)) return 0;
  return leftOf(r, now);
}

/**
 * Where `el` will be drawn at a time to come (px from its place): `drawnY`, except that a run still pending
 * (made in this frame, its start not yet reported) is counted from the next frame, where its start lands. For a sent card that opens where its row will be drawn and rides the rest of the rise (flight.ts
 * `rideOf`): asked right after the rise was made, `drawnY` says it stands still for ever.
 */
/** A run made in a frame starts in the next one (ms after it was made, at 60 Hz). */
const PENDING_START = 1000 / 60;

/** Whether the glide or follow of `el` is made but its start not yet known (it has not drawn its first frame). */
export function runPending(el: Element | null | undefined): boolean {
  const r = el ? runs.get(el) : undefined;
  return alive(r) && !r.held && r.anim.startTime === null;
}

export function drawnYAhead(el: Element | null | undefined, at: number): number {
  const r = el ? runs.get(el) : undefined;
  if (!alive(r)) return 0;
  return leftOf(r, at, true);
}

export interface GlideOpts {
  /**
   * Its clock (ms). What glides together is given the same, from the dock's change of height
   * (`glideMs(change)`); left out, the glide's own way decides (`glideMs(from)`).
   */
  ms?: number;
  /** Its curve, when it is not the dock's (a conversation rising for a sent card: `RISE`). */
  ease?: GlideEase;
  /** Wait, drawn where it stood, until frames flow again (`whenFlowing`): for a glide that follows a prompt card leaving. */
  hold?: boolean;
  /** Animations that share the glide's start: held with it, let go with it, cancelled with it. */
  beside?: () => (Animation | null)[];
}

/**
 * Draws `el` `d` px lower than its place (negative: higher) and glides it home on the dock's
 * clock (`opts.ms`). A glide still under way on it (or one that still waits) carries on from where
 * it stands, worked out from its own start and its own clock (never read from a computed style).
 */
export function glideY(el: Element | null | undefined, d: number, now = performance.now(), opts: GlideOpts = {}): Animation | null {
  if (!el || reducedMotion()) return null;
  const prev = runs.get(el);
  let from = d;
  // What keeps its place against the run (a row's ride, a follow's hold on the live line) goes on on the
  // run's own clock unless this glide waits for the page: the thing then stays where it is drawn and moves
  // with this glide less what the old run had left. Cancelled, it jumped by that remainder (several px, up
  // to a line, on most steers while text streams). A held glide stands still, so its holds go with it.
  const kept: Animation[] = [];
  let prevLeft = 0;
  if (alive(prev)) {
    prevLeft = leftOf(prev, now);
    from += prevLeft;
    prev.anim.cancel();
    for (const a of prev.beside) {
      if (rides.has(a) || (!opts.hold && riding.has(a))) kept.push(a);
      else a.cancel();
    }
  }
  runs.delete(el);
  if (Math.abs(from) < 0.5) return null;
  const ms = opts.ms ?? glideMs(from);
  const anim = play(el, [{ translate: `0 ${from.toFixed(2)}px` }, { translate: '0 0' }], { duration: ms, easing: opts.ease?.css ?? STACK_EASE });
  if (!anim) return null;
  const run: Run = { from, t0: now, ms, anim, held: !!opts.hold, ease: opts.ease, beside: (opts.beside?.() ?? []).filter((a): a is Animation => !!a) };
  // A glide that holds the live line itself (the dock's, Timeline.tsx) takes over from the follow's hold.
  // Any other takes the follow's hold onto its own clock and curve: what the hold had left (the follow's
  // remainder, its share) goes home with this glide, so the live line moves by this glide's own way only.
  // Left on the follow's path while the conversation went on the dock's front-loaded curve, the line was
  // drawn the difference off its place (up to a large share of the remainder) when the dock grew mid-follow.
  for (const a of kept) {
    const h = riding.get(a);
    if (!h) continue;
    a.cancel();
    if (run.beside.length) continue;
    // Its own remainder: its scale of the run it rides, never a share of the host's remainder (a glide that replaced
    // a glide held the line by a hold made from the follow alone, and the line jumped by the first glide's part).
    const y = h.scale * prevLeft;
    if (Math.abs(y) < 0.5) continue;
    const b = play(h.el, [{ translate: `0 ${y.toFixed(2)}px` }, { translate: '0 0' }], { duration: ms, easing: opts.ease?.css ?? STACK_EASE });
    if (!b) continue;
    riding.set(b, { el: h.el, scale: y / from });
    h.el.setAttribute('data-riding', '');
    const off = () => {
      if (!h.el.getAnimations().some((x) => x !== b && riding.has(x) && x.playState === 'running')) h.el.removeAttribute('data-riding');
    };
    b.finished?.then(off, off);
    run.beside.push(b);
  }
  runs.set(el, run);
  madeRun(el);
  if (run.held) {
    // Paused at its first frame: the thing is drawn where it stood.
    const all = [anim, ...run.beside];
    for (const a of all) a.pause();
    together(() => {
      if (runs.get(el) !== run || !run.held) return;
      run.held = false;
      run.t0 = performance.now();
      for (const a of all) if (a.playState === 'paused') a.play();
    });
  }
  return anim;
}

/**
 * Keeps `el`, which stands inside `host`, still on screen for the rest of the glide or follow under way
 * on `host`: the host's own path the other way, on the host's own clock, both on the compositor. For a
 * sent card's row that takes over from its flying copy while the conversation still rises (flight.ts
 * `land`): the copy stood where the row rests, and a row brought there by a glide of its own (200 ms on
 * another curve, against a conversation still moving) dipped 1 to 3 px and came back. Null when no
 * glide runs on `host`, or it still waits (`hold`).
 */
export function rideAgainst(host: Element | null | undefined, el: Element | null | undefined): Animation | null {
  const r = host ? runs.get(host) : undefined;
  if (!el || !alive(r) || r.held) return null;
  const effect = r.anim.effect as KeyframeEffect | null;
  const keys = effect?.getKeyframes?.();
  const timing = effect?.getTiming?.();
  if (!effect || !keys?.length || !timing) return null;
  const back: Keyframe[] = keys.map((k) => {
    const y = parseFloat(String(k.translate ?? '0 0').trim().split(/\s+/)[1] ?? '0') || 0;
    return { offset: k.offset, translate: `0 ${(-y).toFixed(2)}px` };
  });
  const a = play(el, back, { duration: Number(timing.duration) || r.ms, easing: timing.easing ?? 'linear' });
  if (!a) return null;
  // Its start is the host's: one clock (a host still pending starts with it, in the frame that first draws both).
  if (r.anim.startTime !== null) a.startTime = r.anim.startTime;
  rides.add(a);
  r.beside.push(a);
  return a;
}

/**
 * Rides (`rideAgainst`): never cancelled by the glide or follow that replaces the run they ride. The
 * host carries on from where it is drawn and the ride keeps the old run's path to its end, so the row
 * stays continuous (on screen: the host's new path less what the old one had left) and ends at 0 with
 * the old run. Cancelled with it, the row stepped down by the old run's remainder in that frame.
 */
const rides = new WeakSet<Animation>();

/**
 * A ride goes on on `el`, from where it stands on its own clock: for a sent card's real row that takes
 * the place of the stand-in it rode on (timeline/stand-in.ts) while the conversation still rises. Null
 * when the ride is over.
 */
export function rideOn(ride: Animation | null | undefined, el: Element | null | undefined): Animation | null {
  const effect = ride?.effect as KeyframeEffect | null | undefined;
  if (!ride || !el || !effect || ride.playState !== 'running' || ride.startTime === null || effect.getComputedTiming?.().progress == null) return null;
  const timing = effect.getTiming();
  const a = play(el, effect.getKeyframes().map((k) => ({ offset: k.offset, translate: k.translate })), { duration: Number(timing.duration) || 0, easing: timing.easing ?? 'linear' });
  if (!a) return null;
  a.startTime = ride.startTime;
  rides.add(a);
  return a;
}

/** The time of the frame being made (the document timeline's), else now: where every animation of this frame is read. */
export function frameTime(): number {
  const t = typeof document !== 'undefined' ? document.timeline?.currentTime : null;
  return typeof t === 'number' ? t : performance.now();
}

/** How far a follow may draw the newest words below their place, and from where it hurries (px). */
export interface FollowLimit {
  /** Never further than this (the room between the newest words at rest and the dock's top edge). */
  max: number;
  /** Beyond this the follow leaves with the speed that takes the excess home at once (an exponential start). */
  easy: number;
}

/**
 * Where a follow starts (pure): at most `max` px lower than its place, and when it starts more than
 * `easy` px low, it leaves at least as fast as a critically damped spring of frequency `w` that has the
 * excess already under way (`v0 <= -w * (from - easy)`): from rest, such a spring hardly moves for its
 * first 30 ms, and two blocks opened a few frames apart (a heading and the paragraph under it) stacked
 * up to 95 px, the newest line drawn under the composer's edge (r02, 9 of 1,094 frames). `max` is the
 * last guard: a start beyond it takes the excess in its first frame (a few px, rarely), since a line
 * being written is never hidden.
 */
export function followStart(from: number, v0: number, w: number, limit: FollowLimit): { from: number; v0: number } {
  let x = from;
  if (x > limit.max) x = Math.max(0, limit.max);
  let v = v0;
  const over = x - limit.easy;
  if (over > 0) v = Math.min(v, -w * over);
  // Never faster than reaches home without passing it (a critically damped spring overshoots when v0 < -w x).
  if (x > 0) v = Math.max(v, -w * x);
  // Cut to the room, the conversation already moves by the cut in this frame: the follow's first frame is
  // bounded by what is left of the frame's 12 px (`followPath`'s `firstV`), its hurried speed kept after it.
  return { from: x, v0: v };
}

/** Frames a second the follow's bound is reckoned in (a 60 Hz screen). */
const FRAME_HZ = 60;

/**
 * Draws `el` `d` px lower than its place (negative: higher) and lets it follow home on a critically
 * damped spring of frequency `w`, on the compositor. Unlike `glideY` it keeps its speed: a follow or
 * a glide still under way on `el` is carried on from where it stands AND how fast it moves, so a
 * conversation that grows a line at a time while its end is kept (streamed text) rises at one even
 * pace instead of a fresh start of the dock's curve per line, which kicks forward each time. Its
 * fastest frame for a step from rest is `d * w / e` per second: 28 px at w = 10 is 103 px/s, under
 * 2 px a frame at 60 Hz. `stiff` is `w`, or a rule that gives it for the whole way (`from`).
 */
export function followY(el: Element | null | undefined, d: number, now = frameTime(), stiff: number | ((from: number) => number) = 10, limit?: FollowLimit, hold?: FollowHold, shown = false): Animation | null {
  if (!el || reducedMotion()) return null;
  const prev = runs.get(el);
  let from = d;
  let v0 = 0;
  if (alive(prev)) {
    from += leftOf(prev, now);
    v0 = speedOf(prev, now);
    prev.anim.cancel();
    // A row's ride goes on on its own clock (`rideAgainst`); a hold on the live line is this follow's to make again.
    for (const a of prev.beside) if (!rides.has(a)) a.cancel();
  }
  runs.delete(el);
  const stiffAt = (x: number) => (typeof stiff === 'number' ? stiff : stiff(x));
  // Cut to the room first: the bounds on the start's speed are worked out with the stiffness of the way
  // it really goes. With the stiffness of the uncut way (a 100 px way cut to 30 at -900 px/s) the spring
  // was let leave faster than one of its own stiffness reaches home without passing it: 13 px past.
  // The uncut way goes in: `followStart` cuts it itself and bounds the first frame by the cut (a start
  // cut here first left it nothing to see, and a block taller than the room moved the cut plus a frame
  // of follow in one frame: 20 to 26 px).
  let cut = 0;
  if (limit) {
    const x = from > limit.max ? Math.max(0, limit.max) : from;
    cut = Math.max(0, from - x);
    ({ from, v0 } = followStart(from, v0, stiffAt(x), limit));
  }
  if (Math.abs(from) < 0.5 && Math.abs(v0) < SPRING_REST_V) return null;
  const w = stiffAt(from);
  // Never faster than `FOLLOW_VMAX`: a block that opened at once comes in over its next frames. Its first
  // frame has already moved by the cut: it moves no more than the rest of a frame's bound in it.
  // A cut of 12 px or more is over the bound whatever the follow does: it leaves at once (stood still for
  // its first frame, it left from rest and the newest line sat on the dock's edge some frames longer).
  // Only a follow with a room is bounded: the room takes the lag the bound leaves. Without one (a race's
  // column has no dock, a take leaves its follow uncut) it is the spring itself: bounded, 200 px of growth
  // stood below its place for 238 ms where the spring takes 85.
  const vmax = limit ? FOLLOW_VMAX : Infinity;
  const firstV = !limit ? Infinity : cut > 0 && cut * FRAME_HZ < FOLLOW_VMAX ? FOLLOW_VMAX - cut * FRAME_HZ : FOLLOW_VMAX;
  const path = followPath(from, v0, w, vmax, firstV);
  const anim = play(el, path.frames, { duration: path.ms, easing: 'linear' });
  if (!anim) return null;
  // Started on this frame's clock, not pending: a pending animation holds its first keyframe until the
  // frame after, and a line that came every few frames held the conversation still for one frame in
  // each (the page read 6, 0, 7, 0 px) and then made it up. Its start known, the next frame moves on.
  // `shown`: from the frame that first shows it instead (pending), as a glide made in the same commit is
  // (a taken steer's row, User.tsx): when that frame reaches the screen 40 ms late, a follow on this
  // frame's clock is 40 ms along in it while the row's glide has not begun (the conversation above
  // stepped 29 to 45 px at a take, the card with it).
  const onFrame = !shown && typeof document !== 'undefined' && typeof document.timeline?.currentTime === 'number';
  if (onFrame) anim.startTime = now;
  const beside: Animation[] = [];
  if (hold && hold.share > 0) {
    // The same path the other way, scaled: on the same clock, so what it holds stands still on screen
    // (all of it at `share` 1) while everything around it follows.
    const back = path.frames.map((f) => ({ ...f, translate: `0 ${(-parseFloat(String(f.translate).split(' ')[1]) * hold.share).toFixed(2)}px` }));
    const h = play(hold.el, back, { duration: path.ms, easing: 'linear' });
    if (h) {
      if (onFrame) h.startTime = now;
      hold.el.setAttribute('data-riding', '');
      riding.set(h, { el: hold.el, scale: -hold.share });
      // The mark stays only while another follow's hold rides the same row: never for another animation
      // that happens to be on it (the dock's glide puts the live line's own hold there, and the line kept
      // the riding row's opaque ink after both were over).
      const off = () => {
        if (!hold.el.getAnimations().some((a) => a !== h && riding.has(a) && a.playState === 'running')) hold.el.removeAttribute('data-riding');
      };
      h.finished.then(off, off);
      beside.push(h);
    }
  }
  runs.set(el, { from, t0: now, ms: path.ms, anim, held: false, beside, spring: { w, v0 }, path: { xs: path.xs, vs: path.vs }, room: limit ? limit.max : Infinity });
  madeRun(el);
  return anim;
}

/** What a follow under way still owes (`followOwed`). */
export interface FollowOwed {
  /** How far it still draws the conversation below its place (px). */
  owed: number;
  /** The room it had between the newest words and the dock's top edge (px; Infinity: no bound). */
  room: number;
  /** In how many ms its own path is down to `x` px (0: it is already; Infinity: never within its path). */
  until: (x: number) => number;
}

/**
 * How far the conversation `el` is still drawn below its place by its follow (px), the room it had
 * between its newest words and the dock's top edge, and when its own path is down to a given way; null
 * when no follow is under way on it (it arrived, a glide of the dock took its place, the view is gone).
 * The reveal reads it before it opens the next line of a streamed text (smooth.ts): a block of 60 to 78
 * px that opened while the follow still owed some way did not fit the room, and the follow took the
 * excess in one frame. Per conversation (a race shows two): one stream's follow never holds the other's.
 */
export function followOwed(el: Element | null | undefined, now = frameTime()): FollowOwed | null {
  if (!el || !el.isConnected) return null;
  const r = runs.get(el);
  if (!alive(r) || !r.path) return null;
  const xs = r.path.xs;
  const start = r.anim.startTime;
  const elapsed = r.held || start === null ? 0 : now - (typeof start === 'number' ? start : r.t0);
  return {
    owed: leftOf(r, now),
    room: r.room ?? Infinity,
    until: (x) => {
      if (leftOf(r, now) <= x) return 0;
      for (let i = Math.max(0, Math.floor(elapsed / SPRING_STEP_MS)); i < xs.length; i++) if (xs[i] <= x) return Math.max(0, i * SPRING_STEP_MS - elapsed);
      return Infinity;
    },
  };
}

/** The holds a follow put on a row it keeps in place (`followY`, `data-riding`): the row, and the hold as a scale of the run it rides (its value is that times the run's remainder). */
const riding = new WeakMap<Animation, { el: Element; scale: number }>();

/** Something inside a follow that keeps its place on screen (`followY`): `share` of the follow is taken back on it (1: all). */
export interface FollowHold {
  el: Element;
  share: number;
}

/**
 * What stands above the tray in the dock and moves with it: the composer's strips before the tray,
 * and the prompt cards before the composer. Laid-out boxes only (a menu that floats is anchored to
 * the pane, which does not move).
 */
export function aboveTray(clip: HTMLElement): HTMLElement[] {
  const out: HTMLElement[] = [];
  const take = (from: Element | null) => {
    for (let n = from?.previousElementSibling ?? null; n; n = n.previousElementSibling) {
      if (!(n instanceof HTMLElement) || n.classList.contains('ghost')) continue;
      const pos = getComputedStyle(n).position;
      if (pos === 'absolute' || pos === 'fixed') continue;
      out.push(n);
    }
  };
  take(clip);
  take(clip.parentElement);
  return out;
}
