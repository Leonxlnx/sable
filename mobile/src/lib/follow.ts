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
export const FOLLOW_RATE_MS = 450;
export const FOLLOW_HOLD = 16;
/** How the hold scales with the rate (ms of growth): a slow stream keeps the view nearer its end. */
export const FOLLOW_HOLD_MS = 60;
export const FOLLOW_CORRECT_MS = 300;
export const FOLLOW_ACCEL_MS = 110;

/** A follow under way: its speed (px/ms) and the growth rate it has measured (px/ms). */
export interface FollowPace {
  v: number;
  rate: number;
}

export const followPace = (): FollowPace => ({ v: 0, rate: 0 });

/** Below this speed and rate (px/ms) with nothing left, a follow has come to rest (its frames can stop). */
export const FOLLOW_REST = 0.004;

/**
 * One frame of the paced follow (pure; `f` is updated): `left` px to the end, `grew` px the conversation
 * grew since the last frame, `dt` ms since it. Returns how far the view moves this frame: never past the
 * end, never more than `FOLLOW_STEP_MAX`.
 */
export function followFrame(f: FollowPace, left: number, grew: number, dt: number): number {
  const ms = Math.max(1, dt);
  f.rate += (Math.max(0, grew) / ms - f.rate) * (1 - Math.exp(-ms / FOLLOW_RATE_MS));
  const hold = Math.min(FOLLOW_HOLD, f.rate * FOLLOW_HOLD_MS);
  const want = Math.max(0, f.rate + (left - hold) / FOLLOW_CORRECT_MS);
  f.v += (want - f.v) * (1 - Math.exp(-ms / FOLLOW_ACCEL_MS));
  if (left <= 0) return 0;
  const step = Math.min(left, FOLLOW_STEP_MAX, Math.max(0, f.v) * ms);
  return left - step < 0.5 && left <= FOLLOW_STEP_MAX ? left : step;
}

/**
 * The room the reveal is given (smooth.ts `waitForRoom`): how far under its place the newest line may stand when the
 * next line or block opens. A word or a line (30 px by the reveal's own reckoning) opens while the follow owes up to
 * 46 px, more than the lag it holds under way, so words never wait (at 40 each word waited a frame: the text came
 * every other frame); a block (64) opens once the follow owes 12 px or less, a code fence (80) once it has caught up:
 * the reveal waits at that break for a few frames at the most (smooth.ts bounds it), so a heading does not land
 * 60 px under the reading place.
 */
export const FOLLOW_ROOM = 64;

/** How long the follow takes to owe no more than `x` px when it owes `left` (ms), at its fastest. */
export function followUntil(left: number, x: number): number {
  return left <= x ? 0 : ((left - x) / FOLLOW_STEP_MAX) * (1000 / 60);
}

/** Whether a follow has nothing more to do until the conversation grows again. */
export function followRests(f: FollowPace, left: number): boolean {
  return left <= 0.5 && f.v < FOLLOW_REST && f.rate < FOLLOW_REST;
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
