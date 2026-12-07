/**
 * Where a waiting card stands (a permission, a question, a card of Sable's own). It is drawn in the dock,
 * right above the composer; under a short conversation that left it 190 to 305 px below the turn's
 * "Waiting for you" line it answers, with the empty stage between. While the conversation fits the view
 * (nothing scrolls), the card rises to stand `SEAT_GAP` under the conversation's last row; the composer
 * stays on its foot. A conversation that fills the view already ends about that far above the dock, so
 * nothing moves there, and the owner's rule holds: a conversation never hangs from the bottom.
 *
 * The lift is a `translate` on the card's own holder inside the slot (`.pd-seat`), never on the slot:
 * the dock's measures (`dockTop`, `--dock-h`) read layout offsets and stay as they were, and the dead
 * copy a leaving card leaves (prompts/leave.ts, lib/dissolve.ts) is laid at the slot's box with the
 * holder's translate inside it, so it leaves from where the card was drawn. The band of light under the
 * dock reaches up to the risen card's foot (`--dock-seat`, the part of the card's room in the dock that its
 * lift leaves empty, session.css; `seatRoom`), so the waiting light crests just under the card that waits
 * (round 19; r35 X-question and S03: the amber glowed under the composer, 170 to 280 px below the card on
 * flat ink). Measured to the dock's whole height it glowed behind the card's middle, or in mid-air under a
 * card the layout put lower than it is drawn.
 *
 * Everything is read as the layout has it (offsets, `layoutY`): no transform counts (a slot gliding with
 * the queue tray, a row gliding with a fold, the conversation's own glides), and no interface size
 * either, since offsets and a translate are both in the page's own CSS px. Drawn boxes are zoomed under
 * Settings › Appearance's size: written back as a translate, the zoom counted twice (at 120% a card
 * 300 px under its turn rose 312 px and stood over the turn's line).
 */
export const SEAT_GAP = 40;

/**
 * How far the card rises (px): from where the layout puts its top (`cardTop`, no transform counted) to
 * `gap` under the conversation's last row (`rowsEnd`), in the same coordinates; nothing while the
 * conversation scrolls (`fits` false), and never down. Pure.
 */
export function seatLift(cardTop: number, rowsEnd: number, fits: boolean, gap = SEAT_GAP): number {
  if (!fits || !Number.isFinite(cardTop) || !Number.isFinite(rowsEnd) || rowsEnd <= 0) return 0;
  return Math.max(0, Math.round(cardTop - rowsEnd - gap));
}

/**
 * Where a seated card is drawn from when the queue tray changes the dock's height by `share` (px; more
 * than 0: the tray grew and what stands above it went up by that in the layout). `raw` is how far the
 * card's layout top stood below its seat before the change (`cardTop - rowsEnd - gap`, negative when the
 * stack holds it higher). The card rises by `max(0, raw)`; after the change by `max(0, raw - share)`. What
 * the layout moved and the seat did not take back is the glide (`glideY`'s distance): nothing while the
 * card stays seated, so it holds still under its turn while a message is queued or taken from the queue;
 * only the part the composer's stack pushes it by glides. Pure.
 */
export function seatedShare(raw: number, share: number): number {
  return share + Math.max(0, raw - share) - Math.max(0, raw);
}

/**
 * The part of a risen card's room in the dock the band of light leaves out (`--dock-seat`, px): the card's height
 * less its lift, so the band is measured from the dock's foot up to where the card's foot is drawn (the composer's
 * stack, the dock's 8 px gap and the lift), never past it: below 0 when a short card rose further than it is tall.
 * 0 while the card stands where the layout puts it. Pure.
 */
export function seatRoom(height: number, lift: number): number {
  return lift > 0 ? Math.round(height - lift) : 0;
}

/** Each seated slot's `raw` as last read (`seatedShare`); none while the conversation scrolls. */
const seated = new WeakMap<Element, number>();

/**
 * How far the queue tray's glide draws `el` (a strip, a card's slot) where it stood when the tray changes
 * the dock's height by `share` (composer/QueueTray.tsx): the whole share, unless `el` is the slot of a
 * card the seat holds under its turn (`seatedShare`).
 */
export function trayGlide(el: Element, share: number): number {
  const raw = seated.get(el);
  return raw === undefined ? share : seatedShare(raw, share);
}

/**
 * The top of `el` as the layout has it, relative to `host` (an ancestor that is positioned): offsets
 * and the borders of the boxes they are measured in, less what the scrollers between have scrolled. No
 * transform counts, and the unit is the page's own CSS px whatever the interface size.
 */
export function layoutY(el: HTMLElement, host: HTMLElement): number {
  let y = 0;
  for (let n: HTMLElement | null = el; n && n !== host; ) {
    y += n.offsetTop;
    const p = n.offsetParent as HTMLElement | null;
    if (p && p !== host) y += p.clientTop;
    n = p;
  }
  for (let a = el.parentElement; a && a !== host; a = a.parentElement) y -= a.scrollTop;
  return y;
}

/** The bottom of the conversation's last row that has a box (a holder with `display: contents` has none), as laid out. */
function rowsEnd(content: HTMLElement, host: HTMLElement): number {
  for (let n = content.lastElementChild as HTMLElement | null; n; n = n.previousElementSibling as HTMLElement | null) {
    if (n.offsetHeight > 0) return layoutY(n, host) + n.offsetHeight;
  }
  return 0;
}

