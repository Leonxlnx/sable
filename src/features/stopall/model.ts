import type { SessionMeta } from '@shared/protocol';
import { hasWork } from '@shared/work-label';

/**
 * "Stop all chats" (brief N24), the pure part: which chats it stops, what it remembers of them, and
 * when a remembered chat offers Resume. One command stops every running turn and all background work
 * (servers keep running, as with a chat's own Stop of its agents); each chat it stopped keeps a mark
 * until it is resumed, works again by any other way, or is removed.
 */

type Chat = Pick<SessionMeta, 'id' | 'status' | 'background' | 'commands' | 'serving' | 'until' | 'tracked' | 'trackedTitle'>;

/** A chat stopped by "Stop all chats": when, and whether it has come to rest since (only then is Resume offered). */
export interface StoppedMark {
  at: number;
  settled: boolean;
}
export type Stopped = Record<string, StoppedMark>;

/** A mark older than this is dropped: nobody resumes a night from a week ago by one click. */
export const KEEP_MS = 3 * 86_400_000;
/** At most this many chats are remembered (the oldest marks go first). */
export const KEEP_MAX = 200;

/** The chat's own turn runs, starts or waits on a prompt of that turn. */
export const turnRuns = (s: Pick<SessionMeta, 'status'>) => s.status === 'running' || s.status === 'starting' || s.status === 'awaiting';

/** Whether anything of the chat works: its turn, an /until check, sub-agents, commands or tracked jobs. */
export const works = (s: Chat) => turnRuns(s) || hasWork(s);

/** The chats "Stop all chats" stops: every one with a turn or background work, in the order given. */
export function toStop<T extends Chat>(sessions: Iterable<T>): T[] {
  const out: T[] = [];
  for (const s of sessions) if (works(s)) out.push(s);
  return out;
}

/** "Stop 3 chats", "Stop 1 chat": the confirmation, in place of the command's name. */
export const confirmWords = (n: number) => `Stop ${n} ${n === 1 ? 'chat' : 'chats'}`;
/** "Stopped 3 chats". */
export const stoppedWords = (n: number) => `Stopped ${n} ${n === 1 ? 'chat' : 'chats'}`;
/** "Resume all 3": the strip's second action, when more chats than this one were stopped. */
export const resumeAllWords = (n: number) => `Resume all ${n}`;

/** The marks with `ids` added as just stopped. */
export function markStopped(stopped: Stopped, ids: string[], now: number): Stopped {
  const next: Stopped = { ...stopped };
  for (const id of ids) next[id] = { at: now, settled: false };
  return bound(next, now);
}

function bound(stopped: Stopped, now: number): Stopped {
  let entries = Object.entries(stopped).filter(([, m]) => now - m.at < KEEP_MS);
  if (entries.length > KEEP_MAX) entries = entries.sort((a, b) => b[1].at - a[1].at).slice(0, KEEP_MAX);
  return entries.length === Object.keys(stopped).length ? stopped : Object.fromEntries(entries);
}

/**
 * The marks after the chats changed: a chat that is gone loses its mark; a stopped chat that has come
 * to rest is settled; a settled one that works again (the person wrote to it, it was resumed, a queue
 * was released) is no longer "stopped". The same object when nothing changed.
 */
export function reconcile(stopped: Stopped, sessions: Record<string, Chat | undefined>, now: number): Stopped {
  let next: Stopped | undefined;
  const write = () => (next ??= { ...stopped });
  for (const [id, mark] of Object.entries(stopped)) {
    const s = sessions[id];
    if (!s || now - mark.at >= KEEP_MS) delete write()[id];
    else if (!mark.settled) {
      if (!works(s)) write()[id] = { ...mark, settled: true };
    } else if (works(s)) delete write()[id];
  }
  return next ?? stopped;
}

/** The chats that offer Resume now: stopped by the command and at rest, oldest stop first, then by id. */
export function resumable(stopped: Stopped, sessions: Record<string, Chat | undefined>): string[] {
  return Object.entries(stopped)
    .filter(([id, m]) => m.settled && !!sessions[id] && !works(sessions[id]!))
    .sort((a, b) => a[1].at - b[1].at || a[0].localeCompare(b[0]))
    .map(([id]) => id);
}

/** What is read back from storage, made safe: only well-formed marks survive. */
export function readStopped(raw: string | null, now: number): Stopped {
  try {
    const v: unknown = JSON.parse(raw ?? '{}');
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    const out: Stopped = Object.create(null) as Stopped;
    for (const [id, m] of Object.entries(v as Record<string, unknown>)) {
      const at = (m as StoppedMark | null)?.at;
      if (typeof at === 'number' && Number.isFinite(at) && id.length <= 200) out[id] = { at, settled: (m as StoppedMark).settled === true };
    }
    return { ...bound(out, now) };
  } catch {
    return {};
  }
}
