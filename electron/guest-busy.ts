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
