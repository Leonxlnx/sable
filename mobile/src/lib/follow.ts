/**
 * Whether the conversation goes to its newest line for a message: only one this phone itself sent
 * or steered just now. A queued message the desktop starts when a turn ends, or a message another
 * client sent, leaves a reader scrolled up where they are (review wave 10, #12).
 *
 * The composer marks a send before it goes (its message can land before the answer comes back);
 * a send the desktop queued or refused takes its mark back; the conversation takes the mark when the
 * new message shows. A mark is good for a short while only.
 */
import { onForget } from './forget';

/** How long a send keeps its mark (a slow desktop answers within this). */
export const SENT_HERE_MS = 20_000;
const marks = new Map<string, number>();

/** This phone is sending (or steering) a message into `sid` now. */
export function sentHere(sid: string, now = Date.now()) {
  marks.set(sid, now);
}

/** The send did not become a message now (queued, refused, failed): its mark goes. */
export function notSentHere(sid: string) {
  marks.delete(sid);
}

/** A new message showed in `sid`: whether this phone sent it just now (the mark is used up either way). */
export function takeSentHere(sid: string, now = Date.now()): boolean {
  const at = marks.get(sid);
  if (at === undefined) return false;
  marks.delete(sid);
  return now - at <= SENT_HERE_MS;
}

onForget(() => marks.clear());

/**
 * Following the newest line while it is written (2.34). The conversation used to be put at its end the
 * moment a line wrapped: 26 to 32 px in one frame, some ten times a second while an answer streamed.
 * Now the view travels there: each frame it covers a share of what is left (a time constant of
 * `FOLLOW_TAU_MS`), never slower than `FOLLOW_MIN` px per ms, so a steady stream reads as one slow,
 * even scroll and a single new line settles in about a fifth of a second. Growth past `FOLLOW_JUMP`
 * (the chat opened, a long message was sent) is no travel: the view is simply at the end.
 */
export const FOLLOW_TAU_MS = 85;
export const FOLLOW_MIN = 0.04;
/** 2.35: most of a screen. A code block or a table that lands at once is travelled to on the same clock (at 150 the
 * view stepped there, block after block, through a long answer); only growth past a screen is no travel. */
export const FOLLOW_JUMP = 560;

/** How far the view moves this frame: `left` px to the end, `dt` ms since the last frame. Never past the end. */
export function followStep(left: number, dt: number): number {
  if (left <= 0) return 0;
  const step = Math.max(FOLLOW_MIN * dt, left * (1 - Math.exp(-dt / FOLLOW_TAU_MS)));
  return left - step < 0.5 ? left : step;
}

/**
 * Following a stream at its own pace (cook r09, film M06). The travel above covered a share of what was
 * left each frame, so every new line was a glide of its own: fast, then still, ten times a second (a
 * sawtooth of 3 to 18 px a frame) and the line being written bobbed some 75 px at reading height. Now the
 * view moves at one speed that tracks the growth: the rate the conversation grows at (averaged over
 * `FOLLOW_RATE_MS`), plus a gentle correction toward a small lag held under way (`FOLLOW_HOLD`, about half a
 * line, so a wrapping line never makes it touch the end and stop), its speed eased (`FOLLOW_ACCEL_MS`) and
 * never more than `FOLLOW_STEP_MAX` px in one frame. A new line is then a line under the last, not a jolt,
 * and everything above it rises at the stream's own even pace. When the growth stops the hold goes with the
 * rate, so the view still comes to rest exactly at the end.
 */
export const FOLLOW_STEP_MAX = 7;
/**
 * cook r11: the follow is timed by the clock, never by the frame (critic r16 #2: at 120 Hz the bound of 7 px a
 * FRAME let it run twice as fast as at 60 Hz, 6 to 7 px in single 8 ms frames). Its speed never passes
 * `FOLLOW_SPEED_MAX` px per ms (7 px a frame at 60 Hz, 3.5 at 120), and a late frame never steps more than
 * `FOLLOW_STEP_MAX`, so 60 and 120 Hz show the same motion.
 */
export const FOLLOW_SPEED_MAX = 0.42;
/** cook r11: further behind than `FOLLOW_BEHIND` px (a table or a code block landed at once) it may go up to
 *  `FOLLOW_SPEED_CATCH` (8 px a frame at 60 Hz, still within the bound), so the newest line never sinks under the bar. */
export const FOLLOW_BEHIND = 64;
export const FOLLOW_SPEED_CATCH = 0.48;
/** cook r11: averaged over a second, the rate is the stream's own, not the last line's: a line is 26 px at once. */
export const FOLLOW_RATE_MS = 900;
/** cook r11: the lag held under way covers more of the stream's own pauses (a line every 150 to 350 ms): held at 16 px,
 *  the view caught up between lines and stood still for 5 to 10 frames before every new one (M06); held higher, the
 *  newest line sank toward the bar (34 px put it under the bar's top at 120 Hz; 22 left too little room for a table
 *  landing at once, round 11 part two). */
