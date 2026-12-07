/**
 * Cook r17 on the phone (critic r35): a table in the conversation has its final layout from its first row. A cell
 * never wraps (a figure, a short word and a code name stand whole), a table wider than its card scrolls sideways in
 * its well under a soft edge where more is, and only a prose cell wraps, at its spaces, in a box of a fixed width,
 * so no row that arrives later changes an earlier one. (Its layout in a real page: tests/mobile-edges-r10.test.ts.)
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
// (md.ts reaches the icons through the app's alias and is read as tests/phone-markdown.test.ts reads it: the root
// type-check does not resolve the app's own aliases)
vi.mock('@m/ui/icon-data', async () => await import('../mobile/src/ui/icon-data'));
const MD = '../mobile/src/lib/md';
const { tablePlan, renderMarkdown, PROSE_CHARS, PROSE_BOX } = (await import(/* @vite-ignore */ MD)) as {
  tablePlan: (html: string) => string;
  renderMarkdown: (t: string, streaming?: boolean) => string;
  PROSE_CHARS: number;
  PROSE_BOX: number;
};

const src = (rel: string) => readFileSync(new URL(`../mobile/src/${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const rule = (css: string, sel: string) => {
  const i = css.indexOf(`${sel} {`);
  expect(i, sel).toBeGreaterThanOrEqual(0);
  return css.slice(i, css.indexOf('}', i));
};

const HEAD = '| Code | Status | Meaning | Client should |\n|---|:-:|---|---|\n';
const ROWS = [
  '| `missing_token` | 401 | No cookie or bearer header | Redirect to login |',
  '| `invalid_session` | 401 | Unknown token | Redirect to login |',
  '| `session_expired` | 401 | TTL elapsed with no activity | Re-authenticate, keep the draft |',
  '| `session_revoked` | 401 | Logged out elsewhere | Redirect to login |',
  '| `too_many_attempts` | 429 | Login rate limit hit | Wait for `Retry-After` |',
];
/** Each body row's cells: whether they are prose. */
const plan = (html: string) =>
  [...html.matchAll(/<tr>\s*((?:<td[\s\S]*?<\/td>\s*)+)<\/tr>/g)].map((r) => [...r[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((c) => c[1].startsWith('<span class="md-prose">')));

describe('a table has its final layout from its first row (critic r35 M06-sheet, m120__M06-end)', () => {
  it('a cell never wraps: no break is put into a code name, and a figure stands whole', () => {
    const css = src('styles/chat.css');
    expect(rule(css, '.md-table th,\n.md-table td')).toContain('white-space: nowrap;');
    expect(rule(css, '.md-table code')).toContain('white-space: nowrap;');
    const html = renderMarkdown(HEAD + ROWS.join('\n'));
    expect(html).not.toContain('<wbr');
    expect(html).toContain('<code>too_many_attempts</code>');
    expect(html).toMatch(/<td[^>]*>401<\/td>/);
  });

  it('only a prose cell wraps: longer than PROSE_CHARS with a space, in a box of one fixed width, at its spaces', () => {
    const long = 'a'.repeat(PROSE_CHARS - 5) + ' word';
    expect(long.length).toBe(PROSE_CHARS);
    const cell = (c: string) => `<table><tbody><tr><td>${c}</td></tr></tbody></table>`;
    expect(tablePlan(cell(long))).toBe(cell(long));
    expect(tablePlan(cell(long + 's'))).toBe(cell(`<span class="md-prose">${long}s</span>`));
    // one long word has no space to wrap at: it stays on its line
    expect(tablePlan(cell('x'.repeat(60)))).toBe(cell('x'.repeat(60)));
    // marks and entities do not count as words
    expect(tablePlan(cell('<code>a &amp; b</code> <strong>and more</strong>'))).toBe(cell('<code>a &amp; b</code> <strong>and more</strong>'));
    // a head's cell is never prose, and nothing outside a table is touched
    const th = `<table><thead><tr><th>${long} and more words</th></tr></thead></table>`;
    expect(tablePlan(th)).toBe(th);
    expect(tablePlan(`<p>${long} and more</p>`)).toBe(`<p>${long} and more</p>`);
    const box = rule(src('styles/chat.css'), '.md-prose');
    expect(box).toContain(`width: ${PROSE_BOX}ch;`);
    expect(box).toContain('white-space: normal;');
    expect(box).toContain('overflow-wrap: normal;');
  });

  it('the plan after the last row is the plan after the first: a row that arrives changes no earlier row', () => {
    const whole = plan(renderMarkdown(HEAD + ROWS.join('\n')));
    expect(whole).toHaveLength(5);
    expect(whole.flat().filter(Boolean)).toHaveLength(1);
    expect(whole[2][3]).toBe(true);
    for (let n = 1; n <= ROWS.length; n++) {
      // as it streams (the newest block, not cached) and settled
      expect(plan(renderMarkdown(HEAD + ROWS.slice(0, n).join('\n'), true))).toEqual(whole.slice(0, n));
      expect(plan(renderMarkdown(HEAD + ROWS.slice(0, n).join('\n')))).toEqual(whole.slice(0, n));
    }
  });

  it('a wide table scrolls in its well with a soft edge where more is, at either end', () => {
    const css = src('styles/chat.css');
    expect(css).toMatch(/\.md-table-in \{[^}]*overflow-x: auto;/);
    expect(rule(css, '.md-table::before')).toContain('opacity: 0;');
    expect(rule(css, '.md-table::before')).toContain('pointer-events: none;');
    expect(css).toMatch(/\.md-table::before \{\s*animation: md-edge-start linear both;\s*animation-timeline: --md-x;/);
    expect(css).toMatch(/@keyframes md-edge-start \{\s*0% \{\s*opacity: 0;/);
  });
});
