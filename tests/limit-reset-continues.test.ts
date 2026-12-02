/**
 * "Use a reset" on a limit card carries the refused turn on (N7, 2 Dec): the reset was spent and the
 * card said "Limit reset", but the refused message stood as "Queued" with nothing to send it and the
 * chat stayed in its error state. The card now continues the refused turn on the same account once
 * the reset went through, by the path the other ways on use (`session.switchAccount` with `retry`).
 * Demo agent only, temporary folders.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import type { NoticeItem } from '@shared/protocol';
import { App } from '../server/app';
import { DemoProvider } from '../server/providers/demo';

const temps: string[] = [];
const apps: App[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.dispose();
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const temp = (name: string) => {
  const dir = mkdtempSync(path.join(tmpdir(), name));
  temps.push(dir);
  return dir;
};
async function until(pred: () => boolean, what: string, ms = 6000) {
  const t0 = Date.now();
  while (!pred()) {
    if (Date.now() - t0 > ms) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 5));
  }
}

it('a reset spent from the card lets the refused turn carry on, on the same account, once', async () => {
  const home = temp('sable-home-');
  const app = new App({ home, providers: [(ctx) => new DemoProvider(ctx, { speed: 0 })], quiet: true, userHome: temp('sable-user-') });
  apps.push(app);
  const { account } = await app.call('account.add', { provider: 'demo', label: 'Night' });
  writeFileSync(path.join(account.dir!, 'demo-auth.json'), JSON.stringify({ email: 'night@example.dev', plan: 'Pro', limits: 'cap' }));
  await app.call('auth.refresh', { provider: 'demo', accountId: account.id });
  await app.call('provider.limits', { provider: 'demo', accountId: account.id });

  const snap = await app.call('session.create', { provider: 'demo', cwd: path.join(home, 'p'), accountId: account.id });
  const rt = app.runtime(snap.session.id);
  await app.call('session.send', { sessionId: rt.id, text: 'hi' });
  await until(() => rt.items.some((i) => i.type === 'notice' && !!(i as NoticeItem).limit?.provider), 'limit card');
  const card = rt.items.find((i): i is NoticeItem => i.type === 'notice' && !!i.limit)!;
  const users = rt.items.filter((i) => i.type === 'user').length;
  expect(rt.items.some((i) => i.type === 'text')).toBe(false);

  // The card's two steps: the reset, then the continuation on the account that reset.
  expect(await app.call('provider.useReset', { provider: 'demo', accountId: account.id, key: 'k1' })).toEqual({ outcome: 'reset' });
  const res = await app.call('session.switchAccount', { sessionId: rt.id, accountId: account.id, retry: true, refusalId: card.id });
  expect(res).toMatchObject({ ok: true });
  await until(() => rt.items.some((i) => i.type === 'text') && rt.meta.status === 'idle', 'the answer');
  expect(rt.meta.accountId).toBe(account.id);
  expect(rt.get<NoticeItem>(card.id)!.limit!.continuedWith).toBe(account.id);
  // The refused message itself went out: no second copy, no new refusal.
  expect(rt.items.filter((i) => i.type === 'user')).toHaveLength(users);
  expect(rt.items.filter((i) => i.type === 'notice' && (i as NoticeItem).limit)).toHaveLength(1);
});

it('the card continues after a reset only for the chat still on the card account', () => {
  const src = readFileSync(path.join(__dirname, '../src/features/accounts/LimitNotice.tsx'), 'utf8');
  const spend = src.slice(src.indexOf('const spend = async'), src.indexOf('// A reset in the agent'));
  expect(spend).toMatch(/outcome === 'reset' && sid && \(useStore\.getState\(\)\.sessions\[sid\]\?\.accountId \?\? DEFAULT_ACCOUNT\) === cardAccount\) void continueRefused\(sid, cardAccount, item\.id, \{\}\)/);
});
