import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The design pass of 2 Dec (brief N4): details that read as cheap, held so they do not come back.
 */

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (p: string) => readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const rule = (css: string, sel: string) => {
  const at = css.indexOf(`\n${sel} {\n`);
  expect(at, sel).toBeGreaterThanOrEqual(0);
  return css.slice(css.indexOf('{', at), css.indexOf('}', at));
};

describe('the side panel keeps one row rhythm', () => {
  const rail = read('src/features/rail/rail.css');
  it('a Changes row with its item hairline is 28 px', () => {
    expect(rule(rail, '.ch-item')).toContain('border: 1px solid transparent;');
    expect(rule(rail, '.ch-row')).toContain('height: calc(var(--rail-row-h) - 2px);');
  });
  it('a task line is 20 px of text, 3 px above and below, and its hairline: 28 px', () => {
    const tk = rule(rail, '.tk-item');
    expect(tk).toContain('line-height: 20px;');
    expect(tk).toContain('padding: 3px 7px;');
    expect(tk).toContain('border: 1px solid transparent;');
  });
});

describe('the limit card holds its height', () => {
  it('the reset question (one line) stands as tall as the limit and its reset time (two)', () => {
    const css = read('src/features/accounts/accounts.css');
    expect(rule(css, '.lim:not([data-done]) .lim-body')).toContain('min-height: calc((var(--t-ui) + var(--t-small)) * 1.45 + 2px);');
    expect(rule(css, '.lim-body')).toContain('justify-content: center;');
  });
});
