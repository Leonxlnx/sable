/**
 * Round 11: the conversation's fades end on whole lines (the phone's `whole-lines.ts`, for the desktop).
 *
 * The top fade under the bar (`.tl::before`, 12 px) and the ink above the dock while the reader is up the
 * conversation (`.tl::after` with "Jump to latest", `.tl-jump-pair::before` short of it) are fixed gradients,
 * so whichever line stood in one at rest showed as a ghost: the tails of a line under the bar (X-agent), a
 * heading at a third of its ink over "Jump to latest" (D02b), a diff's row dissolving into the pill (D02c).
 * At rest (never while the view moves, never while it follows a turn that streams) the line in each fade is
 * looked up and the fade's solid ink is laid to that line's own edge: under the bar a cut line is covered
 * whole down to its lower edge; above the dock the line the fade would cut is covered from its upper edge.
 * What is left of a fade is a few px in the gap between two lines. The extra ink is two custom properties on
 * `.tl` (`--tl-head`, `--tl-foot-x`), read by the pseudo-elements; nothing is measured in a frame loop.
 *
 * `headCover` and `footCover` are pure; `lineAt` reads the page (one caret lookup per probe, at rest only).
 */
export interface Line {
  top: number;
  bottom: number;
}

/** The top fade's height under the bar (px, `.tl::before`): a line crossing it is a ghost. */
export const HEAD_FADE = 12;
/** Air between a line and the ink's edge (px). */
export const LINE_AIR = 3;
/** The most a cover grows for one line (px): a text line or a table's row, never a tall block that is no line. */
export const LINE_MAX = 44;
/** What is left of a fade beside a covered line, in the gap to the next (px). */
export const GAP_FADE = 6;
/** How long the view must be still before the fades are laid to whole lines (ms). */
export const REST_MS = 180;
/**
 * The ink above the dock (px above the pane's top): solid up to `solid`, a fade up to `top`. Away from the end
 * (`.tl::after`) solid 50 and gone at 90; short of it (`.tl-jump-pair::before`) solid 3 and gone at 28.
 */
export const FOOT_AWAY = { solid: 50, top: 90 } as const;
export const FOOT_NEAR = { solid: 3, top: 28 } as const;

/** Under the bar (`edge` the scroller's top): how much more solid ink the head needs to cover a cut line whole. 0: none cut. */
export function headCover(edge: number, line: Line | null): number {
  if (!line || line.bottom - line.top > LINE_MAX) return 0;
  // A line that the fade reaches but that ends above its solid part, or begins below the fade, is no ghost.
  if (line.bottom <= edge + 2.5 || line.top >= edge + HEAD_FADE - 0.5) return 0;
  return Math.max(0, Math.ceil(line.bottom - edge - 2) + LINE_AIR);
}

/**
 * Above the dock (`pane` the pane's top in the page, `zone` the fade's measures): how much more solid ink the
 * foot needs so the line its fade would cut is covered from its upper edge. 0: no line in the fade.
 */
export function footCover(pane: number, zone: { solid: number; top: number }, line: Line | null): number {
  if (!line || line.bottom - line.top > LINE_MAX) return 0;
  const solidTop = pane - zone.solid;
  const fadeTop = pane - zone.top;
  // Wholly in the solid ink, or wholly above the fade: whole either way.
  if (line.top >= solidTop - 0.5 || line.bottom <= fadeTop + 0.5) return 0;
  return Math.max(0, Math.ceil(solidTop - line.top) + LINE_AIR);
}

type CaretDoc = Document & { caretRangeFromPoint?: (x: number, y: number) => Range | null };

/**
 * The text line that crosses `y` inside `scroller`, looked up at each of `xs` (a short line, a list's indent
 * may not reach one of them): its glyphs' top and bottom, or null where no text stands at `y`.
 */
