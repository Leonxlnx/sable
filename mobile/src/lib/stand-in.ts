import type { SessionMeta, TimelineItem } from '@shared/protocol';
import { userItemText } from '@shared/synthetic';
import type { Submission } from './submit';

/**
 * Instant send on the phone (2.23, the desktop's 0.2.48): from the press a message this phone sends at
 * rest stands in the conversation with "Starting" under it (screens/Timeline.tsx `StandIn`), until the
 * desktop's own row for it is there. Pure: which outbox entry stands in, and whether its row came.
 */

/**
 * The conversation's last root when each send was pressed (null: it had none), by submission id: recorded once at
 * the press (lib/phone-send.ts `sendPress`), whatever screen is up, so the chat screen finds the desktop's row for it
 * however late it mounts (review r07: recorded when the chat screen first saw the send, a row already there was
 * never found and the message showed twice, once where the turn took it and once over "Starting"). Kept in memory
 * only: a send restored after a restart is no longer on its way and stands in for nothing.
 */
const began = new Map<string, string | null>();
const BEGAN_KEEP = 64;
export function noteSendBegan(submitId: string, lastRoot: string | null) {
  if (began.has(submitId)) return;
  began.set(submitId, lastRoot);
  if (began.size > BEGAN_KEEP) began.delete(began.keys().next().value!);
}
export const sendBegan = (submitId: string): string | null | undefined => began.get(submitId);

/**
 * How to read a chat's last root, handed over by the store (lib/store.ts) when it loads, so the outbox records a
 * press without importing the store and its connection hooks. Until then a press records nothing (and the row is
 * found by its submission id, or by its words from the start).
 */
let lastRootOf: ((sid: string) => string | null) | undefined;
export function readLastRootWith(read: (sid: string) => string | null) {
  lastRootOf = read;
}
/** Records where chat `sid` stood at the press of send `submitId` (lib/phone-send.ts `sendPress`). */
export function notePress(submitId: string, sid: string) {
  if (lastRootOf) noteSendBegan(submitId, lastRootOf(sid));
}

/**
 * The entry of this phone's outbox that stands in for its message in chat `sid`: one still on its way
 * (`sending`), not a steer, sent while the chat was not at work (a message sent while a turn runs is
 * queued: it lands in the tray, never in the conversation).
 */
export function standingEntry(entries: readonly Submission[], sid: string, status: SessionMeta['status'] | undefined): Submission | undefined {
  if (status === 'running' || status === 'awaiting') return undefined;
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e.packet.sessionId === sid && e.state === 'sending' && !e.packet.steer) return e;
  }
  return undefined;
}

/**
 * Whether the desktop's row for a send is there. The desktop names the row of a phone's send by the send's own
 * submission id (server/app.ts: the queue entry and the row it becomes take it), so that row is found wherever it
 * stands. Else (an older desktop) a message of the person's after `after` (the conversation's last root at the
 * press; from the start when it had none, or when that root is gone or unknown) whose words are the send's,
 * however many roots came after it. A message of pictures only matches any later message with attachments.
 */
export function rowCame(entry: Submission, roots: readonly string[], items: Readonly<Record<string, TimelineItem | undefined>>, after: string | null | undefined): boolean {
  if (items[entry.packet.submitId]?.type === 'user') return true;
  const words = entry.packet.text.trim();
  const from = after ? roots.lastIndexOf(after) + 1 : 0;
  for (let i = roots.length - 1; i >= from; i--) {
    const it = items[roots[i]];
    if (it?.type !== 'user') continue;
    if (words ? userItemText(it).trim() === words : !!it.attachments?.length) return true;
  }
  return false;
}

/** What the chat screen shows for `entry` (the send `useStanding` keeps): its stand-in, or nothing once its row is there. */
export function standInOf(entry: Submission | undefined, roots: readonly string[], items: Readonly<Record<string, TimelineItem | undefined>>): Submission | undefined {
  return entry && !rowCame(entry, roots, items, sendBegan(entry.packet.submitId)) ? entry : undefined;
}
