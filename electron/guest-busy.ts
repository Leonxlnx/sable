/**
 * Which hidden Browser tab pages to slow down (electron/main.ts `lookForBusy`), pure: a hidden page
 * is slowed only when its process kept a core busy since the last look and no page in that process
 * shows. An idle hidden page is left alone: slowing it would cost more than it saves.
 */
export interface GuestLook {
  id: number;
  pid: number;
  hidden: boolean;
}

export function toSlow(guests: readonly GuestLook[], busyPids: ReadonlySet<number>): number[] {
  const out: number[] = [];
  for (const g of guests) {
    if (!g.hidden || g.pid < 0 || !busyPids.has(g.pid)) continue;
    if (guests.some((o) => o.pid === g.pid && !o.hidden)) continue;
    out.push(g.id);
  }
  return out;
}

/**
 * Request floods (electron/main.ts `countRequest`), pure: finished or failed requests counted per page
 * and per second; a page above `limit` a second for two seconds in a row is to be stopped (`count`
 * answers true once, and forgets it). A page that is gone is forgotten (`forget`, on its destruction),
 * and a request that ends after its page went never counts it again (`alive` is asked only then).
 */
export class RequestFlood {
  private counts = new Map<number, { since: number; n: number; over: number }>();
  constructor(private limit: number) {}

  count(id: number, now: number, alive: () => boolean): boolean {
    let c = this.counts.get(id);
    if (!c) {
      if (!alive()) return false;
      this.counts.set(id, (c = { since: now, n: 0, over: 0 }));
    }
    if (now - c.since >= 1000) {
      c.over = c.n > this.limit ? c.over + 1 : 0;
      c.since = now;
      c.n = 0;
      if (c.over >= 2) {
        this.counts.delete(id);
        return true;
      }
    }
    c.n++;
    return false;
  }

  forget(id: number) {
    this.counts.delete(id);
  }

  get size() {
    return this.counts.size;
  }
}