export const FOLLOW_HOLD = 18;
/** How the hold scales with the rate (ms of growth): a slow stream keeps the view nearer its end. */
export const FOLLOW_HOLD_MS = 340;
export const FOLLOW_CORRECT_MS = 240;
export const FOLLOW_ACCEL_MS = 110;

/** A follow under way: its speed (px/ms) and the growth rate it has measured (px/ms). */
export interface FollowPace {
  v: number;
  rate: number;
}

export const followPace = (): FollowPace => ({ v: 0, rate: 0 });

/** Below this rate (px/ms) the stream is at rest: what is left is landed and the frames stop. */
export const FOLLOW_REST = 0.004;
/** More than this in one frame (px) is not the stream's own growth (a block of a stream opens 30 to 80 px at once). */
export const FOLLOW_GREW_MAX = 96;
/** At rest, this little left (px) is landed in one frame: the end never waits on how a WebView rounds a written offset. */
export const FOLLOW_LAND = 2;

/**
 * One frame of the paced follow (pure; `f` is updated): `left` px to the end, `grew` px the conversation
 * grew since the last frame, `dt` ms since it. Returns how far the view moves this frame: never past the
 * end, never faster than `FOLLOW_SPEED_MAX` and never more than `FOLLOW_STEP_MAX` in one frame.
 */
export function followFrame(f: FollowPace, left: number, grew: number, dt: number): number {
  const ms = Math.max(1, dt);
  // r09 review #3: growth larger than a stream writes in a frame (the keyboard's room, a page put before, a picture
  // that got its height) is no stream: it is followed as what is left, never read as the stream's rate
  const g = grew > FOLLOW_GREW_MAX ? 0 : Math.max(0, grew);
  f.rate += (g / ms - f.rate) * (1 - Math.exp(-ms / FOLLOW_RATE_MS));
  const hold = Math.min(FOLLOW_HOLD, f.rate * FOLLOW_HOLD_MS);
  const want = Math.max(0, f.rate + (left - hold) / FOLLOW_CORRECT_MS);
  f.v += (want - f.v) * (1 - Math.exp(-ms / FOLLOW_ACCEL_MS));
  // cook r11: far behind (a block landed) it leaves at its pace at once, not on the ease (at 120 Hz it crept away at
  // 1 to 2 px a frame for 60 ms while the table stood under the bar)
  if (left > FOLLOW_BEHIND) f.v = Math.max(f.v, want);
  if (left <= 0) return 0;
  const cap = left > FOLLOW_BEHIND ? Math.min(8, FOLLOW_SPEED_CATCH * ms) : Math.min(FOLLOW_STEP_MAX, FOLLOW_SPEED_MAX * ms);
  const step = Math.min(left, cap, Math.max(0, f.v) * ms);
  return left - step < 0.5 && left <= cap ? left : step;
}

/**
 * A follow under way (r09 review #2): where it wants the view as a float (`pos`), so it never depends on how the
 * WebView rounds a written `scrollTop` (one that truncates stood 5 to 14 px short for ever, its frames running),
 * and its pace. Made again when a follow starts.
 */
export interface FollowRun {
  pos: number;
  pace: FollowPace;
}

/**
 * One frame of a follow (pure; `r` is updated): `end` the scroll's end and `top` its offset as read now, `grew` the
 * conversation's growth since the last frame, `dt` ms since it. Answers where to write the offset (null: nowhere)
 * and whether the follow is over: at rest at the end, or a jump past `FOLLOW_JUMP`. An offset more than a pixel and
 * a half from `pos` was moved by something else (the keyboard, a jump) and is taken as it stands.
 */
export function followTick(r: FollowRun, end: number, top: number, grew: number, dt: number): { to: number | null; stop: boolean } {
  if (Math.abs(top - r.pos) > 1.5) r.pos = top;
  const rest = end - r.pos;
  if (rest > FOLLOW_JUMP) {
    r.pos = end;
    r.pace = followPace();
    return { to: end, stop: true };
  }
  const step = followFrame(r.pace, rest, grew, dt);
  let to = r.pos + step;
  if (r.pace.rate < FOLLOW_REST && end - to <= FOLLOW_LAND) to = end;
  const moved = Math.abs(to - r.pos) > 1e-6;
  r.pos = to;
  if (end - to <= 0.5 && r.pace.rate < FOLLOW_REST) {
    r.pace = followPace();
    return { to: moved ? to : null, stop: true };
  }
  return { to: moved ? to : null, stop: false };
}

