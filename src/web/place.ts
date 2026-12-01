/**
 * Where the person was, kept across a reload of the page (a tablet's browser drops a tab it has not shown
 * for a while and loads it again): the open chat's id in the address, `?c=<id>`. Nothing reaches the
 * browser's storage (only the pairing does), and an id says nothing: the bridge answers for it only over the
 * paired channel, and a chat that is gone leaves the page on home. In the query, not the fragment: the
 * phone's connection code erases every fragment as the page loads (the pairing link's one-time key lives
 * there, mobile/src/lib/web-link.ts), and the page is asked of the desktop itself, which serves the same
 * file whatever the query says.
 */

/** The chat an address's query names, or null. */
export function chatInQuery(search: string): string | null {
  const m = /^\?c=([0-9A-Za-z-]{8,64})$/.exec(search);
  return m ? m[1] : null;
}

/** The query for a chat (home: none). */
export const queryForChat = (id: string | null | undefined): string => (id && /^[0-9A-Za-z-]{8,64}$/.test(id) ? `?c=${id}` : '');

export interface PlaceHost {
  /** The open chat now. */
  active: () => string | null;
  /** Whether the list of chats is here and holds `id`: undefined while it is not known yet. */
  known: (id: string) => boolean | undefined;
  open: (id: string) => void;
  /** Calls back on every change of the window's state. */
  subscribe: (listener: () => void) => void;
}

/**
 * Opens the chat the address names once the list of chats is here (never one the list does not hold), and
 * from then on keeps the address in step with the open chat: one `replaceState` per change, no history
 * entries, no navigation. Until the list is here the address is left as it came.
 */
export function startPlace(host: PlaceHost) {
  let shown = chatInQuery(location.search);
  let pending = shown;
  const write = (id: string | null) => {
    if (id === shown) return;
    shown = id;
    try {
      history.replaceState(history.state, '', location.pathname + queryForChat(id));
    } catch {
      /* a browser that refuses: the page simply starts on home after a reload */
    }
  };
  const look = () => {
    if (pending) {
      const there = host.known(pending);
      if (there === undefined) return;
      const id = pending;
      pending = null;
      // The person already went somewhere while the list was on its way: that stands.
      if (there && !host.active()) return host.open(id);
    }
    write(host.active());
  };
  host.subscribe(look);
  look();
}
