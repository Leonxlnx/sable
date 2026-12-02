import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { heldOrder } from '../src/features/accounts/order';

const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const row = (id: string) => ({ id });
const ids = (rows: { id: string }[]) => rows.map((r) => r.id);
const id = (r: { id: string }) => r.id;

/**
 * 2 Dec, the packaged 0.2.58 with five accounts: the switcher was open and the pointer rested on
 * "Work", the second row, whose limits had never been read. Pointing read them, use first put Work
 * on top, and the row under the pointer was "Main": the click moved the chat to the wrong account.
 */
describe('a list of accounts keeps the order it opened with', () => {
  it('a reading that changes the ranking moves no row that is already shown', () => {
    const opened = heldOrder(undefined, [row('main'), row('work'), row('lab')], id);
    expect(ids(opened)).toEqual(['main', 'work', 'lab']);
    // Work's reading arrived: by use first it now leads.
    const after = heldOrder(ids(opened), [row('work'), row('main'), row('lab')], id);
    expect(ids(after)).toEqual(['main', 'work', 'lab']);
  });

  it('the rows are the current ones (figures follow every reading), only their places are held', () => {
    const fresh = { id: 'work', used: 9 };
    const after = heldOrder(['main', 'work'], [fresh, { id: 'main', used: 34 }], id);
    expect(after[1]).toBe(fresh);
  });

  it('an account added meanwhile comes after the rows that stood, a removed one leaves no gap', () => {
    expect(ids(heldOrder(['main', 'work', 'lab'], [row('new'), row('lab'), row('main')], id))).toEqual(['main', 'lab', 'new']);
    expect(ids(heldOrder(['main'], [row('b'), row('a'), row('main')], id))).toEqual(['main', 'b', 'a']);
  });

  it('nothing held: the order of the day', () => {
    expect(ids(heldOrder(undefined, [row('b'), row('a')], id))).toEqual(['b', 'a']);
    expect(ids(heldOrder([], [row('b'), row('a')], id))).toEqual(['b', 'a']);
  });

  it('the short list, the long list and Settings > Usage all hold it; the person’s own order is never held', () => {
    const order = read('../src/features/accounts/order.ts');
    expect(order).toMatch(/useHeldOrder\(ordered\.list, idOfAccount, byUseFirst\)/);
    expect(read('../src/features/accounts/Switcher.tsx')).toMatch(/useAccountOrder\(provider, accounts\)/);
    expect(read('../src/features/usage/LimitsTable.tsx')).toMatch(/useAccountOrder\(provider, accounts\)/);
    const many = read('../src/features/accounts/ManyAccounts.tsx');
    expect(many).toMatch(/heldOrder\(heldIds\.current\.get\(g\.id\), g\.rows/);
    expect(many).toMatch(/if \(!byUseFirst\) \{\s+heldIds\.current\.delete\(g\.id\)/);
  });
});