/**
 * cook r11, part two: the newest line never stands under the prompt bar. When the conversation grows by a block (a
 * table's head and first row land at once, 89 px) the follow's pace cannot take it before the frame is painted, and
 * the table stood 8 to 14 px under the bar's top for some frames. So in the frame a block lands (Chat.tsx, the
 * content's observer, after the layout and before the paint) the view is moved at once by just what puts the newest
 * line `FOLLOW_CLEAR` px over the bar's top: `line` the newest line's bottom, `bar` the bar's top (viewport px),
 * `left` what is left to the end. Never past the end, nothing when it stands clear.
 */
export const FOLLOW_CLEAR = 6;
export function clearBar(line: number, bar: number, left: number): number {
  return Math.min(Math.max(0, left), Math.max(0, line - (bar - FOLLOW_CLEAR)));
}

/** Within this many px of the end the view is at the newest line. */
export const END_NEAR = 48;

/**
 * Whether the view still keeps the newest line after a scroll (review r04 #2). Near the end it does. Only
 * the person's own scroll lets go: upward while a finger is or was just down (or anywhere while the
 * newest is not mounted). The travel's own writes go downward and a tap moves nothing, so neither lets go,
 * however recent the touch (they used to: a tap during a stream stopped the view partway).
 */
export function keepsEnd(was: boolean, s: { gap: number; newest: boolean; byHand: boolean; top: number; lastTop: number }): boolean {
  if (s.gap < END_NEAR && s.newest) return true;
  if (s.byHand && (!s.newest || s.top < s.lastTop - 0.5)) return false;
  return was;
}

/**
 * The reader's own gesture (0.3.2 review #1): while a finger is down, and after a drag while its momentum still
 * runs, the conversation writes no offset of its own. Before, the immediate branch (reduced motion, a jump) wrote
 * before it looked for a finger, and a flick lost to the follow that restarted a frame after the lift. 0.3.3 review
 * #2: a drag either way. A flick toward the newest line enters the last `END_NEAR` px under its own momentum, which
 * keeps the end again (`keepsEnd`), and the next line made the follow write under that momentum; now the follow
 * waits for it to settle and goes on from where it came to rest.
 */
export interface Gesture {
  /** A finger is on the conversation. */
  down: boolean;
  /** When the last one lifted (ms, `performance.now()`). */
  at: number;
  /** The scroll offset when it went down. */
  from: number;
  /** After a drag (either way): its momentum has not settled yet. */
  settling: boolean;
  /** When the reader's scroll last moved the view (ms). */
  moved: number;
}

export const gesture = (): Gesture => ({ down: false, at: 0, from: 0, settling: false, moved: 0 });

/** Whether a gesture holds the view: nothing but the reader moves it. */
export const gestureHolds = (g: Gesture) => g.down || g.settling;

/**
 * A lift after the view moved under the finger, toward older lines or toward the newest: its momentum is the
 * reader's, wait for it. A tap (nothing moved, or a WebView's sub-pixel noise) goes on at once.
 */
export const liftWaits = (from: number, top: number) => Math.abs(top - from) > 0.5;

/** No scroll of the reader's for this long after a lift: the momentum is over (ms). */
export const SETTLE_MS = 120;
/** A momentum is never waited for longer than this (ms). */
export const SETTLE_MAX_MS = 3000;

/** Whether the momentum after a lift has settled at `now`. */
export const momentumSettled = (g: Gesture, now: number) => now - g.at >= SETTLE_MAX_MS || (now - g.at >= SETTLE_MS && now - g.moved >= SETTLE_MS);

/**
 * cook r12: a lift is a lift wherever the touch began. Every event of a touch goes to the element it began on, and an
 * event on an element no longer in the document reaches nothing above it. A finger put down on the answer being
 * written lands on words the stream replaces (the reveal writes them again as they come), so the conversation's own
 * `touchend` never came: the follow stayed held under a finger long gone (M06f: the view stood 475 px short of the end
 * at 120 Hz, where the words under the finger were replaced within the touch more often). The lift is listened for on
 * the touch's own target as well (`on` must be one function for the conversation's life: added again, it is the same
 * listener, never a second; it is told twice when the target is still in place, so it ends a press only once).
 */
export function liftTarget(target: EventTarget | null, on: (e: Event) => void): void {
  if (!target || typeof (target as Node).addEventListener !== 'function') return;
  target.addEventListener('touchend', on, { passive: true, once: true });
  target.addEventListener('touchcancel', on, { passive: true, once: true });
}

/** Whether a touch's end lifts the last finger (a second finger still on the glass keeps the press). */
export function liftEnds(e: Event): boolean {
  const t = (e as TouchEvent).touches;
  return !t || t.length === 0;
}
