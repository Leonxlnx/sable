import { useEffect, type RefObject } from 'react';

/**
 * Whether a scroller's lines are cut at its right edge, said on its holder as `data-cut`, so the fade
 * there is a static overlay (code.css, diff.css): no animation, no scroll timeline, nothing per frame.
 * One observer for every block; its callback runs after layout, so the two widths it reads cost no
 * layout of their own, and it runs only when a block or its lines change size.
 */

const holders = new WeakMap<Element, { holder: HTMLElement; scroller: HTMLElement }>();
let observer: ResizeObserver | null = null;

function look(entries: ResizeObserverEntry[]) {
  for (const e of entries) {
    const w = holders.get(e.target);
    if (!w) continue;
    const cut = w.scroller.scrollWidth > w.scroller.clientWidth + 1;
    if (cut !== w.holder.hasAttribute('data-cut')) w.holder.toggleAttribute('data-cut', cut);
  }
}

/** `holder` gets `data-cut` while the first element inside it that matches `scroller` has lines wider than itself. */
export function useCut(holder: RefObject<HTMLElement | null>, scroller: string, on: boolean, key: unknown = null) {
  useEffect(() => {
    const h = holder.current;
    const s = on ? h?.querySelector<HTMLElement>(scroller) : null;
    if (!h || !s || typeof ResizeObserver !== 'function') return;
    observer ??= new ResizeObserver(look);
    const watch = { holder: h, scroller: s };
    // The scroller's own box and its content: either may change (the pane's width, a line streamed in).
    const targets = [s, s.firstElementChild].filter((t): t is Element => !!t);
    for (const t of targets) {
      holders.set(t, watch);
      observer.observe(t);
    }
    return () => {
      for (const t of targets) {
        observer?.unobserve(t);
        holders.delete(t);
      }
      h.removeAttribute('data-cut');
    };
  }, [holder, scroller, on, key]);
}
