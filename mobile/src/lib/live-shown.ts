/**
 * What a running checkpoint's live line shows right now (0.3.2 review #7). The line holds each title for a moment
 * (Timeline.tsx `useHeld`), so the title on screen is not always the one the store would give this instant. The
 * opened steps under it leave out the lead-in the line says: decided by the selector's immediate value, a lead-in was
 * gone from the steps before the line showed it, or stood twice for the hold's time. The line publishes the title it
 * draws; the steps read that.
 */
import { useSyncExternalStore } from 'react';

const shown = new Map<string, string>();
const subs = new Set<() => void>();

/** One live line: a chat's segment. */
export const liveKey = (sid: string, seg: string) => `${sid}\u0000${seg}`;

/** The line at `key` draws `title` (null: the line is gone; '': it says something that is no lead-in, as while it waits on the person). */
export function setLiveShown(key: string, title: string | null): void {
  if (title === null ? !shown.has(key) : shown.get(key) === title) return;
  if (title === null) shown.delete(key);
  else shown.set(key, title);
  for (const f of [...subs]) f();
}

export const liveShown = (key: string) => shown.get(key) ?? '';

const subscribe = (f: () => void) => {
  subs.add(f);
  return () => void subs.delete(f);
};

/** The title the live line at `key` draws now ('' when there is none). */
export function useLiveShown(key: string): string {
  return useSyncExternalStore(subscribe, () => liveShown(key));
}
