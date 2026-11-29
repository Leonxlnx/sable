/**
 * A name renamed in place by clicks (a chat's row in the sidebar, the title in the session header).
 * A double click opens the field; the third click of a triple lands on the field that has just
 * replaced the name. That press belongs to the clicks that opened it: it must not move the caret
 * (the whole name stays selected), take focus away or end the edit. And the first two clicks must
 * not select a word of the name on their way (a selection flash before the field shows).
 *
 * Pure rules here; `useClickChain` wires them to a field.
 */
import { useLayoutEffect, type RefObject } from 'react';

/** How long after the field opened a press still continues the clicks that opened it (the system's multi-click time is about 500 ms). */
export const CLICK_CHAIN_MS = 500;

let openedAt = -Infinity;

/** The rename was opened by a double (or triple) click just now. */
export function markClickOpen(now = performance.now()) {
  openedAt = now;
}

/** When the last rename opened by clicks began, and forgets it: each field reads it once, as it opens. */
export function takeClickOpen(): number {
  const at = openedAt;
  openedAt = -Infinity;
  return at;
}

/** A press continues the clicks that opened the field: the primary button, soon enough after the opening. */
export function continuesChain(opened: number, now: number, button: number): boolean {
  return button === 0 && now - opened >= 0 && now - opened < CLICK_CHAIN_MS;
}

/** What a click on a name does, by its count: open what it names, rename on the second, keep renaming on the third and beyond. */
export function clickIntent(detail: number): 'open' | 'rename' | 'none' {
  if (detail === 1) return 'open';
  if (detail >= 2) return 'rename';
  // A click from the keyboard (Enter or Space) has no count: the caller decides.
  return 'none';
}

/** The press of a second or later click selects no word of a name that is about to become a field. */
export function keepsSelection(detail: number): boolean {
  return detail > 1;
}

/**
 * While the press that follows the opening clicks lands on the field or beside it (inside `scope`),
 * the field keeps focus and its whole name selected, and the press does nothing else. Listens in the
 * capture phase, ahead of the field's own press handling. `opened` is read once, as the field mounts.
 */
export function useClickChain(field: RefObject<HTMLInputElement | null>, opened: number, scope: (el: HTMLInputElement) => Element | null) {
  useLayoutEffect(() => {
    const el = field.current;
    if (!el || !(opened > -Infinity)) return;
    const inChain = (e: MouseEvent) => {
      if (!continuesChain(opened, performance.now(), e.button)) return false;
      const box = scope(el) ?? el;
      return e.target instanceof Node && (e.target === el || box.contains(e.target));
    };
    const onPress = (e: PointerEvent) => {
      if (inChain(e)) e.stopImmediatePropagation();
    };
    const onDown = (e: MouseEvent) => {
      if (!inChain(e)) return;
      // No caret placed, no focus moved, no word selected: the field stays as it opened.
      e.preventDefault();
      e.stopImmediatePropagation();
      if (document.activeElement !== el) el.focus({ preventScroll: true });
      el.select();
    };
    const timer = window.setTimeout(off, CLICK_CHAIN_MS);
    window.addEventListener('pointerdown', onPress, true);
    window.addEventListener('mousedown', onDown, true);
    function off() {
      window.clearTimeout(timer);
      window.removeEventListener('pointerdown', onPress, true);
      window.removeEventListener('mousedown', onDown, true);
    }
    return off;
  }, [field, opened, scope]);
}
