import type { TimelineItem } from '@shared/protocol';
import { changedSince, type ItemsRevision } from '@/state/revision';

/**
 * The Files tab in a paired browser (`RemoteCaps.files === 'shared'`): the files a chat's agent handed
 * over, read from the chat's own share steps. Pure (no store, no bridge), so it can be tested.
 */

/** One file of a finished share step: what its row shows and what `phone.fileStart` names. */
export interface SharedRow {
  /** `itemId:index`: the download's key too. */
  key: string;
  itemId: string;
  index: number;
  name: string;
  size?: number;
  ts: number;
}

/** A share step's files, only once it went through (never one waiting, denied, stopped or failed). */
export function sharesOf(item: TimelineItem | undefined): SharedRow[] {
  if (item?.type !== 'tool' || item.kind !== 'share' || item.status !== 'done') return [];
  const files = item.detail?.files ?? [];
  return files.flatMap((f, index) => {
    if (!f || typeof f.name !== 'string' || !f.name) return [];
    return [{ key: `${item.id}:${index}`, itemId: item.id, index, name: f.name, ...(typeof f.size === 'number' ? { size: f.size } : {}), ts: item.endedAt ?? item.ts }];
  });
}

const EMPTY: readonly SharedRow[] = Object.freeze([]);

/**
 * A chat's shared files, newest first, followed write by write (`changedSince`): a streamed word reads
 * one item, never the whole chat, and the list keeps its identity while no share changed.
 */
export class ShareIndex {
  private rev = -1;
  private byItem = new Map<string, SharedRow[]>();
  private list: readonly SharedRow[] = EMPTY;

  read(d: ItemsRevision & { items: Record<string, TimelineItem> }): readonly SharedRow[] {
    const ids = changedSince(d, this.rev);
    this.rev = d.rev;
    let changed = false;
    if (ids === null) {
      const next = new Map<string, SharedRow[]>();
      for (const id in d.items) {
        const rows = sharesOf(d.items[id]);
        if (rows.length) next.set(id, rows);
      }
      changed = next.size !== this.byItem.size || [...next].some(([id, rows]) => !same(this.byItem.get(id), rows));
      this.byItem = next;
    } else {
      for (const id of ids) {
        const rows = sharesOf(d.items[id]);
        if (same(this.byItem.get(id), rows)) continue;
        changed = true;
        if (rows.length) this.byItem.set(id, rows);
        else this.byItem.delete(id);
      }
    }
    if (changed) this.list = this.byItem.size ? [...this.byItem.values()].flat().sort((a, b) => b.ts - a.ts || a.index - b.index) : EMPTY;
    return this.list;
  }
}

function same(a: readonly SharedRow[] | undefined, b: readonly SharedRow[]): boolean {
  if (!a) return b.length === 0;
  return a.length === b.length && a.every((r, i) => r.key === b[i].key && r.name === b[i].name && r.size === b[i].size && r.ts === b[i].ts);
}
