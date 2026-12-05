import { useSyncExternalStore } from 'react';

/**
 * The local day, for times written without one ("11:20" today, "Yesterday 23:50"): a view that shows
 * such a time reads it here, so it is written again when the day changes. One timer for every reader,
 * at the next local midnight; a wake from sleep or a window that comes back is looked at again, as a
 * timer is late after one.
 */

/** The local day of a moment (its midnight's date), as one number. */
export const dayOf = (ms: number) => {
  const d = new Date(ms);
  return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
};

/** Milliseconds from `ms` to the next local midnight. */
export const toMidnight = (ms: number) => {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime() - ms;
};

let day = dayOf(Date.now());
const readers = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | null = null;

function check() {
  const now = dayOf(Date.now());
  if (now === day) return;
  day = now;
  for (const f of [...readers]) f();
}

function arm() {
  // A little past midnight: a timer may fire a hair early on a clock that has drifted.
  timer = setTimeout(() => {
    timer = null;
    check();
    if (readers.size) arm();
  }, toMidnight(Date.now()) + 250);
}

const again = () => {
  check();
  if (timer) clearTimeout(timer);
  if (readers.size) arm();
};

export function watchDay(f: () => void): () => void {
  readers.add(f);
  if (readers.size === 1) {
    day = dayOf(Date.now());
    arm();
    if (typeof window !== 'undefined') window.addEventListener('focus', again);
  }
  return () => {
    readers.delete(f);
    if (readers.size) return;
    if (timer) clearTimeout(timer);
    timer = null;
    if (typeof window !== 'undefined') window.removeEventListener('focus', again);
  };
}

/** The local day as last seen (see `dayOf`). */
export const today = () => day;

/** Re-renders the caller when the local day changes. */
export const useDay = () => useSyncExternalStore(watchDay, today, today);
