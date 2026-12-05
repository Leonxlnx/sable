/**
 * A message on its way through the queue is no queued message. The desktop passes every message through
 * its queue on the way to the agent (server/app.ts `admitInput`), so a send at rest stood in the tray
 * for a few frames under "Queued" (the bar grew by a row and shrank again, 96 px each way, in the
 * same moment its stand-in landed in the conversation). A row is shown once it is known to wait:
 *   at once when it came while the chat had been at work for a while, when the queue is paused, or
 *   when the row is kept by hand; otherwise once it has stood in the queue for `PASS_MS`.
 * A row that was shown stays shown. Pure: the caller keeps the state and the clock.
 */

/** How long a row that may only be passing is held back (ms): the pass takes a frame or two, a wait is longer. */
export const PASS_MS = 420;

export interface PassState {
  /** When the chat was first seen at work (null: at rest). */
  busyAt: number | null;
  /** Rows seen: when first, and whether they show. */
  rows: Map<string, { at: number; shown: boolean }>;
}

export const passState = (): PassState => ({ busyAt: null, rows: new Map() });

export interface PassInput<T extends { id: string }> {
  queue: readonly T[];
  /** A turn runs or waits on the person. */
  busy: boolean;
  /** The queue waits for the person (paused), so nothing in it is passing. */
  held: boolean;
  /** A row that waits by itself (kept by hand, a reason to show). */
  waits?: (row: T) => boolean;
}

/**
 * The rows to show now, and when to look again (ms from `now`; null: nothing is held back).
 * Changes `state` in place.
 */
export function settledRows<T extends { id: string }>(state: PassState, input: PassInput<T>, now: number): { rows: T[]; again: number | null } {
  const { queue, busy, held, waits } = input;
  if (!busy) state.busyAt = null;
  else if (state.busyAt === null) state.busyAt = now;
  // At work for longer than a pass takes: a row that comes now was sent into the turn, it waits.
  const working = state.busyAt !== null && now - state.busyAt >= PASS_MS;
  const ids = new Set<string>();
  const rows: T[] = [];
  let again: number | null = null;
  for (const row of queue) {
    ids.add(row.id);
    let seen = state.rows.get(row.id);
    if (!seen) state.rows.set(row.id, (seen = { at: now, shown: false }));
    if (!seen.shown && (working || held || !!waits?.(row) || now - seen.at >= PASS_MS)) seen.shown = true;
    if (seen.shown) rows.push(row);
    else {
      const left = PASS_MS - (now - seen.at);
      again = again === null ? left : Math.min(again, left);
    }
  }
  for (const id of state.rows.keys()) if (!ids.has(id)) state.rows.delete(id);
  return { rows, again };
}
