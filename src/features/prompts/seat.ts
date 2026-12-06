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
 * holder's translate inside it, so it leaves from where the card was drawn.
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

/** The bottom of the conversation's last row that is drawn (a holder with `display: contents` has no box). */
function rowsEnd(content: HTMLElement): number {
  for (let n = content.lastElementChild; n; n = n.previousElementSibling) {
    const r = n.getBoundingClientRect();
    if (r.height > 0) return r.bottom;
  }
  return 0;
}

/** The top of `el` in the page as the layout has it: its dock's box plus offsets (no transform counts). */
function layoutTop(el: HTMLElement, dock: HTMLElement): number {
  let y = 0;
  let n: HTMLElement | null = el;
  while (n && n !== dock) {
    y += n.offsetTop;
    n = n.offsetParent as HTMLElement | null;
  }
  return n === dock ? dock.getBoundingClientRect().top + y : el.getBoundingClientRect().top;
}

/**
 * Seats the card in `seat` (the holder inside its slot) for as long as it stands: read after layout by
 * observers of the card, the conversation and the view, written as one translate. Returns the cleanup.
 */
export function seatCard(seat: HTMLElement): () => void {
  const dock = seat.closest<HTMLElement>('.dock');
  const scroller = dock?.closest<HTMLElement>('.stage-body')?.querySelector<HTMLElement>('.tl-scroll');
  const content = scroller?.querySelector<HTMLElement>('.tl-content');
  if (!dock || !scroller || !content || typeof ResizeObserver !== 'function') return () => undefined;
  let lift = -1;
  const read = () => {
    const fits = scroller.scrollHeight <= scroller.clientHeight + 1;
    const next = seatLift(layoutTop(seat, dock), rowsEnd(content), fits);
    if (next === lift) return;
    lift = next;
    seat.style.translate = next ? `0 ${-next}px` : '';
  };
  const ro = new ResizeObserver(read);
  ro.observe(seat);
  ro.observe(content);
  ro.observe(scroller);
  return () => {
    ro.disconnect();
    seat.style.translate = '';
  };
}
