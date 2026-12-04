/**
 * An attribute on a holder while something is inside it: what `.holder:has(> .thing) .part` said in
 * the stylesheet, kept by the thing itself (its component or its element's ref). A :has() before a
 * combinator joined Chrome's one invalidation set for :has(), applied to the whole subtree of every
 * anchor on nearly every change of the page (see keys-within.ts); `.holder[data-x] .part` is an
 * ordinary attribute rule that restyles only when the attribute changes.
 *
 * Counted per holder and attribute, so two things in one holder never clear each other.
 */

const counts = new WeakMap<Element, Map<string, number>>();

/** Marks `holder` with `attr` until the returned function is called (once; later calls do nothing). */
export function markHolder(holder: Element | null | undefined, attr: string): () => void {
  if (!holder) return () => {};
  let m = counts.get(holder);
  if (!m) counts.set(holder, (m = new Map()));
  const n = (m.get(attr) ?? 0) + 1;
  m.set(attr, n);
  if (n === 1) holder.setAttribute(attr, '');
  let done = false;
  const own = m;
  return () => {
    if (done) return;
    done = true;
    const k = (own.get(attr) ?? 1) - 1;
    if (k > 0) own.set(attr, k);
    else {
      own.delete(attr);
      holder.removeAttribute(attr);
    }
  };
}

/**
 * A ref callback that marks the holder `find` names for its element while the element is in the
 * page, the moment it is attached and until it is removed (an exit animation included). Works with
 * React 19's ref cleanup and with libraries that call the ref with null. Make one per component
 * instance (useMemo or useState), so its identity holds across renders.
 */
export function holderRef(find: (el: Element) => Element | null | undefined, attr: string): (el: Element | null) => (() => void) | undefined {
  let off: (() => void) | null = null;
  const clear = () => {
    off?.();
    off = null;
  };
  return (el) => {
    clear();
    if (!el) return undefined;
    off = markHolder(find(el), attr);
    return clear;
  };
}
