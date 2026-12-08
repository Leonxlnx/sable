import { useSyncExternalStore } from 'react';
import type { DiskMoveResult, DiskState, ProviderId } from '@shared/protocol';
import { bridge } from '@/lib/bridge';
import { applySnapshot, useStore } from '@/state/store';

/**
 * The Disk cleaner as the bridge has it (`disk.*`, `server/services/disk.ts`), held outside React for
 * the Disk card and the scan's line. Read once the bridge is open (again after a reconnect); every
 * change arrives as `disk.updated`.
 */

let state: DiskState | null = null;
const listeners = new Set<() => void>();

function set(next: DiskState) {
  state = next;
  for (const l of listeners) l();
}

export function subscribeDisk(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

export const getDisk = (): DiskState | null => state;

export function useDisk(): DiskState | null {
  return useSyncExternalStore(subscribeDisk, getDisk);
}

function refresh() {
  void bridge.call('disk.state', {}).then(set, () => {});
}

bridge.on((e) => {
  if (e.type === 'disk.updated') set(e.state);
});
bridge.onStatus((s) => s === 'open' && refresh());
if (bridge.status === 'open') refresh();

const fail = (err: unknown) => useStore.getState().toast((err as Error)?.message ?? String(err), 'error');

/**
 * Opens the Disk cleaner chat (made the first time, with its first message) and sends `text` to it
 * when there is any. The Demo agent in development when `provider` says so (`sable.disk`).
 */
export async function openDisk(text?: string, provider?: ProviderId): Promise<string | null> {
  try {
    const snap = await bridge.call('disk.open', { ...(text?.trim() ? { text: text.trim() } : {}), ...(provider ? { provider } : {}) }, 120_000);
    applySnapshot(snap);
    useStore.getState().setUi({ activeSessionId: snap.session.id, race: null, settings: null });
    return snap.session.id;
  } catch (err) {
    fail(err);
    return null;
  }
}

/** The person's click on the card: the bridge checks each item again and moves it to the Recycle Bin. */
export async function moveToBin(items: { id: string; path: string; bytes: number }[]): Promise<DiskMoveResult | null> {
  try {
    const r = await bridge.call('disk.move', { items }, 600_000);
    set(r.state);
    if (r.refused.length) {
      const first = r.refused[0].why;
      useStore.getState().toast(r.moved.length ? `${r.refused.length} left where they are: ${first}` : `Nothing was moved: ${first}`, r.moved.length ? 'info' : 'error');
    }
    return r;
  } catch (err) {
    fail(err);
    return null;
  }
}

export async function rescan() {
  try {
    set(await bridge.call('disk.scan', {}));
  } catch (err) {
    fail(err);
  }
}
