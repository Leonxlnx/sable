import type { DiskCategoryId, DiskEntry, DiskMoved, DiskReport, DiskState } from '@shared/protocol';

/**
 * The Disk card's pure model (N3): what a proposal shows, what a selection frees, and the words for
 * sizes and ages. The card (`DiskCard.tsx`) only draws what this says.
 */

/** "12.4 GB", "830 MB", "4.1 KB": three figures at most, one decimal below 100. */
export function bytesWords(n: number): string {
  if (!Number.isFinite(n) || n < 1024) return `${Math.max(0, Math.round(n || 0))} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024;
  let u = 0;
  while (v >= 1000 && u < units.length - 1) {
    v /= 1024;
    u++;
  }
  return `${v >= 100 ? Math.round(v) : v.toFixed(1)} ${units[u]}`;
}

/** The figure and its unit apart, for the card's large figure ("12.4", "GB"). */
export function bytesParts(n: number): { value: string; unit: string } {
  const w = bytesWords(n);
  const i = w.lastIndexOf(' ');
  return { value: w.slice(0, i), unit: w.slice(i + 1) };
}

/** When an item last changed, in a few words: "today", "3 days ago", "5 weeks ago", "8 months ago". */
export function ageWords(newest: number | undefined, now: number): string {
  if (!newest) return '';
  const days = Math.floor((now - newest) / 86_400_000);
  if (days < 1) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 14) return `${days} days ago`;
  if (days < 61) return `${Math.round(days / 7)} weeks ago`;
  if (days < 730) return `${Math.round(days / 30)} months ago`;
  return `${Math.round(days / 365)} years ago`;
}

export const countWords = (n: number) => `${n.toLocaleString('en-US')} ${n === 1 ? 'file' : 'files'}`;
export const itemWords = (n: number) => `${n.toLocaleString('en-US')} ${n === 1 ? 'item' : 'items'}`;

export interface CardGroup {
  id: DiskCategoryId;
  label: string;
  why: string;
  entries: DiskEntry[];
  bytes: number;
}

const ORDER: DiskCategoryId[] = ['caches', 'builds', 'temp', 'sable'];

/** The proposal's entries from the report, by kind in the report's order, biggest first within a kind. */
export function proposalGroups(report: DiskReport | undefined, ids: readonly string[]): CardGroup[] {
  if (!report) return [];
  const want = new Set(ids);
  const out: CardGroup[] = [];
  for (const id of ORDER) {
    const cat = report.categories.find((c) => c.id === id);
    const entries = report.entries.filter((e) => e.category === id && want.has(e.id)).sort((a, b) => b.bytes - a.bytes);
    if (!cat || !entries.length) continue;
    out.push({ id, label: cat.label, why: cat.why, entries, bytes: entries.reduce((n, e) => n + e.bytes, 0) });
  }
  return out;
}

/**
 * What is ticked: the person's own picks, else everything proposed but an `optIn` entry (a node_modules:
 * a reinstall costs time), which starts unticked.
 */
export function chosen(groups: CardGroup[], picks: ReadonlyMap<string, boolean>): Set<string> {
  const out = new Set<string>();
  for (const g of groups) for (const e of g.entries) if (picks.get(e.id) ?? !e.optIn) out.add(e.id);
  return out;
}

/** The entries of this report that were moved by the person (a move after the report was made). */
export function movedIds(state: Pick<DiskState, 'moved' | 'report'>): Set<string> {
  const at = state.report?.at ?? 0;
  return new Set(state.moved.filter((m: DiskMoved) => m.at >= at).map((m) => m.id));
}

/** What a selection frees: the chosen entries not moved yet. */
export function selectionBytes(groups: CardGroup[], selected: ReadonlySet<string>, moved: ReadonlySet<string>): { bytes: number; items: number } {
  let bytes = 0;
  let items = 0;
  for (const g of groups)
    for (const e of g.entries)
      if (selected.has(e.id) && !moved.has(e.id)) {
        bytes += e.bytes;
        items++;
      }
  return { bytes, items };
}

/** A group's check: all, some or none of its entries still here chosen. */
export function groupCheck(g: CardGroup, selected: ReadonlySet<string>, moved: ReadonlySet<string>): 'all' | 'some' | 'none' {
  const live = g.entries.filter((e) => !moved.has(e.id));
  const on = live.filter((e) => selected.has(e.id)).length;
  return !live.length || on === 0 ? 'none' : on === live.length ? 'all' : 'some';
}

/** The key's words. */
export function moveLabel(bytes: number): string {
  return `Move ${bytesWords(bytes)} to the Recycle Bin`;
}

/** What this card has freed so far: the proposal's entries that were moved. */
export function freedBytes(groups: CardGroup[], moved: ReadonlySet<string>): number {
  let n = 0;
  for (const g of groups) for (const e of g.entries) if (moved.has(e.id)) n += e.bytes;
  return n;
}

/** The ids a `disk_propose` call names (its input), bounded. */
export function proposedIds(input: unknown): string[] {
  const ids = (input as { ids?: unknown } | undefined)?.ids;
  return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string').slice(0, 300) : [];
}

/** The note the agent gave the card, one short line. */
export function proposedNote(input: unknown): string {
  const note = (input as { note?: unknown } | undefined)?.note;
  if (typeof note !== 'string') return '';
  const one = note.replace(/\s+/g, ' ').trim();
  return one.length > 160 ? `${one.slice(0, 159).trimEnd()}…` : one;
}

/** A drive's used share (a meter fills as it is used) and whether it is nearly full. */
export function driveFill(d: { free: number; total: number }): { p: number; low: boolean } {
  const p = d.total > 0 ? Math.min(1, Math.max(0, 1 - d.free / d.total)) : 0;
  return { p, low: d.total > 0 && d.free / d.total < 0.1 };
}

/** A drive's name as it reads: "C:" or "/". */
export const driveName = (root: string) => root.replace(/[\\/]+$/, '') || root;
