/**
 * One account, one figure (the owner's screenshots of 6 Dec, seven Claude Code accounts): the footer's row of
 * the account in use showed 40% (its Fable week) and the same account's row in the switcher 35% (its week of
 * all models). Two functions decided the figure: the footer's (`usedForModel` over `windowsForModel`) counted
 * EVERY window when the model in use was not known, the rows' (`accountColumns` over `windowForModel`) only
 * the windows of every model. Now one function decides (`accountColumns` / `accountFigure` in
 * usage/columns.ts) and the footer's meter, its tooltip's lead and the menu row read it, on home and in a
 * chat; the third column always means one thing (the week's end, what use first orders by); the tooltip
 * says one account only.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import type { ModelInfo, RateLimit } from '@shared/protocol';
import { windowForModel, windowsForModel } from '@shared/limit-windows';
import { useFirst } from '@shared/use-first';
import { accountColumns, accountFigure, tipRows } from '../src/features/usage/columns';
import { orderWindows } from '../src/features/usage/format';
import { modelInUse } from '../src/features/accounts/model';
import { figuresWords } from '../src/features/accounts/Figures';

const NOW = new Date(2026, 11, 6, 14, 0).getTime();
const H = 3_600_000;
const D = 24 * H;
const win = (id: string, label: string, percent: number, resetsAt: number, windowMins: number): RateLimit => ({ id, label, percent, resetsAt, windowMins });

/** Ultra4 as Claude Code's usage answer gives it (server/providers/claude.ts `usageWindows`). */
const ULTRA4: RateLimit[] = [
  win('five_hour', '5-hour limit', 22, NOW + 3 * H, 300),
  win('seven_day', 'Weekly · all models', 35, NOW + 6 * D, 10_080),
  win('seven_day_opus', 'Weekly · Opus', 18, NOW + 6 * D, 10_080),
  win('model_Fable', 'Weekly · Fable', 40, NOW + 6 * D, 10_080),
];

/** Claude Code's model list as the SDK reports it (`buildCaps`: value, displayName, description). */
const MODELS: ModelInfo[] = [
  { id: 'default', name: 'Default (recommended)', description: 'Fable 5.2 · Most capable for complex work', isDefault: true },
  { id: 'opus', name: 'Opus', description: 'Opus 5.5 · For long agentic work' },
  { id: 'claude-fable-5-2', name: 'Fable 5.2', description: 'Fable 5.2 · Most capable for complex work' },
] as ModelInfo[];

/** What each place shows for one account in one context. */
function shown(limits: RateLimit[], model: { id?: string; name?: string } | undefined) {
  const footer = accountFigure(limits, model, NOW);
  const row = accountColumns(limits, model, NOW);
  const tip = tipRows(orderWindows(limits), model, NOW);
  return { footer: footer?.pct, rowLead: row.lead?.pct, rowCells: [row.five?.pct, row.week?.pct], tipLead: tip.filter((r) => r.lead).map((r) => r.pct) };
}

describe('one account, one figure', () => {
  it('reproduces the 40/35 split: with no model known the footer counted the Fable week, the row did not', () => {
    // The old footer rule, as it stood: every window when the model was unknown.
    const oldFooter = Math.max(...ULTRA4.map((l) => l.percent));
    const oldRowWeek = Math.max(...ULTRA4.filter((l) => (l.windowMins ?? 0) >= 1440 && windowForModel(l, undefined)).map((l) => l.percent));
    expect([oldFooter, oldRowWeek]).toEqual([40, 35]);
    // Now both read one rule: with no model known only the windows of every model count, as in use first.
    expect(windowsForModel(ULTRA4, undefined).map((l) => l.id)).toEqual(['five_hour', 'seven_day']);
    expect(shown(ULTRA4, undefined)).toEqual({ footer: 35, rowLead: 35, rowCells: [22, 35], tipLead: [35] });
  });

  it('is the same figure in the footer, the tooltip and the row, on home and in a chat', () => {
    // Home: no chat, no default chosen; the agent's own default ('default', described as Fable 5.2).
    const home = modelInUse(undefined, undefined, MODELS);
    expect(home).toEqual({ id: 'default', name: 'Fable 5.2' });
    expect(shown(ULTRA4, home)).toEqual({ footer: 40, rowLead: 40, rowCells: [22, 40], tipLead: [40] });
    // A chat on Opus: the Fable week holds back nothing there, Opus's own week is under the week of all models.
    const opus = modelInUse('claude-opus-5-5', undefined, MODELS);
    expect(shown(ULTRA4, opus)).toEqual({ footer: 35, rowLead: 35, rowCells: [22, 35], tipLead: [35] });
    // A chat on Fable by its full id.
    const fable = modelInUse('claude-fable-5-2', undefined, MODELS);
    expect(shown(ULTRA4, fable)).toEqual({ footer: 40, rowLead: 40, rowCells: [22, 40], tipLead: [40] });
    // The 5-hour window leads when it is used more: still one figure.
    const busy = ULTRA4.map((l) => (l.id === 'five_hour' ? { ...l, percent: 93 } : l));
    for (const m of [undefined, home, opus, fable]) {
      const s = shown(busy, m);
      expect([s.footer, s.rowLead, s.tipLead[0]]).toEqual([93, 93, 93]);
    }
  });

  it('counts a model’s own short limit that holds back the model in use in the 5-hour column, as the footer does', () => {
    const codex: RateLimit[] = [
      win('codex:primary', '5-hour limit', 30, NOW + 2 * H, 300),
      win('codex:secondary', 'Weekly limit', 20, NOW + 5 * D, 10_080),
      win('spark:primary', 'GPT-5.3-Codex-Spark · 5-hour limit', 70, NOW + 1 * H, 300),
    ];
    expect(shown(codex, { id: 'gpt-5.3-codex-spark' })).toEqual({ footer: 70, rowLead: 70, rowCells: [70, 20], tipLead: [70] });
    expect(shown(codex, { id: 'gpt-6.1' })).toEqual({ footer: 30, rowLead: 30, rowCells: [30, 20], tipLead: [30] });
  });

  it('lists another model’s week in the tooltip as not counting, never as the lead', () => {
    const rows = tipRows(orderWindows(ULTRA4), { id: 'opus', name: 'Opus 5.5' }, NOW);
    expect(rows.map((r) => [r.limit.id, r.lead, r.counts])).toEqual([
      ['five_hour', false, true],
      ['seven_day', true, true],
      ['seven_day_opus', false, true],
      ['model_Fable', false, false],
    ]);
  });
});

