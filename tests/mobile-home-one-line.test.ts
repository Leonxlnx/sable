/**
 * Phone 2.24: a chat row with nothing under its title (a browser at phone width is not told a chat's
 * folder) is one line: no empty second line, its mark and time on the title's centre line. Before, the
 * title sat 9 px under its mark and its time, which kept their places for a second line that never came.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const home = readFileSync('mobile/src/screens/Home.tsx', 'utf8');
const css = readFileSync('mobile/src/styles/home.css', 'utf8');
const rule = (sel: string) => {
  const at = css.indexOf(`\n${sel} {`);
  expect(at, sel).toBeGreaterThan(-1);
  return css.slice(at, css.indexOf('}', at));
};

describe('a chat row with one line', () => {
  it('is marked when nothing would stand under its title, and draws no second line', () => {
    expect(home).toContain("const one = tone !== 'awaiting' && !(hasWork(s) && tone === 'working') && !folder;");
    expect(home).toContain('data-one={one || undefined}');
    expect(home).toMatch(/\{!one && \(\s*<span className="row-sub">/);
  });

  it('centres its mark and puts the time on the same line', () => {
    expect(rule(".row[data-one] .row-mark")).toContain('align-self: center');
    expect(rule(".row[data-one] .row-mark")).toContain('margin-top: 0');
    expect(rule(".row[data-one] .row-end")).toContain('flex-direction: row-reverse');
  });
});
