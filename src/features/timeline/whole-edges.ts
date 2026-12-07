import { uiZoom } from '@/lib/motion';

/**
 * Round 11: the conversation's fades end on whole lines (the phone's `whole-lines.ts`, for the desktop).
 *
 * The top fade under the bar (`.tl::before`, 12 px) and the ink above the dock while the reader is up the
 * conversation (`.tl::after` with "Jump to latest", `.tl-jump-pair::before` short of it) are fixed gradients,
 * so whichever line stood in one at rest showed as a ghost: the tails of a line under the bar (X-agent), a
 * heading at a third of its ink over "Jump to latest" (D02b), a diff's row dissolving into the pill (D02c).
 *
 * At rest (never while the view moves, never while it follows a turn that streams) the line in each fade is
 * looked up and a cover is laid over it: under the bar a cut line is covered whole down to its lower edge;
 * above the dock the line the fade would cut is covered from its upper edge. The fades themselves never
 * change. A cover is a layer of its own (`.tl-covers::before` and `::after`, timeline.css: the pseudo-elements
 * of a box with no layout of its own, as "Jump to latest"'s dissolve is) that comes and goes by a short fade of
 * its opacity on the compositor (140 ms, linear), never in one frame; its measures are written on that box alone (registered,
 * not inherited), so a lay restyles two pseudo-elements, never the conversation. Its air and its dissolve fit
 * the gap to the next line, so covering one line never leaves the next one in a dissolve.
 *
 * Every measure is in layout px (what the stylesheet's lengths are): the page's rects and carets are in the
 * viewport's, divided by the interface's zoom (`uiZoom`). The covers are laid again at rest when the content
 * or the dock changes size, never in a frame loop.
 *
 * `headCover`, `footCover` and `measureCovers` are pure; `lineAt` reads the page (one caret lookup per probe).
 */
export interface Line {
  top: number;
  bottom: number;
  /**
   * The line is part of a block (code, a diff, a table, a widget, a picture, a card: `BLOCKS`), or the probe
   * stood on such a block where it has no text line. A cover never hides any of it (round 13: a cover laid
   * over a diff's label left the block an empty rim over a dead band 70 to 100 px tall above the pane); the
   * block shows its own top and goes under the fade.
   */
  block?: boolean;
}

/**
 * What a cover may never hide: a block a cut line belongs to. Only a line of running text (a paragraph, a
 * heading, a list item, a step's line) is covered whole, and at most one.
 */
export const BLOCKS = '.cb, .dv-body, .md-tablewrap, table, .gw, figure, img, .md-img, .fcard, .notice-error, .plan, .user-card, .term';

/** A cover: solid ink to `solid` px from its edge (under the bar, or from the pane's top up), then `fade` px of dissolve. */
export interface Cover {
  solid: number;
  fade: number;
}

/** The top fade's height under the bar (px, `.tl::before`): a line crossing it is a ghost. */
export const HEAD_FADE = 12;
/** Air between a line and the ink's edge, at most (px). */
export const LINE_AIR = 3;
/** The most a cover grows for one line (px): a text line or a table's row, never a tall block that is no line. */
export const LINE_MAX = 44;
/** The dissolve beside a covered line, at most (px): it lies in the gap to the next line. */
export const GAP_FADE = 6;
/** How long the view must be still before the covers are laid (ms). */
export const REST_MS = 180;
/**
 * A cover's own fade in or out (ms; timeline.css `.tl-covers`, linear: an eased curve put half of the change in
 * the first frame): shorter than `REST_MS`, so a cover never moves while it shows.
 */
export const COVER_MS = 140;
/**
 * The ink above the dock (px above the pane's top): solid up to `solid`, a fade up to `top`. Away from the end
 * (`.tl::after`) solid 50 (the pill stands on ink) and gone at 74; short of it (`.tl-jump-pair::before`) solid 3
 * and gone at 28. Round 13: gone at 90 the fade, with a line covered above it, stood as a band of nothing
 * 70 to 100 px tall between the last words read and the pane.
 */
