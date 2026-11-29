import type { RateLimit } from '@shared/protocol';

/** A reading younger than this is never asked again by a view. */
export const READING_FRESH_MS = 10 * 60_000;
/** An account nobody works on in a chat is read again, when a view lists it, once its reading is this old. */
export const READING_STALE_MS = 2 * 3600_000;

/**
 * Whether a view that lists an account should have its limits read again (one spaced read, which
 * may start a short agent process): the reading holds work back (a full window), a window's reset
 * passed since it was taken, or it is hours old. The bridge reads an account passively only while a
 * chat works on it, so an account used elsewhere (another tool on the same subscription, sub-agents
 * of another agent's chat) kept the figure of its last chat for days.
 */
export function staleReading(readAt: number | undefined, limits: RateLimit[], held: boolean, now: number): boolean {
  if (readAt === undefined) return false;
  const age = now - readAt;
  if (age <= READING_FRESH_MS) return false;
  if (held || age > READING_STALE_MS) return true;
  return limits.some((l) => l.resetsAt !== undefined && l.resetsAt <= now && readAt < l.resetsAt);
}
