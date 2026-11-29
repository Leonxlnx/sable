/**
 * Reading ahead the chats the person is likely to open next, once Sable is up and at rest: the pinned ones,
 * then the most recently updated, never an archived one, and only chats whose whole read goes to the reading
 * worker (a small chat reads in a few ms when it is opened). One at a time, bounded by count and by the bytes
 * of their files. What a read costs is what an open of that chat costs: it stays read, as an opened chat does.
 *
 * The App decides "at rest" (no turn or background work, no save, no read under way, no quit or update, no
 * open asked in the last seconds) and does the read; this file only chooses and paces.
 */

export const WARM = {
  /** After start-up, before the first look (ms). */
  firstMs: 15_000,
  /** Between looks while something is in the way, and after each read (ms). */
  everyMs: 4_000,
  /** An open asked this recently is the person's: no read ahead starts (ms). */
  quietMs: 5_000,
  /** At most this many chats, and this many bytes of their files together. */
  count: 3,
  bytes: 768 << 20,
  /** A look that keeps finding something in the way gives up after this long (ms). */
  giveUpMs: 10 * 60_000,
};

export interface WarmCandidate { id: string; pinned?: boolean; archived?: boolean; updatedAt: number; bytes: number }

/** The chats to read ahead, in order: pinned first, then by last update; within the count and the bytes. */
export function pickWarm(chats: WarmCandidate[], big: (bytes: number) => boolean, limits = WARM): string[] {
  const order = chats.filter(c => !c.archived && big(c.bytes))
    .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updatedAt - a.updatedAt);
  const out: string[] = [];
  let bytes = 0;
  for (const c of order) {
    if (out.length >= limits.count) break;
    if (bytes + c.bytes > limits.bytes) continue;
    bytes += c.bytes;
    out.push(c.id);
  }
  return out;
}
