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

/** The desktop's version (from `app.hello`) is `from` or later; an unknown or odd one reads as older. */
export function desktopFrom(version: string | undefined, from: readonly [number, number, number]): boolean {
  const m = version ? /^(\d+)\.(\d+)\.(\d+)/.exec(version) : null;
  if (!m) return false;
  const v = [Number(m[1]), Number(m[2]), Number(m[3])];
  for (let i = 0; i < 3; i++) if (v[i] !== from[i]) return v[i] > from[i];
  return true;
}

export const twoStates = (version: string | undefined): boolean => desktopFrom(version, TWO_STATES_FROM);

/**
 * `queue.resume` is on the phone's allowlist from desktop 0.2.48 on. A desktop of 0.2.45 to 0.2.47 pauses
 * its queue all the same and would refuse the call ("Not available from the phone"): there the head says
 * why the queue waits with no Resume, and each row keeps its arrow (`queue.sendNow`), which sends it.
 */
export const RESUME_FROM = [0, 2, 48] as const;
export const resumable = (version: string | undefined): boolean => desktopFrom(version, RESUME_FROM);

/** `phone.stopAgent` (the Stop of one row in Working now) exists from desktop 0.2.49 on: no Stop is shown to an older one. */
export const STOP_ONE_FROM = [0, 2, 49] as const;
export const stopsOne = (version: string | undefined): boolean => desktopFrom(version, STOP_ONE_FROM);

/**
 * What the head of the phone's queue says: "Queued" once over the rows, or why the queue waits for the
 * person ("Paused: the last turn failed") with `resume` (not for a desktop that has no `queue.resume`,
 * `canResume`). Null with nothing queued.
 */
export function queueHead(meta: Pick<SessionMeta, 'queuePaused'> | undefined, rows: number, canResume = true): { words: string; resume: boolean; paused?: true } | null {
  if (rows <= 0) return null;
  const paused = meta?.queuePaused;
  if (paused && paused in PAUSED_WORDS) return { words: PAUSED_WORDS[paused], resume: canResume, paused: true };
  return { words: 'Queued', resume: false };
}
