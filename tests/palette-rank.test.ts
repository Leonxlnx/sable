import { describe, expect, it } from 'vitest';
import { HIDDEN_DROP_AT, rankRows } from '@/features/palette/rank';
import type { PaletteGroup, PaletteItem } from '@/features/palette/items';

const LIMITS: Record<PaletteGroup, number> = { Recent: 5, Sessions: 8, Projects: 5, Prompts: 6, Actions: 14, Panel: 8, Settings: 8, Commands: 10, Skills: 10, Messages: 20 };
const run = () => {};
const item = (id: string, group: PaletteItem['group'], title: string, keywords?: string, sub?: string): PaletteItem => ({ id, group, title, keywords, sub, run });

// The owner's case: "sess" listed "/security-audit", "Models", "Usage" and "/cost", matched on words they do not show.
const hiddenOnes = [
  item('cmd:/security-audit', 'Commands', '/security-audit', 'security-audit Review the session for risks'),
  item('settings:models', 'Settings', 'Models', 'settings preferences model default session'),
  item('settings:usage', 'Settings', 'Usage', 'settings preferences tokens session cost'),
  item('cmd:/cost', 'Commands', '/cost', 'cost Show the session cost'),
];

describe('palette ranking: what a row shows outranks what it hides', () => {
  it('ranks a hidden-keyword match below every visible match, groups included', () => {
    const pool = [...hiddenOnes, item('new', 'Actions', 'New session', 'start create chat'), item('s1', 'Sessions', 'Fix the session store')];
    const rows = rankRows(pool, 'sess', [], LIMITS);
    const firstHidden = rows.findIndex((r) => r.hidden);
    expect(firstHidden).toBe(2);
    expect(rows.slice(0, 2).map((r) => r.item.id).sort()).toEqual(['new', 's1']);
    expect(rows.slice(2).every((r) => r.hidden)).toBe(true);
  });

  it('drops hidden-keyword matches once visible matches fill the list', () => {
    const sessions = Array.from({ length: HIDDEN_DROP_AT }, (_, i) => item(`s${i}`, 'Sessions', `Session notes ${i}`));
    const rows = rankRows([...hiddenOnes, ...sessions], 'sess', [], LIMITS);
    expect(rows.some((r) => r.hidden)).toBe(false);
    expect(rows.map((r) => r.item.title)).not.toContain('/security-audit');
    expect(rows).toHaveLength(HIDDEN_DROP_AT);
  });

  it('keeps hidden matches when nothing visible matches (a synonym still finds its row)', () => {
    const rows = rankRows([item('settings', 'Actions', 'Settings', 'preferences'), item('new', 'Actions', 'New session')], 'prefer', [], LIMITS);
    expect(rows.map((r) => r.item.id)).toEqual(['settings']);
    expect(rows[0].hidden).toBe(true);
  });

  it('counts the visible second word as visible', () => {
    const rows = rankRows([item('race', 'Actions', 'Race', 'race two agents', 'sable-app'), item('x', 'Actions', 'Other', 'sable thing')], 'sable', [], LIMITS);
    expect(rows[0].item.id).toBe('race');
    expect(rows[0].hidden).toBe(false);
    expect(rows[1].hidden).toBe(true);
  });

  it('a recent hidden match never climbs over a visible one', () => {
    const rows = rankRows([...hiddenOnes, item('new', 'Actions', 'New session')], 'sess', ['cmd:/cost'], LIMITS);
    expect(rows[0].item.id).toBe('new');
  });
});
