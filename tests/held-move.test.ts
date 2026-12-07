/**
 * Moving a chat between accounts already signed in, from a paired browser, and a move held for an
 * account's room (`SwitchDue.held`): the web desk allows the plain move and refuses a limit card's
 * forms; the agent's `sable_accounts` move works in a turn asked from the browser (or the phone) and
 * never in a wake-up; a move to an account whose window is full waits for its reset and is made by
 * Sable itself, with no further turn; cancel and the person's own move replace it; it survives a
 * restart; it never goes to an account that is gone or signed out. Against the real App with the Demo
 * agent and Demo accounts (made-up people, made-up limits; `demo.limitResetIn` sets when a window resets).
 */
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WEB_METHODS, type PermissionRequest, type ToolItem, type UserItem } from '@shared/protocol';
import { App } from '../server/app';
import type { SessionRuntime } from '../server/core/runtime';
import { heldMove } from '../server/core/limit-policy';
import { DemoProvider } from '../server/providers/demo';
import { selfToolId, type SelfTool } from '../server/providers/self-tool';
import type { ProviderContext } from '../server/providers/types';
import { WEB_DESK, deskAccountId, deskCall, remoteCaps, webMove } from '../server/services/web-desk';

const ROOT = process.env.TEMP ?? process.env.TMP ?? '.';
const temps: string[] = [];
const apps: App[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.dispose().catch(() => {});
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
});
const temp = (name: string) => {
  const dir = mkdtempSync(path.join(ROOT, name));
  temps.push(dir);
  return dir;
};
async function until(pred: () => boolean, what: string, ms = 8000) {
  const t0 = Date.now();
  while (!pred()) {
    if (Date.now() - t0 > ms) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

let ctxOf: ProviderContext | undefined;
class Spy extends DemoProvider {
  constructor(ctx: ProviderContext) {
    super(ctx, { speed: 0 });
    if (!ctx.account) ctxOf = ctx;
  }
}

function open(home: string, userHome: string) {
  const app = new App({ home, providers: [(ctx) => new Spy(ctx)], quiet: true, userHome, returnAtStartMs: { first: 100, gap: 50 } });
  apps.push(app);
  return app;
}

async function start() {
  const home = temp('sable-held-');
  const userHome = temp('sable-held-user-');
  const app = open(home, userHome);
  const folder = path.join(temp('sable-held-work-'), 'proj');
  mkdirSync(folder, { recursive: true });
  await app.call('project.add', { path: folder });
  const chat = async (title: string) => app.runtime((await app.call('session.create', { provider: 'demo', cwd: folder, title, mode: 'default' })).session.id);
  const rt = await chat('This chat');
  const run = async (tool: SelfTool, args: Record<string, unknown>, on: SessionRuntime = rt) => {
    const step = on.add<ToolItem>({ type: 'tool', name: selfToolId(tool), kind: 'other', title: tool, status: 'running', detail: {}, input: args });
    return ctxOf!.selfControl!(on, tool, args, step.id);
  };
  /** Every card Sable asks while it is on, answered Allow. */
  const allow = () =>
    app.subscribe((e) => {
      if (e.type !== 'permission.added') return;
      const r = (e as { request: PermissionRequest }).request;
      setImmediate(() => void app.call('permission.respond', { sessionId: r.sessionId, requestId: r.id, optionId: 'allow' }).catch(() => {}));
    });
  return { app, home, userHome, folder, rt, chat, run, allow };
}

async function demoAccount(app: App, label: string, limits = 'calm') {
  const { account } = await app.call('account.add', { provider: 'demo', label });
  writeFileSync(path.join(account.dir!, 'demo-auth.json'), JSON.stringify({ email: 'someone@example.dev', plan: 'Max', limits }));
  await app.call('auth.refresh', { provider: 'demo', accountId: account.id });
  await app.call('provider.limits', { provider: 'demo', accountId: account.id });
  return account;
}

/** An account whose 5-hour window is used up and resets `ms` from now (made-up limits). */
async function fullAccount(app: App, label: string, ms: number) {
  const a = await demoAccount(app, label, 'cap');
  await app.call('demo.limitResetIn', { accountId: a.id, ms });
  await app.call('provider.limits', { provider: 'demo', accountId: a.id });
  return a;
}

const fromBrowser = (rt: SessionRuntime, text = 'move this chat to Ultra4 when it resets') =>
  rt.add<UserItem>({ type: 'user', text, state: 'sent', phoneSender: { kind: 'web', deviceId: 'ipad', generation: 0 } });

describe('the web allowlist', () => {
  it('allows a plain move between signed-in accounts and keeps sign-in, accounts, resets and credits on the desktop', () => {
    expect(WEB_DESK['session.switchAccount'].allow).toBe(true);
    expect(WEB_DESK['session.setSwitchDue'].allow).toBe(true);
    expect(WEB_METHODS).toContain('session.switchAccount');
    for (const m of ['auth.login', 'auth.logout', 'auth.refresh', 'account.add', 'account.remove', 'account.rename', 'account.reorder', 'account.addExisting',
      'provider.useReset', 'limit.resetInAgent', 'limit.resetCancel', 'spare.atReset', 'spare.send', 'session.switchAgent', 'app.setSettings'] as const)
      expect(WEB_DESK[m].allow, m).toBe(false);
    expect(remoteCaps().methods).toEqual(expect.arrayContaining(['session.switchAccount', 'session.setSwitchDue']));
  });

  it('takes an account by its opaque id and refuses a limit card’s forms and an agent switch', async () => {
    const { app, rt } = await start();
    const work = await demoAccount(app, 'Work');
    const opaque = deskAccountId(work.id);
    expect(webMove(app, rt.id, { accountId: opaque })).toEqual({ sessionId: rt.id, accountId: work.id });
    expect(webMove(app, rt.id, { accountId: 'default', retry: false })).toEqual({ sessionId: rt.id, accountId: 'default' });
    for (const extra of [{ retry: true }, { refusalId: 'n1' }, { adoptPhoneMessage: 'u1' }, { model: 'demo-large' }, { context: 'whole' }])
      expect(() => webMove(app, rt.id, { accountId: opaque, ...extra }), JSON.stringify(extra)).toThrow(/desktop/);
    // A real id never travels to a browser: it is not one the browser could name.
    expect(() => webMove(app, rt.id, { accountId: work.id })).toThrow(/accounts/);
    const ctx = { allowed: () => true, watching: [rt.id], watch: () => {} };
    await expect(deskCall(app, 'session.setSwitchDue', { sessionId: rt.id, due: { kind: 'agent', provider: 'demo' } }, ctx)).rejects.toThrow(/desktop/);
    // A chat this link did not open is not moved from it.
    await expect(deskCall(app, 'session.switchAccount', { sessionId: rt.id, accountId: opaque }, { ...ctx, watching: [] })).rejects.toThrow(/Open the chat/);
    await deskCall(app, 'session.switchAccount', { sessionId: rt.id, accountId: opaque }, ctx);
    await until(() => rt.meta.accountId === work.id, 'the move from the browser');
  });
});

describe('sable_accounts move, per device', () => {
  it('works in a turn asked from the browser or the phone, never in the agent’s own wake-up', async () => {
    const { app, rt, chat, run, allow } = await start();
    const work = await demoAccount(app, 'Work');
    const off = allow();
    const a = await chat('Resting A');
    fromBrowser(rt, 'move Resting A to Work');
    const web = await run('sable_accounts', { action: 'move', chat: a.id, account: 'Work' });
    expect(web.ok, web.text).toBe(true);
    await until(() => a.meta.accountId === work.id, 'the move asked from the browser');

    const b = await chat('Resting B');
    rt.add<UserItem>({ type: 'user', text: 'move Resting B to Work', state: 'sent', phoneSender: { deviceId: 'p1', generation: 0 } });
    const phone = await run('sable_accounts', { action: 'move', chat: b.id, account: 'Work' });
    expect(phone.ok, phone.text).toBe(true);
    await until(() => b.meta.accountId === work.id, 'the move asked from the phone');

    // The agent's own timer: a turn no person began changes nothing (the held move is what makes it unnecessary).
    const c = await chat('Resting C');
    rt.beginTurn('Waking', { agent: true });
    const woke = await run('sable_accounts', { action: 'move', chat: c.id, account: 'Work' });
    rt.endTurn();
    off();
    expect(woke.ok).toBe(false);
    expect(woke.text).toMatch(/not begun by a message sent in Sable/);
    expect(c.meta.accountId).toBeUndefined();
  });
});

describe('a move held until the account has room', () => {
  it('reads as held from the account’s windows: a full window or a cap, until the last of them resets', () => {
    const now = Date.now();
    const five = { id: 'five_hour', label: '5-hour limit', percent: 100, resetsAt: now + 3600_000, windowMins: 300 };
    const week = { id: 'seven_day', label: 'Weekly · all models', percent: 40, resetsAt: now + 5 * 86_400_000, windowMins: 10_080 };
    expect(heldMove({ limits: [five, week], now })).toEqual({ until: five.resetsAt, window: '5-hour window' });
    expect(heldMove({ limits: [{ ...five, percent: 60 }, week], now })).toBeUndefined();
    expect(heldMove({ limits: [{ ...five, percent: 100, resetsAt: now - 1 }, week], now })).toBeUndefined();
    expect(heldMove({ limits: [five, { ...week, percent: 100 }], now })).toEqual({ until: week.resetsAt, window: 'weekly window' });
    expect(heldMove({ limits: [{ ...five, percent: 85 }, week], cap: { session: 80 }, now })).toEqual({ until: five.resetsAt, window: '5-hour cap' });
    // Another model's own week does not hold this chat's model.
    const large = { id: 'seven_day_large', label: 'Weekly · Demo Large', percent: 100, resetsAt: now + 86_400_000, windowMins: 10_080 };
    expect(heldMove({ limits: [{ ...five, percent: 10 }, week, large], model: 'demo-fast', now })).toBeUndefined();
  });

  it('a move to a full account waits for its reset and is made by Sable, with no further turn', async () => {
    const { app, chat } = await start();
    const ultra = await fullAccount(app, 'Ultra4', 1500);
    const other = await chat('Resting');
    const r = await app.call('session.switchAccount', { sessionId: other.id, accountId: ultra.id });
    expect(r.ok).toBe(true);
    expect(r.held?.window).toBe('5-hour window');
    expect(r.held?.until).toBeGreaterThan(Date.now());
    expect(other.meta.accountId).toBeUndefined();
    expect(other.meta.switchDue).toMatchObject({ kind: 'account', accountId: ultra.id, held: { window: '5-hour window' } });
    const turns = other.items.filter((i) => i.type === 'user').length;
    await until(() => other.meta.accountId === ultra.id, 'the held move at the reset');
    expect(other.meta.switchDue).toBeUndefined();
    expect(other.items.filter((i) => i.type === 'user').length).toBe(turns);
  });

  it('asked from the browser through the agent: the tool says when, and the chat moves at the reset', async () => {
    const { app, rt, run, allow } = await start();
    const ultra = await fullAccount(app, 'Ultra4', 1500);
    const off = allow();
    fromBrowser(rt);
    const r = await run('sable_accounts', { action: 'move', account: 'Ultra4' });
    off();
    expect(r.ok, r.text).toBe(true);
    expect(r.text).toMatch(/^This chat moves to Ultra4 when its 5-hour window resets at \d\d:\d\d: Sable holds the move/);
    expect(r.text).toContain('No wake-up of yours is needed');
    expect(rt.meta.switchDue).toMatchObject({ kind: 'account', accountId: ultra.id, held: { window: '5-hour window' } });
    const read = await run('sable_read', {});
    expect(read.text).toMatch(/Moves to Ultra4 when its 5-hour window resets at \d\d:\d\d \(held by Sable/);
    await until(() => rt.meta.accountId === ultra.id, 'the held move of the agent’s own chat');
  });

  it('a cancel or the person’s own later move replaces it', async () => {
    const { app, chat } = await start();
    const ultra = await fullAccount(app, 'Ultra4', 1200);
    const work = await demoAccount(app, 'Work');
    const a = await chat('Cancelled');
    const b = await chat('Moved by hand');
    await app.call('session.switchAccount', { sessionId: a.id, accountId: ultra.id });
    await app.call('session.switchAccount', { sessionId: b.id, accountId: ultra.id });
    expect(a.meta.switchDue?.kind).toBe('account');
    await app.call('session.setSwitchDue', { sessionId: a.id, due: null });
    await app.call('session.switchAccount', { sessionId: b.id, accountId: work.id });
    await until(() => b.meta.accountId === work.id, 'the person’s own move');
    expect(b.meta.switchDue).toBeUndefined();
    await new Promise((r) => setTimeout(r, 2800));
    expect(a.meta.accountId).toBeUndefined();
    expect(a.meta.switchDue).toBeUndefined();
    expect(b.meta.accountId).toBe(work.id);
  });

  it('from a phone, whose list has no session.setSwitchDue: a move to the account the chat is on cancels it (cook r12)', async () => {
    const { app, chat } = await start();
    const ultra = await fullAccount(app, 'Ultra4', 1200);
    const c = await chat('Cancelled on the phone');
    await app.call('session.switchAccount', { sessionId: c.id, accountId: ultra.id });
    expect(c.meta.switchDue).toMatchObject({ kind: 'account', accountId: ultra.id, held: { window: '5-hour window' } });
    const r = await app.call('session.switchAccount', { sessionId: c.id, accountId: 'default' });
    expect(r).toMatchObject({ ok: true, carried: 'none' });
    expect(r.held).toBeUndefined();
    expect(c.meta.switchDue).toBeUndefined();
    await new Promise((r) => setTimeout(r, 2400));
    expect(c.meta.accountId).toBeUndefined();
  });

  it('is saved with the chat and made after a restart', async () => {
    const { app, home, userHome, chat } = await start();
    const ultra = await fullAccount(app, 'Ultra4', 2500);
    const other = await chat('Survives');
    await app.call('session.switchAccount', { sessionId: other.id, accountId: ultra.id });
    expect(other.meta.switchDue).toMatchObject({ held: { window: '5-hour window' } });
    await app.dispose();
    apps.splice(apps.indexOf(app), 1);
    const again = open(home, userHome);
    await again.call('app.hello', {});
    const rt = again.sessions.get(other.id)!;
    expect(rt.meta.switchDue).toMatchObject({ kind: 'account', accountId: ultra.id, held: { window: '5-hour window' } });
    await until(() => rt.meta.accountId === ultra.id, 'the held move after a restart', 10_000);
    expect(rt.meta.switchDue).toBeUndefined();
  });

  it('never goes to an account that was signed out or removed meanwhile, and says so', async () => {
    const { app, chat } = await start();
    const out = await fullAccount(app, 'Signs out', 1200);
    const gone = await fullAccount(app, 'Removed', 1200);
    const a = await chat('To a signed-out account');
    const b = await chat('To a removed account');
    await app.call('session.switchAccount', { sessionId: a.id, accountId: out.id });
    await app.call('session.switchAccount', { sessionId: b.id, accountId: gone.id });
    unlinkSync(path.join(out.dir!, 'demo-auth.json'));
    await app.call('auth.refresh', { provider: 'demo', accountId: out.id });
    await app.call('account.remove', { provider: 'demo', accountId: gone.id });
    await until(() => !a.meta.switchDue && !b.meta.switchDue, 'both held moves dropped', 6000);
    expect(a.meta.accountId).toBeUndefined();
    expect(b.meta.accountId).toBeUndefined();
    expect(a.items.some((i) => i.type === 'notice' && i.text === 'Did not move to Signs out')).toBe(true);
  });
});
