/** What find-in-conversation looks through: your messages and the agent's text, in order. */
export interface FindSource {
  id: string;
  text: string;
}

export interface FindHit {
  itemId: string;
  /** How many times the query occurs in this item. */
  count: number;
}

/** Occurrences of `needle` in `hay`, case-insensitive, not overlapping. */
export function countIn(hay: string, needle: string): number {
  return spansIn(hay, needle).length;
}

/**
 * Where `needle` occurs in `text`, case-insensitive and not overlapping, as [start, end) offsets in
 * `text` itself. Lowercasing can change a text's length ("İ" becomes two code units): the match is
 * made on the folded text and mapped back character by character, so a range built from the offsets
 * never runs past its text node. A match that starts or ends inside a folded character takes all of it.
 */
export function spansIn(text: string, needle: string): [number, number][] {
  const n = needle.toLowerCase();
  if (!n) return [];
  const out: [number, number][] = [];
  const low = text.toLowerCase();
  // Nearly every text: lowercasing kept its length, so its offsets are the text's own.
  if (low.length === text.length) {
    for (let i = low.indexOf(n); i >= 0; i = low.indexOf(n, i + n.length)) out.push([i, i + n.length]);
    return out;
  }
  let folded = '';
  // For each code unit of the folded text: the offset in `text` of the character it came from.
  const from: number[] = [];
  for (let i = 0; i < text.length; ) {
    const cp = text.codePointAt(i)!;
    const len = cp > 0xffff ? 2 : 1;
    const low = String.fromCodePoint(cp).toLowerCase();
    folded += low;
    for (let k = 0; k < low.length; k++) from.push(i);
    i += len;
  }
  const end = (at: number) => {
    const start = from[at];
    const cp = text.codePointAt(start)!;
    return start + (cp > 0xffff ? 2 : 1);
  };
  for (let i = folded.indexOf(n); i >= 0; i = folded.indexOf(n, i + n.length)) out.push([from[i], end(i + n.length - 1)]);
  return out;
}

/** The items that contain the query, in conversation order, with their occurrence counts. */
export function findHits(sources: FindSource[], query: string): FindHit[] {
  const q = query.trim();
  if (!q) return [];
  const hits: FindHit[] = [];
  for (const s of sources) {
    const count = countIn(s.text, q);
    if (count) hits.push({ itemId: s.id, count });
  }
  return hits;
}

export interface Cursor {
  /** Index into the hits. */
  hit: number;
  /** Which occurrence within that item. */
  nth: number;
}

export const totalOf = (hits: FindHit[]) => hits.reduce((n, h) => n + h.count, 0);

/** The cursor's place among all occurrences, 1-based; 0 when there is none. */
export function ordinal(hits: FindHit[], c: Cursor | null): number {
  if (!c || !hits[c.hit]) return 0;
  let n = 0;
  for (let i = 0; i < c.hit; i++) n += hits[i].count;
  return n + Math.min(c.nth, hits[c.hit].count - 1) + 1;
}

/** One occurrence forward or back, wrapping at the ends. */
export function step(hits: FindHit[], c: Cursor | null, dir: 1 | -1): Cursor | null {
  if (!hits.length) return null;
  if (!c || !hits[c.hit]) return dir === 1 ? { hit: 0, nth: 0 } : { hit: hits.length - 1, nth: hits[hits.length - 1].count - 1 };
  const nth = c.nth + dir;
  if (nth >= 0 && nth < hits[c.hit].count) return { hit: c.hit, nth };
  const hit = (c.hit + dir + hits.length) % hits.length;
  return { hit, nth: dir === 1 ? 0 : hits[hit].count - 1 };
}

/**
 * Where to start: the last occurrence (the most recent part of the conversation is what people
 * look for first), or the cursor's item when it still matches.
 */
export function startAt(hits: FindHit[], prevItem?: string): Cursor | null {
  if (!hits.length) return null;
  const same = prevItem ? hits.findIndex((h) => h.itemId === prevItem) : -1;
  if (same >= 0) return { hit: same, nth: 0 };
  const last = hits.length - 1;
  return { hit: last, nth: hits[last].count - 1 };
}

/** The next message of yours to jump to from the one at `from` (-1: none above the view yet). */
export function jumpTarget(userIds: string[], from: number, dir: 1 | -1): string | undefined {
  if (!userIds.length) return undefined;
  const i = from + dir;
  if (i < 0) return userIds[0];
  if (i >= userIds.length) return undefined;
  return userIds[i];
}

/** Events Sable dispatches itself to move the view (the find bar's PageUp): never the reader's input. */
export const ownEvents = new WeakSet<Event>();
const READER_INPUT = ['wheel', 'pointerdown', 'touchstart', 'keydown'] as const;

/**
 * Calls `cancel` once, at the reader's first input on `target` (a wheel, a press on the conversation or
 * its scrollbar, a touch, a key); Sable's own events (`ownEvents`) do not count. Returns the way to stop
 * listening. The find bar's second look at a match (760 ms later, for a layout that moved it) is
 * called off by it: the reader who scrolled away is not pulled back.
 */
export function onReaderInput(target: EventTarget, cancel: () => void): () => void {
  const opts = { capture: true, passive: true } as const;
  const off = () => {
    for (const t of READER_INPUT) target.removeEventListener(t, on, opts);
  };
  const on = (e: Event) => {
    if (ownEvents.has(e)) return;
    off();
    cancel();
  };
  for (const t of READER_INPUT) target.addEventListener(t, on, opts);
  return off;
}

/** How long until a value changed at `now` may be passed on, when the last was passed on at `last`. */
export const nextIn = (last: number, now: number, every: number) => Math.max(0, last + every - now);

/** How often an open find bar searches again while the conversation changes (an answer streaming). */
export const FIND_REFRESH_MS = 300;

/**
 * The hits of one query over one conversation, kept as the conversation changes: only the items that
 * changed are counted again (an answer streaming is one item), and the list of hits keeps its identity
 * while nothing in it changed, so what reads it (the map's ticks) does not render again.
 */
export class FindTally {
  private counts = new Map<string, number>();
  hits: FindHit[] = [];

  constructor(
    private query: string,
    /** The searchable words of a root item (your message, the agent's text), or undefined. */
    private text: (id: string) => string | undefined,
  ) {}

  /** Counts every root again. True when the hits changed. */
  all(roots: readonly string[]): boolean {
    this.counts.clear();
    for (const id of roots) this.count(id);
    return this.rebuild(roots);
  }

  /** Counts `ids` again (changed, added or removed items). True when the hits changed. */
  some(ids: Iterable<string>, roots: readonly string[]): boolean {
    for (const id of ids) this.count(id);
    return this.rebuild(roots);
  }

  private count(id: string) {
    const t = this.text(id);
    const n = t ? countIn(t, this.query) : 0;
    if (n) this.counts.set(id, n);
    else this.counts.delete(id);
  }

  private rebuild(roots: readonly string[]): boolean {
    const next: FindHit[] = [];
    for (const id of roots) {
      const n = this.counts.get(id);
      if (n) next.push({ itemId: id, count: n });
    }
    const same = next.length === this.hits.length && next.every((h, i) => h.itemId === this.hits[i].itemId && h.count === this.hits[i].count);
    if (same) return false;
    this.hits = next;
    return true;
  }
}
