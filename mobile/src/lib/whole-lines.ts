/**
 * Cook r10: a fade over the conversation ends on a whole line.
 *
 * The head's fade and the ink over the prompt bar were fixed gradients, so whichever line stood there at rest showed
 * at a tenth to a third of itself: a ghost line under the title, another over the bar, a card with its rim running
 * into the fade. At rest (never while the conversation moves) the line at each edge is measured and the ink is laid
 * to a line's own edge: under the head a line the edge cuts is covered whole, down to its lower edge; over the bar
 * the line the zone's top would cut is covered from its upper edge. What is left of a fade is a few px in the gap
 * between two lines. While the jump key shows, the zone over the bar is tall enough to hold it: the key stands in
 * ink at the right text edge, never on words.
 *
 * `headCover` and `footCover` are pure; `lineAt` reads the page (one caret lookup per probe, at rest only).
 */
export interface Line {
  top: number;
  bottom: number;
}

/** The ink over the bar while the jump key shows (px): the 36 px key, 10 under it and 10 over it. */
export const FOOT_ZONE = 56;
/** The ink over the bar otherwise (px): a line that would only show its upper half over the pane. */
export const FOOT_NEAR = 14;
/** Within this many px of the end a view that keeps the end has nothing passing under the bar (lib/follow.ts `END_NEAR`). */
export const FOLLOW_NEAR = 48;
/** Air between a line and the ink's edge (px). */
export const LINE_AIR = 3;
/** The most a cover grows past its zone for a line (px): a text line, never a tall thing that is no line. */
export const LINE_MAX = 44;
/** What is left of the fade, in the gap between two lines (px). */
export const GAP_FADE = 6;

/** Under the head: how far the whole ink reaches below its edge (px), and the fade after it. No line cut: a clean edge. */
export function headCover(edge: number, line: Line | null): { cover: number; fade: number } {
  if (!line || line.top >= edge - 0.5 || line.bottom <= edge + 0.5 || line.bottom - line.top > LINE_MAX) return { cover: 0, fade: 0 };
  return { cover: Math.ceil(line.bottom - edge) + LINE_AIR, fade: GAP_FADE };
}

/** The least of a card that must stand under the head's ink for it to get a lid (px): a card nearly gone gets none. */
export const LID_MIN = 24;
/**
 * cook r11, part two: a card (a code block, a table) the head's ink cuts. The ink ended its two walls dead, a box with
 * its lid sawn off (critic r16 P02), and no fade can help: code lines nearly touch, so a fade half-shows the next one.
 * The cut card keeps its rim instead: a lid on the ink's lower edge (`inkEnd`), its round corners and the hairline
 * between them drawn in the card's own rim (chat.css `.head-lid`).
 */
export function cardLid(inkEnd: number, card: { top: number; bottom: number }): boolean {
  return card.top < inkEnd - 1 && card.bottom > inkEnd + LID_MIN;
}

/** Over the bar: how far the whole ink reaches above the pane's top (px): the zone, or up to the top of the line the zone's top would cut. */
export function footCover(pane: number, zone: number, line: Line | null): number {
  const top = pane - zone;
  if (!line || line.top >= top - 0.5 || line.bottom <= top + 0.5 || line.bottom - line.top > LINE_MAX) return zone;
  return Math.ceil(pane - line.top) + LINE_AIR;
}

type CaretDoc = Document & { caretRangeFromPoint?: (x: number, y: number) => Range | null };

/**
 * The text line that crosses `y` inside `scroller`, looked up at each of `xs` (a short line, a list's indent or a
 * bubble at the right may not reach one of them): its glyphs' top and bottom, or null where no text stands at `y`.
 */
export function lineAt(scroller: HTMLElement, xs: number[], y: number): Line | null {
  const doc = scroller.ownerDocument as CaretDoc;
  if (!doc.caretRangeFromPoint) return null;
  let line: Line | null = null;
  for (const x of xs) {
    const r = doc.caretRangeFromPoint(x, y);
    const node = r?.startContainer;
    if (!r || !node || node.nodeType !== 3 || !scroller.contains(node)) continue;
    // a caret has no box of its own at a line's end: the character beside it has the line's
    const len = (node as Text).length;
    if (!len) continue;
    const at = Math.min(r.startOffset, len - 1);
    r.setStart(node, at);
    r.setEnd(node, at + 1);
    for (const b of r.getClientRects()) {
      if (b.height <= 0 || b.top > y || b.bottom < y) continue;
      line = line ? { top: Math.min(line.top, b.top), bottom: Math.max(line.bottom, b.bottom) } : { top: b.top, bottom: b.bottom };
    }
  }
  return line;
}

/** Where to look for a line across a column from `left`, `width` wide: its text edge, a list's indent, the middle, the far side. */
export const probeXs = (left: number, width: number, gutter = 20) => [left + gutter + 4, left + gutter + 44, left + width / 2, left + width - gutter - 24];

/**
 * The ink over the bar while the view moves (pure; review r10 M3): its plain zone, known without looking at a line.
 * Nothing at the conversation's end or while the view keeps it (`following`): the newest line stands clear of the
 * bar. The key's zone while the jump key shows, from the key's first frame, so it never stands on words. Else the
 * short zone. The line-by-line extension is added at rest only (`footCover`).
 */
export function plainZone(s: { gap: number; jump: boolean; following: boolean }): number {
  // (`following` counts only near the end: a view that stands far back and was not let go by a finger, as after a
  // jump from code or a fold opened above, still shows the key and needs its ink)
  if (s.gap < 2 || (s.following && s.gap < FOLLOW_NEAR)) return 0;
  return s.jump ? FOOT_ZONE : FOOT_NEAR;
}

/** The cover's height for `up` px of ink over the pane, `base` being the pane's top above the screen's end. */
export const coverHeight = (base: number, up: number) => (up > 0 ? Math.round(base + up + GAP_FADE) : 0);

/**
 * Whether the head's whole-line edge may be laid (review r10 M2): never while a turn streams under a view that
 * follows it, where a line passes every moment and "rest" between two lines laid it and dropped it again.
 */
export const headMayLay = (s: { busy: boolean; following: boolean }) => !(s.busy && s.following);
