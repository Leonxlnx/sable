/**
 * The side panel's tab row measures its type once, not in every change of chat (N23: the panel is made
 * again for every chat, and each new row measured in its commit and again on `fonts.ready`: two forced
 * style and layout passes of the whole window, about 200 ms of a switch with the panel open).
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { forgetRowType, rowType } from '../src/features/rail/row-type';

const type = { longest: 60, count: 9, digit: 7 };

describe('the tab row type', () => {
  beforeEach(() => forgetRowType());

  it('is measured once per zoom', () => {
    let n = 0;
    const measure = () => (n++, { ...type });
    const a = rowType(1, true, measure);
    expect(rowType(1, true, measure)).toBe(a);
    expect(rowType(1, true, measure)).toBe(a);
    expect(n).toBe(1);
    rowType(1.25, true, measure);
    expect(n).toBe(2);
  });

  it('is measured again once the interface font has loaded, and only then', () => {
    let n = 0;
    const measure = () => (n++, { ...type });
    const early = rowType(1, false, measure);
    expect(rowType(1, false, measure)).toBe(early);
    expect(n).toBe(1);
    const late = rowType(1, true, measure);
    expect(late).not.toBe(early);
    expect(n).toBe(2);
    expect(rowType(1, true, measure)).toBe(late);
    expect(n).toBe(2);
  });

  it('is read through the cache in the row, at mount and on fonts.ready', () => {
    const src = readFileSync(path.join(__dirname, '../src/features/rail/Rail.tsx'), 'utf8');
    const fit = src.slice(src.indexOf('function useRowFit'), src.indexOf('/** A change of selection travels'));
    expect(fit).not.toMatch(/measureType\(/);
    expect(fit.match(/typeOf\(el\)/g)?.length).toBe(2);
    // An unchanged type on fonts.ready decides nothing again.
    expect(fit).toMatch(/if \(type === seen\.current\.type\) return;/);
  });
});