export const FOOT_AWAY = { solid: 50, top: 74 } as const;
export const FOOT_NEAR = { solid: 3, top: 28 } as const;
/** The pane's top stands this far under the dock's height (timeline.css: `bottom: calc(var(--dock-h) - 34px)`). */
export const PANE_INSET = 34;

/**
 * The air and dissolve beside a covered line that fit `gap` (px to the next line's glyphs; null: none near):
 * both kept 1 px clear of the next line, the air a third of what there is.
 */
export function fitGap(gap: number | null): { air: number; fade: number } {
  // Whole px: a cover's edges stand on whole px from the line's own whole edge.
  const room = gap == null ? LINE_AIR + GAP_FADE : Math.max(0, Math.min(LINE_AIR + GAP_FADE, Math.floor(gap - 1 + 0.01)));
  const air = Math.min(LINE_AIR, Math.floor(room / 3));
  return { air, fade: room - air };
}

/** Up to a whole px, a hair's error of the zoom's division taken as none. */
const up = (v: number) => Math.ceil(v - 0.01);

/**
 * Under the bar: the cover for `line` (px from the scroller's top), `next` the top of the line under it (or
 * null). Null: the fade cuts no line.
 */
export function headCover(line: Line | null, next: number | null = null): Cover | null {
  if (!line || line.block || line.bottom - line.top > LINE_MAX) return null;
  // A line that the fade reaches but that ends above its solid part, or begins below the fade, is no ghost.
  if (line.bottom <= 2.5 || line.top >= HEAD_FADE - 0.5) return null;
  const { air, fade } = fitGap(next == null ? null : next - line.bottom);
  return { solid: up(line.bottom) + air, fade };
}

/**
 * Above the dock (`pane` the pane's top, px from the same origin as `line`; `zone` the fade's measures): the
 * cover from the pane's top up to the upper edge of the line the fade would cut, `prev` the bottom of the line
 * above it (or null). Null: no line in the fade.
 */
export function footCover(pane: number, zone: { solid: number; top: number }, line: Line | null, prev: number | null = null): Cover | null {
  if (!line || line.block || line.bottom - line.top > LINE_MAX) return null;
  const solidTop = pane - zone.solid;
  const fadeTop = pane - zone.top;
  // Wholly in the solid ink, or wholly above the fade: whole either way.
  if (line.top >= solidTop - 0.5 || line.bottom <= fadeTop + 0.5) return null;
  const { air, fade } = fitGap(prev == null ? null : line.top - prev);
  return { solid: up(pane - line.top) + air, fade };
}

/** What `measureCovers` reads of the page: viewport px, as rects and carets give them. */
export interface View {
  /** `.tl`'s top and bottom (viewport px). */
  top: number;
  bottom: number;
  /** The interface's zoom (`uiZoom()`). */
  zoom: number;
  /** The dock's height (`--dock-h`, layout px). */
  dock: number;
  /** The fade above the dock now, or null (at the end there is none). */
  zone: { solid: number; top: number } | null;
  /** The text line crossing viewport `y` (its glyphs' top and bottom, viewport px), or null. */
  probe: (y: number) => Line | null;
}