export function lineAt(scroller: HTMLElement, xs: number[], y: number): Line | null {
  const doc = scroller.ownerDocument as CaretDoc;
  if (!doc.caretRangeFromPoint) return null;
  let line: Line | null = null;
  for (const x of xs) {
    const r = doc.caretRangeFromPoint(x, y);
    const node = r?.startContainer;
    if (!r || !node || node.nodeType !== 3 || !scroller.contains(node)) continue;
    const len = (node as Text).length;
    if (!len) continue;
    // A caret has no box of its own at a line's end: the character beside it has the line's.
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

/** The first line found crossing any of `ys` (probed top to bottom). */
function lineIn(scroller: HTMLElement, xs: number[], ys: number[]): Line | null {
  for (const y of ys) {
    const l = lineAt(scroller, xs, y);
    if (l) return l;
  }
  return null;
}

/** Where to look for a line across the reading column: its text edge, a list's indent, the middle, the far side. */
export const probeXs = (left: number, width: number) => [left + 4, left + 44, left + width / 2, left + width - 24];

/**
 * Lays the fades of `tl` (the `.tl` box) to whole lines at rest. `ready` says whether they may be laid now
 * (not while the view follows a turn that streams). Returns the listener's undo.
 */
export function wholeEdges(tl: HTMLElement, scroller: HTMLElement, ready: () => boolean): () => void {
  let timer = 0;
  let laid = false;
  const clear = () => {
    if (!laid) return;
    laid = false;
    for (const k of ['--tl-head', '--tl-head-fade', '--tl-foot-x', '--tl-foot-fade']) tl.style.removeProperty(k);
  };
  const lay = () => {
    timer = 0;
    if (!ready() || !tl.isConnected) return;
    const s = scroller.getBoundingClientRect();
    const col = scroller.querySelector('.tl-content');
    const style = getComputedStyle(tl);
    const column = parseFloat(style.getPropertyValue('--column')) || 760;
    const left = Math.max(s.left, s.left + (s.width - column) / 2);
    const xs = probeXs(left, Math.min(column, s.width));
    const head = headCover(s.top, lineIn(scroller, xs, [s.top + 3, s.top + 7, s.top + HEAD_FADE - 1]));
    let foot = 0;
    const zone = tl.hasAttribute('data-away') ? FOOT_AWAY : tl.hasAttribute('data-near') ? FOOT_NEAR : null;
    if (zone && col) {
      const dock = parseFloat(style.getPropertyValue('--dock-h')) || 150;
      const pane = tl.getBoundingClientRect().bottom - (dock - 34);
      const ys = [];
      for (let y = pane - zone.top + 2; y < pane - zone.solid; y += 6) ys.push(y);
      foot = footCover(pane, zone, lineIn(scroller, xs, ys));
    }
    laid = head > 0 || foot > 0;
    const put = (k: string, v: number) => (v > 0 ? tl.style.setProperty(k, `${v}px`) : tl.style.removeProperty(k));
    put('--tl-head', head);
    put('--tl-head-fade', head > 0 ? GAP_FADE : 0);
    put('--tl-foot-x', foot);
    put('--tl-foot-fade', foot > 0 ? GAP_FADE : 0);
  };
  const onScroll = () => {
    clear();
    window.clearTimeout(timer);
    timer = window.setTimeout(lay, REST_MS);
  };
  scroller.addEventListener('scroll', onScroll, { passive: true });
  // The view as it opens, once it has stood still.
  timer = window.setTimeout(lay, REST_MS * 3);
  // "Jump to latest" coming or going changes which fade is there.
  const mo = new MutationObserver(() => {
    window.clearTimeout(timer);
    timer = window.setTimeout(lay, REST_MS);
  });
  mo.observe(tl, { attributes: true, attributeFilter: ['data-away', 'data-near'] });
  return () => {
    window.clearTimeout(timer);
    mo.disconnect();
    scroller.removeEventListener('scroll', onScroll);
    clear();
  };
}
