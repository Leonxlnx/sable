import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { dueCrumb } from '../src/features/accounts/move-pick';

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
});