/**
 * The conversation of `sessionId` on the stage: its own view, never the view that leaves (held in the
 * page while the veil closes, ahead of the new one) nor a view built ahead of a click.
 */
export function conversationOf(host: ParentNode, sessionId: string): HTMLElement | null {
  const id = typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(sessionId) : sessionId.replace(/["\\]/g, '\\$&');
  return host.querySelector<HTMLElement>(`.stage-view[data-view="${id}"]:not([data-ahead]) .tl-scroll`);
}

/**
 * Seats the card in `seat` (the holder inside its slot) under the conversation of `sessionId` for as
 * long as it stands: read after layout by observers of the card, the conversation and the view, written
 * as one translate. The conversation is looked up again when the one observed leaves the page (a card
 * already waiting when its chat opens mounts while the chat that leaves is still drawn) and watched for
 * while it is not there yet; nothing of a removed view is kept. Returns the cleanup.
 *
 * While the conversation fits, `.tl-content` stands at its `min-height: 100%` and keeps its size when a
 * row above the card grows (a fold opened on what led to the question): the last row moves and the
 * content does not. So while it fits, the rows themselves are observed (and the content's list of rows,
 * for a row that comes or goes); once it scrolls, the content's own height follows its rows again and
 * the rows are let go (a long chat's hundreds of turns are never observed).
 */
export function seatCard(seat: HTMLElement, sessionId: string): () => void {
  const dock = seat.closest<HTMLElement>('.dock');
  const host = dock?.closest<HTMLElement>('.stage-body');
  const slot = seat.parentElement;
  if (!dock || !host || typeof ResizeObserver !== 'function') return () => undefined;
  let scroller: HTMLElement | null = null;
  let content: HTMLElement | null = null;
  let lift = -1;
  let room = Number.NaN;
  let band = 0;
  let watch: MutationObserver | null = null;
  // The rows observed while the conversation fits, and the watcher of the content's list of rows.
  let rows: Element[] = [];
  let kids: MutationObserver | null = null;
  const ro = new ResizeObserver(() => read());
  // While it fits: every row observed (a new one reports its first size, which reads); else none. The
  // list's watcher only adds: a row that goes is let go by the read its own last size (none) brings.
  const track = (on: boolean, drop = true) => {
    const next = on && content ? Array.from(content.children) : [];
    if (drop) for (const r of rows) if (!next.includes(r)) ro.unobserve(r);
    for (const r of next) if (!rows.includes(r)) ro.observe(r);
    rows = drop ? next : [...rows.filter((r) => !next.includes(r)), ...next];
    if (on && content && !kids && typeof MutationObserver === 'function') {
      kids = new MutationObserver(() => track(true, false));
      kids.observe(content, { childList: true });
    } else if (!on && kids) {
      kids.disconnect();
      kids = null;
    }
  };
  // The conversation, looked up again once the one observed is out of the page.
  const find = (): boolean => {
    if (scroller?.isConnected && content?.isConnected) return true;
    track(false);
    if (scroller) ro.unobserve(scroller);
    if (content) ro.unobserve(content);
    scroller = content = null;
    const s = conversationOf(host, sessionId);
    const c = s?.querySelector<HTMLElement>('.tl-content') ?? null;
    if (!s || !c) {
      // Not in the page yet (its view is still being read): watched for until it is.
      if (!watch && typeof MutationObserver === 'function') {
        watch = new MutationObserver(() => {
          if (find()) read();
        });
        watch.observe(host, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-ahead'] });
      }
      return false;
    }
    watch?.disconnect();
    watch = null;
    scroller = s;
    content = c;
    ro.observe(s);
    ro.observe(c);
    return true;
  };
  const read = () => {
    const found = find();
    const fits = found && !!scroller && scroller.scrollHeight <= scroller.clientHeight + 1;
    const top = layoutY(seat, host);
    const end = found && content ? rowsEnd(content, host) : 0;
    track(fits);
    const next = seatLift(top, end, fits);
    if (slot) {
      if (fits && end > 0) seated.set(slot, Math.round(top - end - SEAT_GAP));
      else seated.delete(slot);
    }
    // What of the card's room the band leaves out while it has risen: the band reaches to the card's foot (seatRoom).
    const nextRoom = seatRoom(seat.offsetHeight, next);
    if (next !== lift) {
      lift = next;
      seat.style.translate = next ? `0 ${-next}px` : '';
    }
    if (nextRoom === room) return;
    room = nextRoom;
    // A frame later, as the dock's own --dock-band is (SessionView.tsx): the field's observer stands higher.
    cancelAnimationFrame(band);
    band = requestAnimationFrame(() => host.style.setProperty('--dock-seat', `${room}px`));
  };
  ro.observe(seat);
  find();
  return () => {
    ro.disconnect();
    watch?.disconnect();
    watch = null;
    kids?.disconnect();
    kids = null;
    rows = [];
    scroller = content = null;
    if (slot) seated.delete(slot);
    cancelAnimationFrame(band);
    seat.style.translate = '';
    host.style.removeProperty('--dock-seat');
  };
}
