import type { SessionMeta } from '@shared/protocol';
import { PAUSED_WORDS } from '@desk/features/composer/queue-rows';

/**
 * A message sent while the agent works is queued or steered, nothing between (desktop 0.2.45, CLAUDE.md
 * "A sent message is queued or steered"): queued goes by itself as the next turn, steered goes into the
 * running turn by itself. No countdown and no "Send now" on a steer, no "Send again" on something already
 * sent, and a queue a failed turn held says so once in the tray's head with one Resume (`queue.resume`).
 *
 * A desktop before 0.2.45 still counts down to its own send and offers "Send now" and the per-row acts,
 * and has no `queue.resume`: the phone keeps showing it what it shows today. The desktop's version comes
 * with `app.hello`; an unknown one reads as the older desktop (nothing it would not answer is offered).
 */
export const TWO_STATES_FROM = [0, 2, 45] as const;

export function twoStates(version: string | undefined): boolean {
  const m = version ? /^(\d+)\.(\d+)\.(\d+)/.exec(version) : null;
  if (!m) return false;
  const v = [Number(m[1]), Number(m[2]), Number(m[3])];
  for (let i = 0; i < 3; i++) if (v[i] !== TWO_STATES_FROM[i]) return v[i] > TWO_STATES_FROM[i];
  return true;
}

/**
 * What the head of the phone's queue says: "Queued" once over the rows, or why the queue waits for the
 * person ("Paused: the last turn failed") with `resume`. Null with nothing queued.
 */
export function queueHead(meta: Pick<SessionMeta, 'queuePaused'> | undefined, rows: number): { words: string; resume: boolean } | null {
  if (rows <= 0) return null;
  const paused = meta?.queuePaused;
  if (paused && paused in PAUSED_WORDS) return { words: PAUSED_WORDS[paused], resume: true };
  return { words: 'Queued', resume: false };
}
