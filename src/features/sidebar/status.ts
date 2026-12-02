import type { SessionMeta } from '@shared/protocol';
import { hasWork, workLabel } from '@shared/work-label';
import { labelWord } from '@shared/account-word';
import type { StatusTone } from '@/art/Logo';
import { limitReached } from '@/features/usage/limit-title';

/** The fields a row shows. Anything else changing on a session (usage, model, options) must not re-render it. */
const SHOWN = ['id', 'title', 'status', 'unread', 'pinned', 'archived', 'updatedAt', 'activity', 'lastError', 'provider', 'accountId', 'spare', 'background', 'commands', 'tracked', 'trackedTitle', 'review', 'reviewMany', 'muted', 'limitWait'] as const;
export const sameShown = (a: SessionMeta, b: SessionMeta) => SHOWN.every((k) => a[k] === b[k]) && a.until?.phase === b.until?.phase;

/** A limit card owes the person a decision and no turn runs: the chat waits on them (`SessionMeta.limitWait`). */
const limitWaits = (s: SessionMeta) => !!s.limitWait && s.status !== 'running' && s.status !== 'starting';

/**
 * A chat's state, in one rule for every place that names a chat: its sidebar row, a closed folder's
 * header, the session header beside the title, the palette and the quick switcher. Pure (no React),
 * so the sidebar's grouping and the tests read the same rule.
 *
 * Working: its turn runs (or starts), an /until loop runs its check between turns, or its own turn
 * is over but sub-agents, workflows or background commands it started still work (`hasWork`). That
 * outranks an error of its last turn: the chat is not at rest. Waiting on the person outranks
 * everything: it is the one thing to act on.
 */
export function statusTone(s: SessionMeta): StatusTone {
  if (s.status === 'awaiting') return 'awaiting';
  if (s.status === 'running' || s.status === 'starting') return 'working';
  // Its own turn ended (also with an error), but sub-agents or background commands it started still
  // work: the chat is not at rest.
  if (hasWork(s)) return 'working';
  // A limit card that owes a decision: waiting on the person, never an error of the turn the limit cut.
  if (limitWaits(s)) return 'awaiting';
  if (s.status === 'error') return 'error';
  return s.unread ? 'unread' : 'idle';
}

/** Whether the chat is at work by the rule above (its turn, a check, sub-agents or commands). */
export const isWorking = (s: SessionMeta) => statusTone(s) === 'working';

/**
 * The state in words, for tooltips and screen readers: what it does now ("Editing app.ts"),
 * "Running the check", "Waiting for you", "2 sub-agents working", "1 command running"; null at rest.
 * Its own turn running names its activity, with the background work after it when there is some
 * ("Working · 2 sub-agents working" would say it twice: "Editing app.ts · 2 sub-agents").
 */
export function statusLabel(s: SessionMeta): string | null {
  const work = workLabel(s);
  if (s.status === 'running' || s.status === 'starting') {
    const own = s.activity || 'Working';
    return work && hasWork(s) ? `${own} · ${work.replace(/ (working|running)$/, '')}` : own;
  }
  if (s.status === 'awaiting') return 'Waiting for you';
  // "2 sub-agents working", "1 command running" (shared/work-label.ts, the phone says the same).
  if (work) return work;
  if (limitWaits(s)) return `Waiting: ${limitWords(s.limitWait!.window)}`;
  if (s.status === 'error') return s.lastError ? `Error: ${s.lastError}` : 'Error';
  return null;
}

/** "5-hour limit reached": the window as the limit rows name it, as the chat's notification says it (`lib/attention.ts`). */
const limitWords = (window: string | undefined): string => limitReached(window, 'limit reached');

/**
 * The account a chat runs on, as its row says it while pointed at: the account's own label, only
 * when the agent has more than one account (else there is nothing to tell apart), never an email
 * (a label that is one, or none at all, says nothing).
 */
export function accountWord(accounts: readonly { id: string; label: string }[] | undefined, accountId: string | undefined): string | null {
  if (!accounts || accounts.length < 2) return null;
  return labelWord(accounts.find((a) => a.id === (accountId ?? 'default'))?.label);
}
