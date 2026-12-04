/**
 * What the side panel's tab row measures of its own type (the longest name's box, a figure's box and
 * each digit after the first), kept for every row after the first.
 *
 * The panel's contents are made again for every chat (`RailInner` is keyed by the chat), and the row
 * measured its type again in the commit of every change of chat, and once more on `fonts.ready`
 * (settled at once by then): each a forced style and layout of the whole window, the conversation the
 * change had just built included. About 200 ms of a switch with the panel open. The type is the same
 * for every chat: it is measured once per interface zoom, and once more after the interface font has
 * loaded if it was measured in the fallback.
 */
export interface RowType {
  longest: number;
  count: number;
  digit: number;
}

let seen: { zoom: number; type: RowType; fonts: boolean } | null = null;

/** The row's type at `zoom`: measured by `measure` only when nothing fits it yet. `fonts`: the interface font has loaded now. */
export function rowType(zoom: number, fonts: boolean, measure: () => RowType): RowType {
  if (seen && seen.zoom === zoom && (seen.fonts || !fonts)) return seen.type;
  const type = measure();
  seen = { zoom, type, fonts };
  return type;
}

/** For tests: forgets what was measured. */
export function forgetRowType() {
  seen = null;
}
