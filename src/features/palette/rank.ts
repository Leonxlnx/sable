import { fuzzy, wordPrefix } from '@/lib/fuzzy';
import { quietMarks } from './Highlight';
import type { PaletteGroup, PaletteItem } from './items';

export interface RankedRow {
  item: PaletteItem;
  group: PaletteGroup;
  indices?: number[];
  score: number;
  /** Matched only on words the row does not show (its `keywords`). */
  hidden: boolean;
}

/**
 * When this many rows match on what they show, a row matched only on its hidden words is left out:
 * the list is full of rows whose reason can be read, and a row with no visible reason reads as noise.
 */
export const HIDDEN_DROP_AT = 8;

/** Below every row that matched on its visible text, whatever its score. */
const HIDDEN_TIER = -10_000;

/**
 * The palette's ranking for a typed query: what a row shows (its title, then its dim second word)
 * outranks what it hides. A row matched only on its hidden keywords ranks below every row matched on
 * visible text (so a group of such rows comes last), and such rows are dropped altogether once
 * `HIDDEN_DROP_AT` rows match visibly. Each group keeps at most `limits[group]` rows; groups are ordered
 * by their best row, so Enter always takes the strongest result.
 */
export function rankRows(
  pool: PaletteItem[],
  q: string,
  recent: string[],
  limits: Record<PaletteGroup, number>,
): RankedRow[] {
  const words = q.trim().split(/\s+/).filter(Boolean).length;
  const scored: RankedRow[] = [];
  for (const it of pool) {
    const onTitle = fuzzy(q, it.title);
    let score: number;
    let indices: number[] | undefined;
    let hidden = false;
    if (onTitle) {
      score = onTitle.score;
      indices = quietMarks(onTitle.indices, words);
    } else {
      const shown = wordPrefix(q, [it.title, it.sub].filter(Boolean).join(' '));
      if (shown !== null) score = shown * 0.6;
      else {
        const wide = it.keywords ? wordPrefix(q, [it.title, it.sub, it.keywords].filter(Boolean).join(' ')) : null;
        if (wide === null) continue;
        score = wide * 0.6 + HIDDEN_TIER;
        hidden = true;
      }
    }
    if (recent.includes(it.id)) score += 6 - recent.indexOf(it.id) * 0.4;
    if (it.session?.archived) score -= 8;
    scored.push({ item: it, group: it.group, indices, score, hidden });
  }
  scored.sort((a, b) => b.score - a.score);
  const counts: Partial<Record<PaletteGroup, number>> = {};
  const best: Partial<Record<PaletteGroup, number>> = {};
  let visible = 0;
  const kept: RankedRow[] = [];
  // Sorted, so every visible row is counted before the first hidden one is looked at.
  for (const r of scored) {
    if (r.hidden && visible >= HIDDEN_DROP_AT) break;
    const n = counts[r.group] ?? 0;
    if (n >= limits[r.group]) continue;
    counts[r.group] = n + 1;
    best[r.group] ??= r.score;
    if (!r.hidden) visible++;
    kept.push(r);
  }
  const groupOrder = (Object.keys(best) as PaletteGroup[]).sort((a, b) => best[b]! - best[a]!);
  const out: RankedRow[] = [];
  for (const g of groupOrder) for (const r of kept) if (r.group === g) out.push(r);
  return out;
}
