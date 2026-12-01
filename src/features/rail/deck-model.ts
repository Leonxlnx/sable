/**
 * The pure rules of the chats' Browser tabs kept alive (browser-backstage.ts): which one is let go
 * when there are too many, and where the box over a pane stands.
 */

export interface DeckEntry {
  id: string;
  usedAt: number;
  /** Over its pane, on screen. */
  shown: boolean;
  /** Its chat's agent is at work: it may be using the page right now. */
  working: boolean;
}

/**
 * The chat whose pages go so that no more than `keep` stay, or none: never the one on screen, never
 * one whose agent works (the bound is then exceeded for as long as they work), else the one unused
 * longest.
 */
export function evictable(entries: readonly DeckEntry[], keep: number): string | undefined {
  if (entries.length <= keep) return undefined;
  let out: DeckEntry | undefined;
  for (const e of entries) if (!e.shown && !e.working && (!out || e.usedAt < out.usedAt)) out = e;
  return out?.id;
}

/**
 * A chat's place in the deck. `shown`: its tab lies over its pane, or the chat itself is on screen (its
 * pane closed or behind another tab: what the person left in the page is still theirs). `working`: its
 * turn runs, or its sub-agents and workflows still work after the turn (`SessionMeta.background`): one
 * of them may be using the page.
 */
export function deckEntry(id: string, usedAt: number, at: { overPane: boolean; onScreen: boolean; status?: string; background?: number }): DeckEntry {
  const turn = at.status === 'running' || at.status === 'awaiting' || at.status === 'starting';
  return { id, usedAt, shown: at.overPane || at.onScreen, working: turn || (at.background ?? 0) > 0 };
}

/** The pane's box as drawn (client pixels) in the layout pixels a fixed box is placed in under the interface's zoom. */
export function placedBox(r: { left: number; top: number; width: number; height: number }, zoom: number): { x: number; y: number; w: number; h: number } {
  const z = zoom > 0 ? zoom : 1;
  const k = (n: number) => Math.round((n / z) * 1000) / 1000;
  return { x: k(r.left), y: k(r.top), w: k(r.width), h: k(r.height) };
}
