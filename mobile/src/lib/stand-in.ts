import type { SessionMeta, TimelineItem } from '@shared/protocol';
import { userItemText } from '@shared/synthetic';
import type { Submission } from './submit';

/**
 * Instant send on the phone (2.23, the desktop's 0.2.48): from the press a message this phone sends at
 * rest stands in the conversation with "Starting" under it (screens/Timeline.tsx `StandIn`), until the
 * desktop's own row for it is there. Pure: which outbox entry stands in, and whether its row came.
 */

/** How far back from the conversation's end the desktop's row for a send is looked for. */
const LOOK = 12;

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
 * Whether the desktop's row for a send is there: a message of the person's after `after` (the
 * conversation's last root when the send was first seen; from the start when it had none) whose words
 * are the send's. A message of pictures only matches any later message with attachments.
 */
export function rowCame(entry: Submission, roots: readonly string[], items: Readonly<Record<string, TimelineItem | undefined>>, after: string | null): boolean {
  const words = entry.packet.text.trim();
  const from = after ? roots.lastIndexOf(after) + 1 : 0;
  for (let i = roots.length - 1, n = 0; i >= from && n < LOOK; i--, n++) {
    const it = items[roots[i]];
    if (it?.type !== 'user') continue;
    if (words ? userItemText(it).trim() === words : !!it.attachments?.length) return true;
  }
  return false;
}
