/**
 * The side panel belongs to the chat: each chat remembers whether its panel is open and which tab it
 * shows, home its own. `ui.railOpen` and `ui.railTab` stay the values of what the stage is asked to
 * show (every reader keeps reading them); this memory is where they come from when the chat changes
 * and where they go when they change. Bounded: the newest `RAIL_KEEP` chats, least recently used out.
 * A chat that never opened its panel starts closed. Pure, so the store and the shell read one rule.
 */

export type RailTab = 'changes' | 'files' | 'browser' | 'device' | 'terminal' | 'tasks' | 'context' | 'agents';

export interface RailState {
  open: boolean;
  tab: RailTab;
}

/** One entry per chat, oldest first. A list, never an object keyed by ids from elsewhere. */
export type RailMemory = readonly (readonly [string, RailState])[];

export const RAIL_KEEP = 200;
/** Home's own place in the memory (no session id begins with a colon). */
export const HOME_RAIL = ':home';
export const CLOSED: RailState = { open: false, tab: 'changes' };

const TABS: readonly RailTab[] = ['changes', 'files', 'browser', 'device', 'terminal', 'tasks', 'context', 'agents'];

export const railKey = (sessionId: string | null | undefined): string => sessionId ?? HOME_RAIL;

/** What the panel is for this chat (or home): its own, else closed. */
export function railRecall(mem: RailMemory | undefined, key: string): RailState {
  if (mem) for (let i = mem.length - 1; i >= 0; i--) if (mem[i][0] === key) return mem[i][1];
  return CLOSED;
}

/** The memory with this chat's panel as given, as the most recently used; the oldest go past the bound. */
export function railRemember(mem: RailMemory | undefined, key: string, st: RailState): RailMemory {
  const rest = (mem ?? []).filter(([k]) => k !== key);
  const next = [...rest, [key, { open: st.open, tab: st.tab }] as const];
  return next.length > RAIL_KEEP ? next.slice(next.length - RAIL_KEEP) : next;
}

/** A remembered memory as stored (localStorage), cleaned: anything malformed is left out, never trusted. */
export function railRestore(raw: unknown): RailMemory {
  if (!Array.isArray(raw)) return [];
  const out: (readonly [string, RailState])[] = [];
  for (const e of raw) {
    if (!Array.isArray(e) || typeof e[0] !== 'string' || !e[0] || typeof e[1] !== 'object' || !e[1]) continue;
    const { open, tab } = e[1] as { open?: unknown; tab?: unknown };
    out.push([e[0], { open: open === true, tab: TABS.includes(tab as RailTab) ? (tab as RailTab) : 'changes' }]);
  }
  return out.length > RAIL_KEEP ? out.slice(out.length - RAIL_KEEP) : out;
}

/**
 * The panel's values after a change of the UI state: on a change of chat (or to home), the new
 * chat's own, unless the same change names them (open a chat on its Changes tab); otherwise the
 * values as changed. Returns the memory with the current chat's panel recorded (its use made it the
 * most recent), or the same memory when nothing about it changed.
 */
export function railNext(
  prev: { key: string; open: boolean; tab: RailTab; mem: RailMemory },
  next: { key: string; open?: boolean; tab?: RailTab },
): { open: boolean; tab: RailTab; mem: RailMemory } {
  const moved = prev.key !== next.key;
  const own = moved ? railRecall(prev.mem, next.key) : { open: prev.open, tab: prev.tab };
  const open = next.open ?? own.open;
  const tab = next.tab ?? own.tab;
  if (!moved && open === prev.open && tab === prev.tab) return { open, tab, mem: prev.mem };
  return { open, tab, mem: railRemember(prev.mem, next.key, { open, tab }) };
}

/**
 * The panel of one chat as it stands now: the live values for the chat the stage is asked to show,
 * else that chat's memory. The shell reads it for the chat it SHOWS, which in a change of view is a
 * frame behind the one asked for, so the panel changes with the view and not a frame before it.
 */
export function railOf(ui: { activeSessionId: string | null; railOpen: boolean; railTab: RailTab; railMemory: RailMemory }, sessionId: string | null): RailState {
  const key = railKey(sessionId);
  return key === railKey(ui.activeSessionId) ? { open: ui.railOpen, tab: ui.railTab } : railRecall(ui.railMemory, key);
}
