import { useLayoutEffect, useRef, type RefObject } from 'react';
import { reel, ROLL_EASE, ROLL_MS } from '@/features/composer/reel';
import { reducedMotion } from '@/lib/motion';

/**
 * A change of chat rolls the top bar's title and crumbs over as one line, the way the composer's
 * chips roll a new word in (composer/reel.ts): a dead copy of what stood there leaves the way the
 * list went and the new line follows it in from the other side, on one clock, by transform and
 * opacity only. It happens in the commit that shows the new conversation (the bar follows the view
 * the stage shows, never the click a frame or two before it), so the title, the crumbs, the
 * conversation and the composer change together.
 *
 * Nothing here reads the layout: the copy is taken after every commit of the bar by `cloneNode`
 * alone (a few dozen nodes; the bar renders a handful of times per change of chat, the click's own
 * update a frame before the view changes, so the copy is what was on screen), and it is laid over
 * the line's own box (`inset: 0` in the line, which lays it out as it laid out the old one). A read
 * in this commit would force a layout of the whole window with the new conversation in it.
 */

/** Which way the list went from `from` to `to`: -1 (up) when the new chat stands below the old one in the sidebar, else 1. */
export function wayOf(from: string, to: string, list: Pick<ParentNode, 'querySelector'> | null = typeof document === 'undefined' ? null : document): 1 | -1 {
  const esc = (id: string) => (typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(id) : id.replace(/["\\]/g, '\\$&'));
  const row = (id: string) => list?.querySelector(`.side-list [data-id="${esc(id)}"]`);
  const a = row(from);
  const b = row(to);
  if (!a || !b) return -1;
  // Node.DOCUMENT_POSITION_PRECEDING: the new chat's row stands before the old one's.
  return a.compareDocumentPosition(b) & 2 ? 1 : -1;
}

/** What a dead copy must not carry: it would be found, focused or read out as the live title. */
const LIVE = ['id', 'data-id', 'tabindex', 'aria-label', 'aria-describedby', 'aria-expanded', 'aria-controls', 'aria-haspopup', 'data-state', 'aria-current'];

/** The class of the copy that leaves. */
export const GHOST = 'title-ghost';

/** A dead copy of the line's contents, for the next change to roll away. */
function copyOf(el: HTMLElement): HTMLElement {
  const ghost = document.createElement('div');
  ghost.className = GHOST;
  ghost.setAttribute('aria-hidden', 'true');
  for (const child of el.children) {
    if (child.classList.contains(GHOST)) continue;
    const c = child.cloneNode(true) as Element;
    for (const n of [c, ...c.querySelectorAll('*')]) for (const a of LIVE) n.removeAttribute(a);
    ghost.appendChild(c);
  }
  return ghost;
}

/**
 * Rolls the contents of `ref`'s element over when `key` changes from one chat to another. `way`
 * decides the direction from the old key and the new.
 */
export function useTitleRoll(ref: RefObject<HTMLElement | null>, key: string | undefined, way: (from: string, to: string) => 1 | -1 = wayOf) {
  const kept = useRef<{ key: string; ghost: HTMLElement } | null>(null);
  const rolls = useRef<Animation[]>([]);
  useLayoutEffect(() => {
    const el = ref.current;
    const was = kept.current;
    if (!el || !key) {
      kept.current = null;
      return;
    }
    if (was && was.key !== key && !reducedMotion() && typeof el.animate === 'function') {
      // A roll still under way ends where it stands: its copy goes, the line is whole at once.
      for (const a of rolls.current) a.cancel();
      for (const g of el.querySelectorAll(`:scope > .${GHOST}`)) g.remove();
      const { out, in: into } = reel(way(was.key, key));
      const ghost = was.ghost;
      ghost.inert = true;
      el.appendChild(ghost);
      const opts: KeyframeAnimationOptions = { duration: ROLL_MS, easing: ROLL_EASE };
      const leave = ghost.animate(out, { ...opts, fill: 'forwards' });
      const done = () => ghost.remove();
      leave.finished.then(done, done);
      rolls.current = [leave];
      // The new line's parts on the same clock (each made in this task: one start time).
      for (const child of el.children) if (child !== ghost) rolls.current.push(child.animate(into, { ...opts, fill: 'backwards' }));
    }
    // What stands there now, for the next change.
    kept.current = { key, ghost: copyOf(el) };
  });
}
