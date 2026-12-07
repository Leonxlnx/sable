/**
 * The limits pane beside the account menu is on the menu's grid (0.3.7): every line of it is a row of
 * the menu's 28px, nothing between them, its hairline the menu's own, so with the bottoms on one line
 * each of its rows stands on a row of the menu (the head on the menu's head when the two have as many
 * rows). A window is one row: its name, meter, figure and reset. Measured in a real layout by the
 * stills' harness (cook/harness/accounts.mjs writes <shot>-grid.json); these are the rules that make
 * it so, and the sweep of native `title` tooltips out of the account and usage views.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

/** The declarations of the rule whose selector list starts with `sel` at the start of a line. */
const rule = (css: string, sel: string) => {
  const at = css.indexOf(`\n${sel}`);
  expect(at, sel).toBeGreaterThanOrEqual(0);
  return css.slice(css.indexOf('{', at), css.indexOf('}', at));
};

const accounts = read('../src/features/accounts/accounts.css');
const ui = read('../src/styles/ui.css');

describe('the limits pane on the menu’s 28px grid', () => {
  it('has rows of the menu’s height and nothing between them', () => {
    expect(rule(accounts, '.acs-row,')).toContain('min-height: 28px;');
    // The menu's head row is a row too, so the pane's head can stand on it.
    expect(rule(accounts, '.acs-head {')).toContain('height: 28px;');
    expect(rule(accounts, '.acs-peek .ul-glance-head {')).toContain('height: 28px;');
    expect(rule(accounts, '.acs-peek .ul-glance {')).toContain('gap: 0;');
    expect(rule(accounts, '.acs-peek .ulw-list[data-compact] {')).toContain('gap: 0;');
    // A window is one row; its one line is the next row.
    const win = rule(accounts, '.acs-peek .ulw-list[data-compact] .ulw {');
    expect(win).toContain('grid-auto-rows: 28px;');
    expect(win).toMatch(/grid-template-columns: minmax\(0, 1fr\) 40px 32px 50px;/);
    for (const part of ['.ulw-label', '.ulw-meter', '.ulw-pct', '.ulw-reset']) expect(rule(accounts, `.acs-peek .ulw-list[data-compact] ${part} {`), part).toContain('grid-row: 1;');
    expect(rule(accounts, '.acs-peek .ulw-list[data-compact] .ulw-note {')).toContain('grid-row: 2;');
    // No margin pulls a line off the grid.
    for (const sel of ['.acs-peek .ulw-list[data-compact] .ulw-label {', '.acs-peek .ulw-list[data-compact] .ulw-note {', '.acs-peek .ulw-list[data-compact] > .ulw-sub {', '.acs-peek .ul-resets[data-compact] {', '.acs-peek .ul-glance-asof {'])
      expect(rule(accounts, sel), sel).toContain('margin: 0;');
    expect(rule(accounts, '.acs-peek .ul-resets[data-compact] {')).toContain('min-height: 28px;');
    expect(rule(accounts, '.acs-peek .ul-glance-asof {')).toContain('height: 28px;');
    expect(rule(accounts, '.acs-peek .ul-glance .ulw-msg {')).toContain('min-height: 28px;');
    // Its meters are as short as the menu's cells beside them, and as plain.
    expect(rule(accounts, '.acs-meter .meter-fill::after {')).toContain('display: none;');
    expect(rule(accounts, '.acs-peek .ulw-meter .meter-fill::after {')).toContain('display: none;');
  });

  it('stands on its foot with every row counted up from there on the menu’s rows (round 14)', () => {
    // The menu has two rows under its hairline (Add account, Manage accounts), the pane one (Usage): the pane's
    // hairline lies on its foot row's top edge and the menu's separator air (4 + 1 + 4) stands above the pane's
    // last row instead, so that row is on "Add account" (it stood 9px off) and every row above on an account's row.
    expect(rule(ui, '.menu-sep {')).toContain('margin: 4px 2px;');
    expect(rule(accounts, '.acs-peek .ul-glance-foot::before {')).toContain('margin: 8px 2px 0;');
    // The row above the foot by its place: the foot is the holder's last child where it says data-foot (never a
    // :has() before a combinator, tests/has-subject.test.ts).
    const last = rule(accounts, '.acs-peek .ul-glance[data-foot] > :nth-last-child(2):not(.ulw-list),');
    expect(last).toContain('top: 9px;');
    expect(last).toContain('position: relative;');
    expect(accounts).toContain('.acs-peek .ul-glance[data-foot] > .ulw-list:nth-last-child(2) > :last-child:not(:has(.ulw-note)),');
    expect(accounts).toContain('.acs-peek .ul-glance[data-foot] > .ulw-list:nth-last-child(2) > :last-child .ulw-note {');
    const glance = read('../src/features/usage/Glance.tsx');
    expect(glance).toContain("data-foot={onOpenUsage ? '' : undefined}");
    expect(glance.indexOf('ul-glance-foot')).toBeGreaterThan(glance.indexOf('ul-glance-asof'));
    // One rule beside the short list and the long one: bottoms on one line, no height of the menu's.
    const peek = rule(accounts, '.acs-peek {');
    expect(peek).toContain('bottom: 0;');
    expect(peek).not.toContain('min-height');
    expect(accounts).not.toContain('.acs-peek[data-many] {');
    // The foot row's fill stops short of the hairline it touches, its words where they were.
    const open = rule(accounts, '.acs-peek .ul-glance-open {');
    expect(open).toContain('border-top: 1px solid transparent;');
    expect(open).toContain('background-clip: padding-box;');
  });
});

describe('no native tooltips in the account and usage views', () => {
  it('carries information in the app’s Tip, never in a title attribute on an element', () => {
    for (const dir of ['accounts', 'usage']) {
      for (const f of readdirSync(new URL(`../src/features/${dir}/`, import.meta.url)).filter((n) => n.endsWith('.tsx'))) {
        const src = read(`../src/features/${dir}/${f}`);
        // A lower-case tag is a DOM element: its title is the OS's own box.
        expect(src, `${dir}/${f}`).not.toMatch(/<[a-z][a-z0-9]*\b[^<>]*\stitle=/);
      }
    }
  });

  it('keeps the meaning of the quiet dot and the group total in the app’s Tip', () => {
    const many = read('../src/features/accounts/ManyAccounts.tsx');
    expect(many).toMatch(/<Tip label="New chats start here"[^>]*>\s*<span className="acs-next" \/>/);
    expect(many).toMatch(/<Tip label=\{poolWeeksText\(total\)\}/);
  });
});
