/**
 * Keyboard focus inside a holder, as an attribute for the stylesheet: a row, a folder's header, a
 * panel row, a slider, a field and a file card say `data-keys` while what the keys reached in them
 * is focus-visible. It stands where `.holder:has(:focus-visible) .part` stood.
 *
 * Why not :has(): Chrome keeps ONE invalidation set for every :has() that stands before a combinator
 * (the union of all their right-hand parts, here 27 classes and every svg), and applies it to the
 * whole subtree of every element such a rule anchors on, on nearly every change of the page. With
 * anchors like `body:has(…)` that restyled several hundred elements (every icon) many times per change
 * of chat: 60% of a warm switch's style time (scratch/n25 in the worktree, `cutrun.sh`). A :has() in
 * the subject itself (`.x:has(…)` styling `.x`) restyles only its anchor and stays allowed;
 * tests/has-subject.test.ts holds the rule.
 *
 * The browser still decides what is focus-visible (`matches(':focus-visible')`); this only mirrors it,
 * at the moments it can change: focus arriving, focus leaving (also when its element is removed or
 * the window goes), and a key pressed (keyboard use makes a mouse-focused control focus-visible;
 * a click never takes it away). An element removed while focused sends no event: see `onInput`. Like `:has()`, only holders AROUND the focused element count.
 */

/** Each holder, and what must hold the focus inside it (any focus-visible element when absent). */
export const KEY_HOLDERS: readonly (readonly [holder: string, focused?: string])[] = [
  ['.srow'],
  ['.sgroup-head'],
  ['.rail-row-host'],
  ['.slider'],
  ['.field-wrap'],
  ['.fcard', '.fcard-open'],
];

export const KEYS_ATTR = 'data-keys';

/** The holders to mark for the element that has the focus (pure: `visible` is its `:focus-visible`). */
export function keyHolders(el: Element | null, visible: boolean, holders: readonly (readonly [string, string?])[] = KEY_HOLDERS): Element[] {
  if (!el || !visible) return [];
  const own = holders.filter(([, focused]) => !focused || el.matches(focused));
  if (!own.length) return [];
  const out: Element[] = [];
  for (let a = el.parentElement; a; a = a.parentElement) if (own.some(([h]) => a.matches(h))) out.push(a);
  return out;
}

let started = false;

export function startKeysWithin(doc: Document = document): void {
  if (started || typeof doc === 'undefined') return;
  started = true;
  let marked: Element[] = [];
  let last: Element | null = null;
  let lastVisible = false;
  const update = () => {
    const a = doc.activeElement;
    const el = a && a !== doc.body && a !== doc.documentElement ? a : null;
    const visible = !!el && el.matches(':focus-visible');
    // Typing in a field: the same element, still focus-visible; nothing to do (one match per key).
    if (el === last && visible === lastVisible && marked.every((m) => m.isConnected)) return;
    last = el;
    lastVisible = visible;
    const next = keyHolders(el, visible);
    for (const m of marked) if (!next.includes(m)) m.removeAttribute(KEYS_ATTR);
    for (const m of next) if (!marked.includes(m)) m.setAttribute(KEYS_ATTR, '');
    marked = next;
  };
  // A focused element taken out of the page (a name's field after Enter, a row's tool after its click)
  // loses the focus with no event: while a holder is marked, each input looks once more after the
  // frame in which the page answered it.
  let again = 0;
  const onInput = () => {
    update();
    if (marked.length && !again) {
      again = requestAnimationFrame(() => {
        again = 0;
        update();
      });
    }
  };
  doc.addEventListener('focusin', update, { capture: true, passive: true });
  doc.addEventListener('focusout', update, { capture: true, passive: true });
  doc.addEventListener('keydown', onInput, { capture: true, passive: true });
  doc.addEventListener('keyup', onInput, { capture: true, passive: true });
  doc.addEventListener('click', onInput, { capture: true, passive: true });
  doc.defaultView?.addEventListener('blur', update);
  doc.defaultView?.addEventListener('focus', update);
}
