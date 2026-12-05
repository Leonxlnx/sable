/**
 * The head of a screen is a real edge (2.37): solid ink to its lower edge and, once anything has scrolled
 * under it, one hairline there (base.css `.screen[data-scrolled]`). Before, the head's ink faded into the
 * page over 12 px and a line passing under the title stood half there, like a ghost of it.
 *
 * One listener for every screen (scroll events do not bubble: it listens in the capture phase): the
 * screen's own main scroller (marked `data-head-scroller`) marks its screen while it is scrolled. Nothing
 * else counts (review r04 #6: the composer's field, a code block or a table scrolled sideways, home's
 * filters each set or cleared the line). It writes only when the state changes; nothing is read but the
 * scroller's own offset.
 */

/** Scrolled past this many px: something stands under the head. */
export const SCROLLED_AT = 2;

/** Whether a scroller at this offset has something under the head of its screen. */
export const scrolledUnder = (top: number) => top > SCROLLED_AT;

let on = false;
/** Whether a screen has a head (asked once per screen). */
const heads = new WeakMap<HTMLElement, boolean>();

export function installHeadEdge(doc: Document = document) {
  if (on) return;
  on = true;
  doc.addEventListener(
    'scroll',
    (e) => {
      const el = e.target;
      if (!(el instanceof HTMLElement) || !el.hasAttribute('data-head-scroller')) return;
      const screen = el.closest<HTMLElement>('.screen');
      if (!screen) return;
      let head = heads.get(screen);
      if (head === undefined) heads.set(screen, (head = !!screen.querySelector(':scope > .chat-head, :scope > .sub-head')));
      if (!head) return;
      const under = scrolledUnder(el.scrollTop);
      if (under !== screen.hasAttribute('data-scrolled')) screen.toggleAttribute('data-scrolled', under);
    },
    { capture: true, passive: true },
  );
}
