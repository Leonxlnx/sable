import { useCallback, useRef } from 'react';

/**
 * Where the keyboard goes when a dialog closes. Sable's dialogs open by state, not by a trigger of
 * their own (the palette by Ctrl+K, Settings from a menu, a row or the palette), and Radix gives
 * focus back to a dialog's trigger: with none it went to nothing, and after Ctrl+K and Escape the
 * next key reached no field (2 Dec, ten minutes on the keyboard alone). Focus goes back to what had
 * it when the dialog opened; when that is gone or cannot take it, to the composer's field.
 */

/** The element focus returns to: `from` while it is still in the page and shown, else `fallback`. Pure. */
export function returnTarget<E extends { isConnected: boolean; getClientRects(): { length: number } }>(from: E | null | undefined, fallback: E | null | undefined): E | null {
  if (from?.isConnected && from.getClientRects().length > 0) return from;
  return fallback?.isConnected ? fallback : null;
}

/** The composer's field of the view on screen (home's or the chat's). */
const composerField = () => document.querySelector<HTMLElement>('.cmp-input:not([disabled])');

/**
 * For a dialog opened by state: call with its `open`, give the result to `onCloseAutoFocus`.
 * A handler that ran before and prevented the default (it sent focus somewhere itself) is respected.
 */
export function useFocusReturn(open: boolean): (e: Event) => void {
  const from = useRef<HTMLElement | null>(null);
  const was = useRef(false);
  // Read while rendering the open: by the first effect the dialog already holds the focus.
  if (open && !was.current) {
    const el = typeof document === 'undefined' ? null : document.activeElement;
    from.current = el instanceof HTMLElement && el !== document.body ? el : null;
  }
  was.current = open;
  return useCallback((e: Event) => {
    if (e.defaultPrevented) return;
    // Another dialog opened as this one closed (Settings from the palette's row): the keyboard is its own.
    if (document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]')) {
      from.current = null;
      return;
    }
    const to = returnTarget(from.current, composerField());
    from.current = null;
    if (!to) return;
    e.preventDefault();
    to.focus({ preventScroll: true });
  }, []);
}
