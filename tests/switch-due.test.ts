/**
 * "After this turn" lives in the bridge (`SessionMeta.switchDue`, `session.setSwitchDue`): a move to
 * another account or a switch to another agent picked while the chat works is kept with the chat, made
 * once the chat rests (once), dropped when the person picks again, and survives a restart. Demo agents
 * only (a second Demo stands in for Codex); temporary folders only.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { BridgeEvent, Capabilities, ModelInfo, ProviderId } from '../shared/protocol';
import { App } from '../server/app';
import { DemoProvider } from '../server/providers/demo';
import { capabilities } from '../server/providers/demo-catalog';
import { phoneEvent } from '../server/services/phone';
import type { Provider, ProviderContext } from '../server/providers/types';

const dirs: string[] = [];
const apps: App[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.dispose();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

async function until(pred: () => boolean, what: string, ms = 5000) {
  const t0 = Date.now();
  while (!pred()) {
    if (Date.now() - t0 > ms) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 5));
  }
}

const MODELS: ModelInfo[] = [
  { id: 'gpt-6', name: 'GPT-6', isDefault: true, efforts: ['low', 'medium', 'high'], defaultEffort: 'medium' },
  { id: 'gpt-6-mini', name: 'GPT-6 Mini', efforts: ['low', 'medium'], defaultEffort: 'low' },
];
const fakeCaps = (): Capabilities => ({ ...capabilities(), models: MODELS.map((m) => ({ ...m })) });

function fake(id: ProviderId, name: string) {
  return (ctx: ProviderContext): Provider => {
    const p = new DemoProvider(ctx, { speed: 0 });
    Object.assign(p, { id, name });
    if (id !== 'demo') {
      p.caps = async () => fakeCaps();
      const open = p.open.bind(p);
      p.open = async (rt, opts) => {
        if (!rt.meta.model) rt.update({ model: 'gpt-6' });
        const s = await open(rt, opts);
        rt.setCaps(fakeCaps());
        return s;
      };
    }
    return p as unknown as Provider;
  };
}

function setup(home = mkdtempSync(path.join(tmpdir(), 'sable-due-'))) {
  if (!dirs.includes(home)) dirs.push(home);
  const app = new App({ home, providers: [fake('demo', 'Demo'), fake('codex', 'Codex')], quiet: true, userHome: home });
  apps.push(app);
  const events: BridgeEvent[] = [];
  app.subscribe((e) => events.push(e));
  return { app, home, events };
}

function folder() {
  const cwd = mkdtempSync(path.join(tmpdir(), 'sable-due-cwd-'));
  dirs.push(cwd);
  return cwd;
}

async function demoAccount(app: App, label: string) {
  const { account } = await app.call('account.add', { provider: 'demo', label });
  writeFileSync(path.join(account.dir!, 'demo-auth.json'), JSON.stringify({ email: `${label.toLowerCase()}@example.dev`, plan: 'Max', limits: 'calm' }));
  await app.call('auth.refresh', { provider: 'demo', accountId: account.id });
  return account;
}

describe('after this turn, kept by the bridge', () => {
  it('moves the chat to the account picked while it worked, once the turn ends, once', async () => {
    const { app, events } = setup();
    const other = await demoAccount(app, 'Second');
    const { session } = await app.call('session.create', { provider: 'demo', cwd: folder() });
    const rt = app.sessions.get(session.id)!;
    rt.beginTurn('Working');
    const r = await app.call('session.setSwitchDue', { sessionId: session.id, due: { kind: 'account', accountId: other.id } });
    expect(r).toEqual({ ok: true });
    expect(rt.meta.switchDue).toEqual({ kind: 'account', accountId: other.id });
    // Every window hears it.
    expect(events.some((e) => e.type === 'session.updated' && e.id === session.id && (e.patch as { switchDue?: unknown }).switchDue)).toBe(true);
    await new Promise((r) => setTimeout(r, 50));
    expect(rt.meta.accountId ?? 'default').toBe('default');

    rt.endTurn();
    await until(() => rt.meta.accountId === other.id, 'the move after the turn');
    expect(rt.meta.switchDue).toBeUndefined();
    // The clear travels as null.
    const cleared = events.filter((e) => e.type === 'session.updated' && e.id === session.id && 'switchDue' in e.patch && e.patch.switchDue === undefined);
    expect(cleared.length).toBeGreaterThan(0);
    expect(JSON.parse(JSON.stringify(cleared.at(-1))).patch.switchDue).toBeNull();
  });

  it('drops the wait when the person picks again: the chat own account, or null', async () => {
    const { app } = setup();
    const other = await demoAccount(app, 'Second');
    const { session } = await app.call('session.create', { provider: 'demo', cwd: folder() });
    const rt = app.sessions.get(session.id)!;
    rt.beginTurn('Working');
    await app.call('session.setSwitchDue', { sessionId: session.id, due: { kind: 'account', accountId: other.id } });
    await app.call('session.setSwitchDue', { sessionId: session.id, due: { kind: 'account', accountId: 'default' } });
    expect(rt.meta.switchDue).toBeUndefined();
    await app.call('session.setSwitchDue', { sessionId: session.id, due: { kind: 'agent', provider: 'codex', model: 'gpt-6-mini' } });
    expect(rt.meta.switchDue).toMatchObject({ kind: 'agent', provider: 'codex', model: 'gpt-6-mini' });
    await app.call('session.setSwitchDue', { sessionId: session.id, due: null });
    expect(rt.meta.switchDue).toBeUndefined();
    rt.endTurn();
    await new Promise((r) => setTimeout(r, 100));
    expect(rt.meta.provider).toBe('demo');
    expect(rt.meta.accountId ?? 'default').toBe('default');
    // An account that is not there is refused.
    await expect(app.call('session.setSwitchDue', { sessionId: session.id, due: { kind: 'account', accountId: 'gone' } })).rejects.toThrow(/removed/);
  });

  it('switches to the other agent and its model and level after the turn, and at once at rest', async () => {
    const { app } = setup();
    const { session } = await app.call('session.create', { provider: 'demo', cwd: folder() });
    const rt = app.sessions.get(session.id)!;
    rt.beginTurn('Working');
    await app.call('session.setSwitchDue', { sessionId: session.id, due: { kind: 'agent', provider: 'codex', model: 'gpt-6-mini', effort: 'low' } });
    rt.endTurn();
    await until(() => rt.meta.provider === 'codex', 'the switch after the turn');
    expect(rt.meta.model).toBe('gpt-6-mini');
    await until(() => rt.meta.effort === 'low', 'the level');
    expect(rt.meta.switchDue).toBeUndefined();

    // At rest the same call switches at once.
    const r = await app.call('session.setSwitchDue', { sessionId: session.id, due: { kind: 'agent', provider: 'demo' } });
    expect(r.now).toBe(true);
    await until(() => rt.meta.provider === 'demo', 'the switch at rest');
  });

  it('survives a restart and is made a few seconds after start', async () => {
    const first = setup();
    const { session } = await first.app.call('session.create', { provider: 'demo', cwd: folder() });
    const rt = first.app.sessions.get(session.id)!;
    rt.beginTurn('Working');
    await first.app.call('session.setSwitchDue', { sessionId: session.id, due: { kind: 'agent', provider: 'codex' } });
    await first.app.dispose();
    apps.splice(apps.indexOf(first.app), 1);

    const { app } = setup(first.home);
    const again = app.sessions.get(session.id)!;
    expect(again.meta.switchDue).toEqual({ kind: 'agent', provider: 'codex' });
    await until(() => again.meta.provider === 'codex', 'the switch after the restart', 12_000);
    expect(again.meta.switchDue).toBeUndefined();
  }, 20_000);

  it('tells a phone when the wait is cleared (null over the wire), so it never shows "After this turn" for ever', () => {
    const e = phoneEvent({ type: 'session.updated', id: 'a', patch: { switchDue: undefined } });
    expect(JSON.parse(JSON.stringify(e)).patch).toEqual({ switchDue: null });
  });

  it('is not held by a queue entry that never goes by itself (Spare)', async () => {
    const { app } = setup();
    const { session } = await app.call('session.create', { provider: 'demo', cwd: folder() });
    const rt = app.sessions.get(session.id)!;
    rt.beginTurn('Working');
    const q = rt.enqueue('when there is spare quota');
    (app as unknown as { spare: { held: () => Set<string> } }).spare.held = () => new Set([q.id]);
    await app.call('session.setSwitchDue', { sessionId: session.id, due: { kind: 'agent', provider: 'codex' } });
    rt.endTurn();
    await until(() => rt.meta.provider === 'codex', 'the switch beside a Spare entry');
  });

  it('waits out an /until round and goes when the loop ends, without waiting for another turn', async () => {
    const { app } = setup();
    const { session } = await app.call('session.create', { provider: 'demo', cwd: folder() });
    const rt = app.sessions.get(session.id)!;
    rt.update({ until: { check: 'pnpm test', rounds: 3, round: 1, phase: 'checking', usage: 10, startedAt: 1 } });
    await app.call('session.setSwitchDue', { sessionId: session.id, due: { kind: 'agent', provider: 'codex' } });
    await new Promise((r) => setTimeout(r, 1200));
    expect(rt.meta.provider).toBe('demo');
    rt.update({ until: undefined });
    await until(() => rt.meta.provider === 'codex', 'the switch once the loop ended', 600);
  });

  it('looks again by itself when what held it lifts without a word (a start in flight)', async () => {
    const { app } = setup();
    const { session } = await app.call('session.create', { provider: 'demo', cwd: folder() });
    const rt = app.sessions.get(session.id)!;
    const opening = (app as unknown as { opening: Map<string, unknown> | Set<string> }).opening;
    const hold = () => (opening instanceof Map ? opening.set(rt.id, Promise.resolve()) : opening.add(rt.id));
    hold();
    await app.call('session.setSwitchDue', { sessionId: session.id, due: { kind: 'agent', provider: 'codex' } });
    await new Promise((r) => setTimeout(r, 100));
    expect(rt.meta.provider).toBe('demo');
    opening.delete(rt.id);
    await until(() => rt.meta.provider === 'codex', 'the backstop look', 3000);
  });

  it('is over when the person moves the chat themselves meanwhile', async () => {
    const { app } = setup();
    const other = await demoAccount(app, 'Second');
    const { session } = await app.call('session.create', { provider: 'demo', cwd: folder() });
    const rt = app.sessions.get(session.id)!;
    // An /until round holds the pick, not a move the person makes by hand.
    rt.update({ until: { check: 'pnpm test', rounds: 3, round: 1, phase: 'checking', usage: 10, startedAt: 1 } });
    await app.call('session.setSwitchDue', { sessionId: session.id, due: { kind: 'agent', provider: 'codex' } });
    await app.call('session.switchAccount', { sessionId: session.id, accountId: other.id });
    expect(rt.meta.accountId).toBe(other.id);
    expect(rt.meta.switchDue).toBeUndefined();
    rt.update({ until: undefined });
    await new Promise((r) => setTimeout(r, 300));
    expect(rt.meta.provider).toBe('demo');
  });

  it('drops, without a word, an account pick that is not of the chat agent any more', async () => {
    const { app } = setup();
    const { session } = await app.call('session.create', { provider: 'demo', cwd: folder() });
    const rt = app.sessions.get(session.id)!;
    rt.update({ switchDue: { kind: 'account', accountId: 'of-another-agent' } });
    await (app as unknown as { applySwitchDue: (r: typeof rt) => Promise<void> }).applySwitchDue(rt);
    expect(rt.meta.switchDue).toBeUndefined();
    expect(rt.items.some((i) => i.type === 'notice')).toBe(false);
  });

  it('is over, not put back, when the person stops the chat during its own move', async () => {
    const { app } = setup();
    const other = await demoAccount(app, 'Second');
    const { session } = await app.call('session.create', { provider: 'demo', cwd: folder() });
    const rt = app.sessions.get(session.id)!;
    const a = app as unknown as { switchAccount: () => Promise<unknown>; stops: Map<string, number>; applySwitchDue: (r: typeof rt) => Promise<void> };
    a.switchAccount = async () => {
      a.stops.set(rt.id, (a.stops.get(rt.id) ?? 0) + 1);
      const { NotNow } = await import('../server/app');
      throw new NotNow('The chat changed while checking the account.');
    };
    rt.update({ switchDue: { kind: 'account', accountId: other.id } });
    await a.applySwitchDue(rt);
    expect(rt.meta.switchDue).toBeUndefined();
    expect(rt.items.some((i) => i.type === 'notice')).toBe(false);
  });
});
