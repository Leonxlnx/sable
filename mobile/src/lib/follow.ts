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
