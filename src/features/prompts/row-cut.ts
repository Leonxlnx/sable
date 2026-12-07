/**
 * Where the row of ink that "Show all" stands in begins, under a plan cut by its well (PermissionCard `FadeScroll`,
 * `.pc-plan > .pc-fade[data-row]` in prompts.css): between two lines, never through one. The row is `ROW_MIN` px
 * over the well's foot at the least; a line it would cross is taken under it whole, from `ROW_AIR` px over the line's
 * top, and the fade above it (`--pc-row`'s ramp) dissolves the line before. Round 19 (r35 X-plan: the fifth step stood
 * half a line under the pill, a sliver of glyph tops touching it).
 */

/** The row's least height over the well's foot (px): the pill stands 3 to 25 px over it. */
export const ROW_MIN = 32;
/** The air left over a line the row takes whole (px): an inline code's pill reaches a little over its glyphs. */
export const ROW_AIR = 3;

/**
 * The row's height (px) for lines whose boxes are `lines` (tops and bottoms, the well's own coordinates, any order)
 * in a well whose foot is at `foot`: `ROW_MIN`, or more so that no line crosses the row's top. Pure.
 */
export function rowFor(lines: readonly { top: number; bottom: number }[], foot: number): number {
  let top = foot - ROW_MIN;
  // A line taken under the row can bring the row's top across the line above it: read again until none crosses.
  for (let moved = true; moved; ) {
    moved = false;
    for (const l of lines) {
      if (l.top < top && l.bottom > top + 0.5) {
        top = l.top - ROW_AIR;
        moved = true;
      }
    }
  }
  return Math.max(ROW_MIN, Math.round(foot - top));
}

/** The lines near the well's foot, read from its text as laid out (only the blocks that reach that far are read). */
export function rowCut(well: HTMLElement): number {
  const box = well.getBoundingClientRect();
  const foot = box.bottom;
  const near = foot - ROW_MIN - 64;
  const lines: { top: number; bottom: number }[] = [];
  const range = document.createRange();
  const walk = document.createTreeWalker(well, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => {
      const p = n.parentElement;
      if (!p || p.closest('.pc-fade, .pc-expand') || !n.textContent?.trim()) return NodeFilter.FILTER_REJECT;
      const r = p.getBoundingClientRect();
      return r.bottom < near || r.top > foot ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
    },
  });
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    range.selectNodeContents(n);
    for (const r of Array.from(range.getClientRects())) if (r.height > 0 && r.bottom > near && r.top < foot) lines.push({ top: r.top, bottom: r.bottom });
  }
  return rowFor(lines, foot);
}
