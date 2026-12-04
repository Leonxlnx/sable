import { create } from 'zustand';
import { hasWork } from '@shared/work-label';
import { bridge } from '@/lib/bridge';
import { mayCall } from '@/lib/remote';
import { sendMessage } from '@/state/actions';
import { useStore } from '@/state/store';
import { markStopped, readStopped, reconcile, resumable, stoppedWords, toStop, turnRuns, type Stopped } from './model';

/**
 * "Stop all chats" and the way back. The window keeps which chats the command stopped (with the
 * drafts' kind of storage, so a reload keeps them); the bridge is asked nothing new: each chat gets
 * its own Stop (`session.interrupt` with `hold`, so a queue waits for the person) and the stop of its
 * background work (`session.stopAgents`: servers keep running). Resume sends the person's own word
 * "Continue", as "Ended early" does.
 */

const KEY = 'sable.stopped.v1';

function load(): Stopped {
  try {
    return readStopped(localStorage.getItem(KEY), Date.now());
  } catch {
    return {};
  }
}

function save(stopped: Stopped) {
  try {
    if (Object.keys(stopped).length) localStorage.setItem(KEY, JSON.stringify(stopped));
    else localStorage.removeItem(KEY);
  } catch {
    /* private mode */
  }
}

interface StoppedState {
  stopped: Stopped;
  /** Chats whose Resume is on its way to the bridge: no second click sends a second "Continue". */
  resuming: Record<string, true>;
}

export const useStopped = create<StoppedState>(() => ({ stopped: load(), resuming: {} }));

function setStopped(next: Stopped) {
  if (next === useStopped.getState().stopped) return;
  useStopped.setState({ stopped: next });
  save(next);
}

// The marks follow the chats: one listener, which returns at once unless the sessions map changed
// while something is marked. Not before the first hello: an empty map is not "every chat is gone".
let seen: unknown;
useStore.subscribe((s) => {
  if (s.sessions === seen || !s.ready) return;
  seen = s.sessions;
  const { stopped } = useStopped.getState();
  if (Object.keys(stopped).length) setStopped(reconcile(stopped, s.sessions, Date.now()));
});

/** Whether "Stop all chats" can do its work from this window (a paired browser may not stop background work). */
export const mayStopAll = () => mayCall('session.interrupt') && mayCall('session.stopAgents');

/**
 * Stops every running turn and all background work, and remembers the chats. Answers how many chats
 * it stopped. A chat whose stop the bridge refused keeps working and never offers Resume.
 */
export async function stopAll(): Promise<number> {
  const targets = toStop(Object.values(useStore.getState().sessions));
  if (!targets.length) return 0;
  setStopped(markStopped(useStopped.getState().stopped, targets.map((s) => s.id), Date.now()));
  let failed = 0;
  await Promise.all(
    targets.map(async (s) => {
      try {
        if (turnRuns(s)) await bridge.call('session.interrupt', { sessionId: s.id, hold: true });
        if (hasWork(s)) {
          const r = await bridge.call('session.stopAgents', { sessionId: s.id });
          if (!r.ok) failed++;
        }
      } catch {
        failed++;
      }
    }),
  );
  const { toast } = useStore.getState();
  if (failed) toast(failed === 1 ? '1 chat did not stop. Try again.' : `${failed} chats did not stop. Try again.`, 'error');
  else toast(stoppedWords(targets.length));
  return targets.length;
}

/** Resume one stopped chat: "Continue" as the person's own message. The mark goes once the bridge took it. */
export async function resume(sessionId: string): Promise<boolean> {
  const st = useStopped.getState();
  if (!st.stopped[sessionId] || st.resuming[sessionId]) return false;
  useStopped.setState({ resuming: { ...st.resuming, [sessionId]: true } });
  const r = await sendMessage(sessionId, 'Continue');
  const now = useStopped.getState();
  const { [sessionId]: _done, ...resuming } = now.resuming;
  useStopped.setState({ resuming });
  if (r.ok) {
    const { [sessionId]: _gone, ...rest } = now.stopped;
    setStopped(rest);
  }
  return r.ok;
}

/** Resume every chat that offers it, one after another (each send is its own message). Answers how many went. */
export async function resumeAll(): Promise<number> {
  let n = 0;
  for (const id of resumableNow()) if (await resume(id)) n++;
  return n;
}

/** Forget a chat's mark without resuming it (its strip's Dismiss). */
export function forgetStopped(sessionId: string) {
  const { [sessionId]: _gone, ...rest } = useStopped.getState().stopped;
  setStopped(rest);
}

/** The chats that offer Resume now. */
export const resumableNow = (): string[] => resumable(useStopped.getState().stopped, useStore.getState().sessions);

/** Whether this chat offers Resume: stopped by the command, at rest, and no Resume on its way. */
export function useResumable(sessionId: string): boolean {
  const mark = useStopped((s) => (s.resuming[sessionId] ? undefined : s.stopped[sessionId]));
  const rests = useStore((s) => {
    const m = s.sessions[sessionId];
    return !!m && !turnRuns(m) && !hasWork(m);
  });
  return !!mark?.settled && rests;
}

/** How many chats offer Resume now. */
export function useResumableCount(): number {
  const stopped = useStopped((s) => s.stopped);
  return useStore((s) => (Object.keys(stopped).length ? resumable(stopped, s.sessions).length : 0));
}

// Development: headless checks can look at the marks.
if (import.meta.env.DEV && typeof window !== 'undefined') Object.assign(window, { sableStopped: useStopped });