/** The covers for a view, in layout px (null: none). Probes run on whole layout px, converted to the viewport's. */
export function measureCovers(v: View): { head: Cover | null; foot: Cover | null } {
  const z = v.zoom > 0 ? v.zoom : 1;
  // Layout px from `.tl`'s top, both ways.
  const at = (y: number) => v.top + y * z;
  const line = (y: number): Line | null => {
    const l = v.probe(at(y));
    return l ? { top: (l.top - v.top) / z, bottom: (l.bottom - v.top) / z, ...(l.block ? { block: true } : null) } : null;
  };
  const first = (ys: number[]) => {
    for (const y of ys) {
      const l = line(y);
      if (l) return l;
    }
    return null;
  };
  const reach = LINE_AIR + GAP_FADE + 1;
  // Under the bar.
  const cut = first([3, 7, HEAD_FADE - 1]);
  let next: number | null = null;
  if (cut) {
    for (let d = 1; d <= reach && next == null; d++) {
      const l = line(cut.bottom + d);
      if (l && l.top >= cut.bottom - 0.5) next = l.top;
    }
  }
  const head = headCover(cut, next);
  // Above the dock.
  let foot: Cover | null = null;
  if (v.zone) {
    const pane = (v.bottom - v.top) / z - (v.dock - PANE_INSET);
    const ys: number[] = [];
    for (let y = pane - v.zone.top + 2; y < pane - v.zone.solid; y += 6) ys.push(y);
    // And right over the solid ink: a block whose top stands there would otherwise go under a cover unseen.
    if (ys.length && ys[ys.length - 1] < pane - v.zone.solid - 1.5) ys.push(pane - v.zone.solid - 1);
    // The cover reaches from the pane's top up to the line it covers, so it hides whatever stands below that
    // line too: only a text line with no block under it in the fade is covered (a lead-in over a diff is not).
    let l: Line | null = null;
    for (const y of ys) {
      const at = line(y);
      if (!at) continue;
      if (at.block) l = null;
      else if (!l) l = at;
    }
    let prev: number | null = null;
    if (l) {
      for (let d = 1; d <= reach && prev == null; d++) {
        const p = line(l.top - d);
        if (p && p.bottom <= l.top + 0.5) prev = p.bottom;
      }
    }
    foot = footCover(pane, v.zone, l, prev);
  }
  return { head, foot };
}

type CaretDoc = Document & { caretRangeFromPoint?: (x: number, y: number) => Range | null };

/**
 * The text line that crosses `y` inside `scroller`, looked up at each of `xs` (a short line, a list's indent
 * may not reach one of them): its glyphs' top and bottom, or null where no text stands at `y` (viewport px).
 */
export function lineAt(scroller: HTMLElement, xs: number[], y: number): Line | null {
  const doc = scroller.ownerDocument as CaretDoc;
  if (!doc.caretRangeFromPoint) return null;
  let line: Line | null = null;
  let block = false;
  for (const x of xs) {
    const r = doc.caretRangeFromPoint(x, y);
    const node = r?.startContainer;
    let crossed = false;
    if (r && node && node.nodeType === 3 && scroller.contains(node)) {
      const len = (node as Text).length;
      if (len) {
        // A caret has no box of its own at a line's end: the character beside it has the line's.
        const at = Math.min(r.startOffset, len - 1);
        r.setStart(node, at);
        r.setEnd(node, at + 1);
        for (const b of r.getClientRects()) {
          if (b.height <= 0 || b.top > y || b.bottom < y) continue;
          crossed = true;
          line = line ? { top: Math.min(line.top, b.top), bottom: Math.max(line.bottom, b.bottom) } : { top: b.top, bottom: b.bottom };
        }
      }
      if (crossed) {
        if (node.parentElement?.closest(BLOCKS)) block = true;
        continue;
      }
    }
    // No line crosses y here (a caret in a gap lands on the nearest line, maybe another block's): what stands at
    // the point itself. A picture, a widget's frame, a block's padding or rim is a block the cover must leave.
    const el = doc.elementFromPoint?.(x, y);
    if (el && scroller.contains(el) && el.closest(BLOCKS)) block = true;
  }
  if (!block) return line;
  return line ? { ...line, block: true } : { top: y, bottom: y, block: true };
}

/** Where to look for a line across the reading column (viewport px): its text edge, a list's indent, the middle, the far side. */
export const probeXs = (left: number, width: number, zoom = 1) => [left + 4 * zoom, left + 44 * zoom, left + width / 2, left + width - 24 * zoom];

const same = (a: Cover | null, b: Cover | null) => (!a && !b) || (!!a && !!b && Math.abs(a.solid - b.solid) < 0.5 && Math.abs(a.fade - b.fade) < 0.5);

/**
 * Lays the covers of `tl` (the `.tl` box) at rest, into `covers` (`.tl-covers`, the box whose pseudo-elements
 * draw them). `ready` says whether they may be laid now (not while the view follows a turn that streams).
 * Returns the undo.
 */