describe('the third column: when the week ends', () => {
  it('is the week of all models’ end even when the 5-hour window is nearly full (never "2h 57m" beside "6d")', () => {
    const max1 = [win('five_hour', '5-hour limit', 93, NOW + 2 * H + 57 * 60_000, 300), win('seven_day', 'Weekly · all models', 41, NOW + 6 * D, 10_080)];
    expect(accountColumns(max1, undefined, NOW).ends).toBe(NOW + 6 * D);
    expect(figuresWords(max1, undefined, NOW)).toBe('5-hour 93% used, week 41% used, week ends in 6d');
    // A model's own week ending sooner does not change it: the week of all models is what use first ranks by.
    const fableSooner = [...max1, win('model_Fable', 'Weekly · Fable', 60, NOW + 2 * D, 10_080)];
    expect(accountColumns(fableSooner, { id: 'claude-fable-5-2' }, NOW).ends).toBe(NOW + 6 * D);
    // Not known, or its reset passed: nothing.
    expect(accountColumns([max1[0]], undefined, NOW).ends).toBeUndefined();
    expect(accountColumns([{ ...max1[1], resetsAt: NOW - 1 }], undefined, NOW).ends).toBeUndefined();
  });

  it('is what use first ranks the accounts that take work now by: down the list it never goes back', () => {
    const acct = (id: string, five: number, week: number, endsIn: number) => ({ id, signedIn: true, limits: [win('five_hour', '5-hour limit', five, NOW + 2 * H, 300), win('seven_day', 'Weekly · all models', week, NOW + endsIn, 10_080)] });
    const accounts = [acct('a', 10, 30, 5 * D), acct('b', 93, 41, 6 * D), acct('c', 5, 20, 2 * D), acct('d', 50, 60, 27 * H)];
    const ranks = useFirst(accounts, NOW);
    expect(ranks.every((r) => r.state === 'now')).toBe(true);
    const ends = ranks.map((r) => accountColumns(accounts.find((a) => a.id === r.id)!.limits, undefined, NOW).ends!);
    expect(ends).toEqual([...ends].sort((x, y) => x - y));
    expect(ranks.map((r) => r.expiresAt)).toEqual(ends);
  });
});

describe('the switcher’s source', () => {
  const src = (p: string) => readFileSync(new URL(`../src/features/accounts/${p}`, import.meta.url), 'utf8');

  it('draws the footer, its name and the session menu’s figure from the one function', () => {
    const switcher = src('Switcher.tsx');
    expect(switcher).toContain('const used = on ? accountFigure(windows, model, now) : undefined;');
    expect(switcher).toContain('const figure = accountFigure(limits, model, now);');
    expect(switcher).toContain('tipRows(orderWindows(limits), model, now)');
    expect(src('ManyAccounts.tsx')).toContain('accountFigure(limits, model, now)?.limit');
    expect(src('Figures.tsx')).toContain('accountColumns(limits, model, now)');
  });

  it('gives one account’s tooltip no agent total', () => {
    const switcher = src('Switcher.tsx');
    expect(switcher).not.toMatch(/across its accounts/);
    expect(switcher).not.toMatch(/poolUsedPercent|usePool/);
  });

  it('puts the column heads directly over the rows, in the short list and the long list alike', () => {
    expect(src('Switcher.tsx')).toContain('{!many && <FiguresHead />}');
    const many = src('ManyAccounts.tsx');
    const list = many.indexOf('<div className="acs-list scroll"');
    const head = many.indexOf('<FiguresHead />');
    expect(list).toBeGreaterThan(many.indexOf('className="acs-filter"'));
    expect(head).toBeGreaterThan(list);
    expect(head).toBeLessThan(many.indexOf('{shown.map((g) =>'));
    expect(src('Figures.tsx')).toMatch(/acs-used acs-col">5-hour[\s\S]*acs-used acs-col">Week[\s\S]*acs-reset acs-col">Week ends/);
  });
});
