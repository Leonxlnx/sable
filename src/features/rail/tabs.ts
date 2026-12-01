import type { IconName } from '@/icons';
import type { RailTab } from '@/state/store';
import { onRemote, remote } from '@/lib/remote';

/**
 * The side panel's tabs, in the order of the row. The panel's header shows as many as fit, from the
 * first; the rest are in its More menu (`tab-row.ts` decides). Agents stands fifth: a chat that runs
 * helpers is watched there, so it has a seat in a panel of the default width. `key` is the tab's
 * shortcut (Alt+1 to Alt+8), which no tab ever changed: Agents kept Alt+7 when it moved up the row.
 * Kept free of the panel's own code, so the app shell and the palette can list them without loading it.
 */
const ALL: readonly { id: RailTab; label: string; icon: IconName; key: number }[] = [
  { id: 'changes', label: 'Changes', icon: 'diff', key: 1 },
  { id: 'files', label: 'Files', icon: 'folder', key: 2 },
  { id: 'browser', label: 'Browser', icon: 'globe', key: 3 },
  { id: 'terminal', label: 'Terminal', icon: 'terminal', key: 4 },
  { id: 'agents', label: 'Agents', icon: 'robot', key: 7 },
  { id: 'tasks', label: 'Tasks', icon: 'tasks', key: 5 },
  { id: 'context', label: 'Context', icon: 'context', key: 6 },
  { id: 'device', label: 'Device', icon: 'device', key: 8 },
];

/**
 * Whether a tab is offered here: every tab in the desktop window; in a paired browser (src/lib/remote.ts)
 * only what it may read: Changes, Agents, Tasks and Context as its capabilities say, Files as the chat's
 * shared files only (`files: 'shared'`), never the machine's own (Browser, Terminal, Device).
 */
export function tabOffered(id: RailTab): boolean {
  const r = remote();
  if (!r) return true;
  if (id === 'changes') return r.changes;
  if (id === 'agents') return r.agents;
  if (id === 'context') return r.context;
  if (id === 'files') return r.files !== false;
  return id === 'tasks';
}

/** The side panel's tabs offered here, in the order of the row (the same array, refilled when the capabilities change). */
export const RAIL_TABS: { id: RailTab; label: string; icon: IconName; key: number }[] = ALL.filter((t) => tabOffered(t.id));
onRemote(() => RAIL_TABS.splice(0, RAIL_TABS.length, ...ALL.filter((t) => tabOffered(t.id))));

/** A tab asked for that is not offered here shows the first one that is. */
export const shownTab = (id: RailTab): RailTab => (tabOffered(id) ? id : (RAIL_TABS[0]?.id ?? id));

/** The tab's shortcut, `alt+N`. */
export const railTabKeys = (id: RailTab): string => `alt+${RAIL_TABS.find((t) => t.id === id)?.key ?? 0}`;

/** The tab for Alt+`n` (1-based), if there is one. */
export const railTabAt = (n: number): RailTab | undefined => RAIL_TABS.find((t) => t.key === n)?.id;