export function wholeEdges(tl: HTMLElement, scroller: HTMLElement, covers: HTMLElement, ready: () => boolean): () => void {
  let timer = 0;
  let laid: { head: Cover | null; foot: Cover | null } = { head: null, foot: null };
  const shown = () => !!(laid.head || laid.foot);
  // A cover goes by its own fade (the attribute off), its measures kept until it has gone.
  const clear = () => {
    if (!shown()) return;
    laid = { head: null, foot: null };
    covers.removeAttribute('data-head');
    covers.removeAttribute('data-foot');
  };
  const measure = () => {
    const s = scroller.getBoundingClientRect();
    const r = tl.getBoundingClientRect();
    const z = uiZoom();
    const style = getComputedStyle(tl);
    const column = (parseFloat(style.getPropertyValue('--column')) || 760) * z;
    const left = Math.max(s.left, s.left + (s.width - column) / 2);
    const xs = probeXs(left, Math.min(column, s.width), z);
    const zone = tl.hasAttribute('data-away') ? FOOT_AWAY : tl.hasAttribute('data-near') ? FOOT_NEAR : null;
    return measureCovers({
      top: r.top,
      bottom: r.bottom,
      zoom: z,
      dock: parseFloat(style.getPropertyValue('--dock-h')) || 150,
      zone: zone && scroller.querySelector('.tl-content') ? zone : null,
      probe: (y) => (y >= s.top && y <= s.bottom ? lineAt(scroller, xs, y) : null),
    });
  };
  const put = (k: string, v: number) => covers.style.setProperty(k, `${v}px`);
  const lay = () => {
    timer = 0;
    if (!ready() || !tl.isConnected) return;
    const next = measure();
    // Still right as it stands: nothing changes on screen.
    if (same(next.head, laid.head) && same(next.foot, laid.foot)) return;
    // A cover that shows and must move first goes; the new one is laid once it has.
    if (shown()) {
      clear();
      timer = window.setTimeout(lay, COVER_MS + 20);
      return;
    }
    laid = next;
    if (next.head) {
      put('--tl-head', next.head.solid);
      put('--tl-head-fade', next.head.fade);
      covers.setAttribute('data-head', '');
    }
    if (next.foot) {
      put('--tl-foot-x', next.foot.solid);
      put('--tl-foot-fade', next.foot.fade);
      covers.setAttribute('data-foot', '');
    }
  };
  const later = (ms = REST_MS) => {
    window.clearTimeout(timer);
    timer = window.setTimeout(lay, ms);
  };
  // The view moves: what is covered moves under the cover, so it goes at once (by its fade).
  const onScroll = () => {
    clear();
    later();
  };
  scroller.addEventListener('scroll', onScroll, { passive: true });
  // The view as it opens, once it has stood still.
  later(REST_MS * 3);
  // "Jump to latest" coming or going changes which fade is there.
  const mo = new MutationObserver(() => later());
  mo.observe(tl, { attributes: true, attributeFilter: ['data-away', 'data-near'] });
  // The content (a fold opened, a widget's late height) or the stage changing size, and the dock growing:
  // looked at again at rest, and a cover that still fits stays as it is.
  const content = scroller.querySelector('.tl-content');
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => later()) : null;
  if (ro) {
    ro.observe(tl);
    if (content) ro.observe(content);
  }
  const host = tl.closest<HTMLElement>('.stage-body');
  let dock = host?.style.getPropertyValue('--dock-h') ?? '';
  const dm = new MutationObserver(() => {
    const now = host?.style.getPropertyValue('--dock-h') ?? '';
    if (now === dock) return;
    dock = now;
    later();
  });
  if (host) dm.observe(host, { attributes: true, attributeFilter: ['style'] });
  return () => {
    window.clearTimeout(timer);
    mo.disconnect();
    dm.disconnect();
    ro?.disconnect();
    scroller.removeEventListener('scroll', onScroll);
    clear();
  };
}
