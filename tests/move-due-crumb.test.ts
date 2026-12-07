import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { dueCrumb, rowAct } from '../src/features/accounts/move-pick';

const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const accounts = [{ id: 'default', label: 'Main' }, { id: 'w', label: 'Work' }];
const name = (a: { label: string }) => a.label;

/**
 * 2 Dec, the packaged 0.2.58: "After this turn" picked in the switcher while a turn ran. Once the
 * menu had closed nothing said so: the header named the old account alone until the move was made
 * (a minute later, or after a restart). The header's account says where the chat goes next.
 */
describe('a move that waits for the turn’s end shows in the session header', () => {
  it('"then Work" beside the account in use, and the sentence for the tooltip', () => {
    expect(dueCrumb({ switchDue: { kind: 'account', accountId: 'w' } }, accounts, 'default', name)).toEqual({ word: 'then Work', says: 'Moves to Work after this turn' });
  });

  it('nothing for no wait, the chat’s own account, an account that is gone, or a switch of agent', () => {
    expect(dueCrumb(undefined, accounts, 'default', name)).toBeUndefined();
    expect(dueCrumb({}, accounts, 'default', name)).toBeUndefined();
    expect(dueCrumb({ switchDue: { kind: 'account', accountId: 'w' } }, accounts, 'w', name)).toBeUndefined();
    expect(dueCrumb({ switchDue: { kind: 'account', accountId: 'gone' } }, accounts, 'default', name)).toBeUndefined();
    expect(dueCrumb({ switchDue: { kind: 'agent', provider: 'codex' } }, accounts, 'default', name)).toBeUndefined();
    expect(dueCrumb<(typeof accounts)[number]>({ switchDue: { kind: 'account', accountId: 'w' } }, undefined, 'default', name)).toBeUndefined();
  });

  it('the header draws it from the bridge’s own field and names it in the tooltip', () => {
    const src = read('../src/features/accounts/SessionAccount.tsx');
    expect(src).toMatch(/s\.sessions\[sessionId\]\?\.switchDue\?\.kind === 'account'/);
    expect(src).toMatch(/\{due && <span className="sa-due truncate">\{due\.word\}<\/span>\}/);
    expect(src).toMatch(/\$\{due \? `\. \$\{due\.says\}` : ''\}/);
  });

  it('a move held for the account’s room says when it goes, in the header and on the switcher’s row (7 Dec)', () => {
    const at = new Date();
    at.setHours(23, 30, 0, 0);
    const until = Math.max(at.getTime(), Date.now() + 60_000);
    const crumb = dueCrumb({ switchDue: { kind: 'account', accountId: 'w', held: { until, window: '5-hour window' } } }, accounts, 'default', name)!;
    expect(crumb.word).toMatch(/^then Work at (\w{3} )?\d{1,2}:\d\d( [AP]M)?$/);
    expect(crumb.says).toMatch(/^Moves to Work at (\w{3} )?\d{1,2}:\d\d( [AP]M)?, when its 5-hour window resets$/);
    expect(dueCrumb({ switchDue: { kind: 'account', accountId: 'w', held: {} } }, accounts, 'default', name)).toEqual({ word: 'then Work when it has room', says: 'Moves to Work when it has room' });
    const chat = { id: 'c', provider: 'claude' as const, accountId: 'default', busy: false, pending: 'w', held: { until, window: '5-hour window' } };
    expect(rowAct(chat, 'claude', 'w')).toEqual({ words: expect.stringMatching(/^At (\w{3} )?\d{1,2}:\d\d( [AP]M)?$/), pending: true });
    // A browser the desktop lets move a chat offers the move; the header's menu has Cancel and no Manage accounts there.
    const src = read('../src/features/accounts/SessionAccount.tsx');
    expect(src).toMatch(/mayCall\('session\.setSwitchDue'\)/);
    expect(src).toMatch(/\{mayCall\('account\.add'\) && \(/);
    expect(src).toContain('Cancel the move');
  });
});
