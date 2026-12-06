import { bridge } from '@/lib/bridge';
import { mayCall } from '@/lib/remote';

/**
 * Tells the bridge which chats this window shows (`app.onScreen`): Claude Code suggests the next
 * message (one more request per turn) only after a turn the person began in a chat on screen.
 * Said once per change and again on every new connection (the bridge forgets a window whose socket
 * closed). Never in a paired browser, whose table refuses it.
 */
export function startScreenReport(shown: () => string[], subscribe: (listener: () => void) => () => void, view?: () => { panel: string | null; settings: string | null }) {
  let said: string | null = null;
  const say = () => {
    if (bridge.status !== 'open' || !mayCall('app.onScreen')) return;
    const ids = shown();
    // What else the window shows (the side panel's tab, Settings' page): Sable's own tools read it (`sable_read`).
    const v = view?.();
    const key = `${screenKey(ids)}|${v?.panel ?? ''}|${v?.settings ?? ''}`;
    if (key === said) return;
    said = key;
    void bridge.call('app.onScreen', { sessionIds: ids, ...(v ? { view: v } : {}) }).catch(() => {
      if (said === key) said = null;
    });
  };
  const off = subscribe(say);
  const offStatus = bridge.onStatus((s) => {
    said = null;
    if (s === 'open') say();
  });
  return () => {
    off();
    offStatus();
  };
}

/** One key per set of chats, whatever their order. */
export const screenKey = (ids: readonly string[]) => [...ids].sort().join('\n');
