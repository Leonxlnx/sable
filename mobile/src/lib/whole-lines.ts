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

/** The ink over the bar while the jump key shows (px): the 36 px key, 18 under it (cook r13: its own air over the pane) and 10 over it. */
export const FOOT_ZONE = 64;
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

/**
 * cook r12: the head's whole-line edge while a turn streams under a following view. Until now the head kept its soft
 * fade there (review r10 M2: laid between two lines and dropped again, it blinked), and a table row or a heading passing
 * under it stood half-shown in the fade. Now the lines under the head's edge are read after a frame (`readStream`: every
 * line from the edge down to `reachTo`, the card that crosses it), kept in the conversation's own coordinates (their
 * place on screen plus the scroll offset when read), and each time the conversation writes its offset the ink is laid
 * from them with no read at all (`streamInk`), a card it cuts keeping its rim. They are read again when the view has
 * travelled through what is known (`streamStale`) and now and then (`STREAM_READ_MS`), at most once a frame.
 *
 * Second start: the ink leads. Covering a line only once the edge had cut it showed it cut for its first frames (M06 at
 * 60 Hz: 108 of 205 frames with a line at the edge, 54 still once the wipe was quicker; at 120 Hz 88 of 332), since a
 * wipe that begins with the cut is behind by its own length. Now the next line is wiped from its top in the `WIPE_MS`
 * before its top reaches the edge (`streamLead`: how far the view travels in that time at its pace now), so a line under
 * the head is whole or gone; the ink's lower edge glides from where it stands to the next line's foot, never back to the
 * edge in between, all by the clock (60 and 120 frames a second alike).
 */
export interface StreamCard extends Line {
  /** Its left edge and width (viewport px when read), for the lid. */
  x: number;
  w: number;
  table: boolean;
}
export interface Stream {
  /** The head's lower edge (viewport px). */
  edge: number;
  /** The lines from the edge down to `reachTo` when read, top to bottom, in the conversation's coordinates. */
  lines: Line[];
  /** How far down the read looked (conversation coordinates): no line above it is unknown. */
  reachTo: number;
  card: StreamCard | null;
}
/** How long the ink takes to come down over the next line (ms): a motion of its own, never one frame. */
export const WIPE_MS = 40;
/** How far ahead of the edge the next line's wipe begins (px): the view's travel in `WIPE_MS`, within these bounds. */
export const LEAD_MIN = 2;
export const LEAD_MAX = 22;
export const streamLead = (pxPerMs: number) => Math.max(LEAD_MIN, Math.min(LEAD_MAX, pxPerMs * WIPE_MS));
/** Writes of the view further apart than this (ms) tell nothing of its pace. */
export const PACE_GAP_MS = 70;
/** How far under the edge lines are read (px): the lead and a line under it. */
export const STREAM_LOOK = 60;
/** The lines are read again at least this often while the stream moves (ms): what changed above them is caught. */
export const STREAM_READ_MS = 300;

/** The line the ink must hold with the offset at `pos`: the lowest known one the edge cuts or that comes within `lead` px of it. */
export function streamPick(s: Stream, pos: number, lead: number): Line | null {
  let pick: Line | null = null;
  for (const l of s.lines) {
    const top = l.top - pos;
    const bottom = l.bottom - pos;
    if (bottom - top > LINE_MAX || bottom <= s.edge + 0.5) continue;
    if (top < s.edge + lead) pick = l;
    else break;
  }
  return pick;
}

/** The ink's lower edge in the conversation's coordinates: on its way from `from` to `to` since `since`. */
export interface Ink {
  from: number;
  to: number;
  since: number;
}
/** How far the ink has come `ms` after it set off (0..1, eased out). */
export const wipeShare = (ms: number) => (ms >= WIPE_MS ? 1 : ms <= 0 ? 0 : 1 - (1 - ms / WIPE_MS) ** 2);
export const inkEnd = (ink: Ink, now: number, instant = false) => (instant ? ink.to : ink.from + (ink.to - ink.from) * wipeShare(now - ink.since));

/**
 * One write of the stream's head (pure; `ink` is updated): the line picked at `pos` with `lead` sets the ink off toward
 * its foot from where it stands now; the cover is what of the ink stands under the edge (px), at most a line's.
 * `instant` (reduced motion, a jump of the view past any lead as when a block lands, the stream turning on with a line
 * already cut) lays it there at once, in the frame the view itself changes, and leaves it standing there.
 */
export function streamInk(ink: Ink, s: Stream, pos: number, lead: number, now: number, instant = false): { cover: number; fade: number; line: Line | null } {
  const line = streamPick(s, pos, lead);
  if (line && Math.abs(line.bottom + LINE_AIR - ink.to) >= 1) {
    ink.from = instant ? line.bottom + LINE_AIR : Math.max(inkEnd(ink, now), s.edge + pos);
    ink.to = line.bottom + LINE_AIR;
    ink.since = now;
  } else if (instant) ink.from = ink.to;
  const cover = Math.max(0, Math.min(LINE_MAX + LINE_AIR, Math.ceil(inkEnd(ink, now, instant) - pos - s.edge)));
  return { cover, fade: cover > 0 ? GAP_FADE : 0, line };
}

/** Whether the view has travelled through what is known at `pos`: the lead would reach past the last stretch read. */
export const streamStale = (s: Stream, pos: number) => s.reachTo - pos < s.edge + LEAD_MAX + 1;

/**
 * Reads the lines under the head's `edge` (viewport px) with the conversation's offset at `pos`: every line from the edge
 * down `STREAM_LOOK` px (probes at `xs`: the text edge, a list's indent, the middle; a few caret lookups each 9 px or a
 * line), and the card crossing the edge or about to (`mid`, the column's middle). Only after a frame, when the layout is
 * there anyway.
 */
export function readStream(scroller: HTMLElement, xs: number[], mid: number, edge: number, pos: number): Stream {
  const lines: Line[] = [];
  let y = edge + 1;
  let reach = edge + 1;
  while (y <= edge + STREAM_LOOK) {
    const l = lineAt(scroller, xs, y);
    if (!l) {
      // (no line crosses y, and none shorter than 9 px is a line: known to here)
      reach = y;
      y += 9;
      continue;
    }
    const last = lines[lines.length - 1];
    if (!last || l.top > last.bottom - 0.5) lines.push(l);
    reach = Math.max(y, l.bottom);
    y = Math.max(y + 1, l.bottom + 1);
  }
  let card: StreamCard | null = null;
  for (const at of [edge + 1, edge + STREAM_LOOK / 2]) {
    const el = scroller.ownerDocument.elementFromPoint(mid, at)?.closest<HTMLElement>('.md-code, .md-table');
    if (!el || !scroller.contains(el)) continue;
    const r = el.getBoundingClientRect();
    card = { top: r.top + pos, bottom: r.bottom + pos, x: r.left, w: r.width, table: el.classList.contains('md-table') };
    break;
  }
  return { edge, lines: lines.map((l) => ({ top: l.top + pos, bottom: l.bottom + pos })), reachTo: reach + pos, card };
}
