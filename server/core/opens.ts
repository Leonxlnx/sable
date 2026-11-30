/**
 * How the first open of each chat went since the bridge started (`diag.opens`): whether its first answer was
 * the provisional end read from the chat's files, else why not (one short word per refusal of
 * `SessionFiles.readEnd` and of the snapshot handler's own gate), the sizes of its two files, the footer's
 * item count, and how long the first answer and the authoritative read took. Codes, sizes, counts and times
 * only: never an id, a title, a path or content. In memory, the last `KEEP`; nothing is written anywhere.
 */

export const KEEP = 200;

export interface OpenRecord {
  /** How long ago it began (ms). */
  agoMs: number;
  /** `provisional`, or the reason the first answer waited for the authoritative read. */
  why: string;
  /** Asked ahead of an open (the pointer resting on its row, the warm-up), not by a click. */
  peek: boolean;
  /** Bytes of the base and of the tail (-1: none or unknown). */
  base: number;
  tail: number;
  /** The base footer's item count, -1 without one. */
  count: number;
  /** Until the first answer, and until the authoritative read ended (-1: not yet, or it failed). */
  firstMs: number;
  readMs: number;
}

type Live = Omit<OpenRecord, 'agoMs'> & { at: number };

export class Opens {
  private list: Live[] = [];
  private seen = new Set<string>();

  /** The first open of `key` since start, or undefined when it was opened before. */
  begin(key: string, peek: boolean): Live | undefined {
    if (this.seen.has(key)) return;
    this.seen.add(key);
    const rec: Live = { at: performance.now(), why: 'unknown', peek, base: -1, tail: -1, count: -1, firstMs: -1, readMs: -1 };
    this.list.push(rec);
    if (this.list.length > KEEP) this.list.shift();
    return rec;
  }

  static since(rec: Live) { return Math.round(performance.now() - rec.at); }

  read(): { opens: OpenRecord[]; reasons: Record<string, number> } {
    const now = performance.now();
    const reasons: Record<string, number> = {};
    for (const r of this.list) reasons[r.why] = (reasons[r.why] ?? 0) + 1;
    return { reasons, opens: this.list.slice().reverse().map(({ at, ...r }) => ({ agoMs: Math.round(now - at), ...r })) };
  }
}
