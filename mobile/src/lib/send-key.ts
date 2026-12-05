/**
 * The send key from the press to the turn (2.36, review r04 #8). A send at rest turns the key into the stop
 * key in the frame of the press (no blink through the empty bar's grey disc), but until the chat is seen
 * running the key cannot stop anything: it is held, and says so (pressed, its square dim, "Sending", no
 * act). It lets go once the turn shows (the real stop key), at once when the desktop queued or refused
 * the message, a moment after the desktop accepted it with no turn seen (it ran and ended between two
 * looks), and after a while when the desktop has not answered.
 *
 * - `pressing`: from the press until the outbox has committed it and the field is cleared (a photo makes
 *   that slow); the words are still in the field and nothing may press again.
 * - `sent`: committed, the desktop's answer not here yet.
 * - `accepted`: the desktop took it; the turn has not shown.
 */
export type Hold = { phase: 'pressing' | 'sent' | 'accepted'; at: number } | null;

/** The desktop's answer is this late: the key lets go (the outbox's row says what became of it). */
export const HOLD_SENT_MS = 4000;
/** Accepted and no turn seen this long: it ran and ended between two looks. */
export const HOLD_ACCEPTED_MS = 800;

/** Whether the key stands held. Words typed after the press make it the send key again. */
export function keyHeld(hold: Hold, running: boolean, empty: boolean): boolean {
  return !!hold && !running && (hold.phase === 'pressing' || empty);
}

/** In how many ms a hold lets go by itself: 0 at once, null only on an event (the commit, an answer). */
export function holdLeft(hold: Hold, running: boolean, now: number): number | null {
  if (!hold) return null;
  if (running) return 0;
  if (hold.phase === 'pressing') return null;
  return Math.max(0, hold.at + (hold.phase === 'accepted' ? HOLD_ACCEPTED_MS : HOLD_SENT_MS) - now);
}

/** The hold after the desktop's answer to the send: accepted (a turn comes), or let go (queued, refused, failed). */
export function holdAnswered(hold: Hold, accepted: boolean, now: number): Hold {
  if (!hold) return null;
  return accepted ? { phase: 'accepted', at: now } : null;
}
