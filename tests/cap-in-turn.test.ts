/**
 * A cap the person set holds while a turn runs (the owner, 10 Dec 2026). Max3 was set to 50% of its week
 * and 50% of its 5-hour window; two chats with six and eight sub-agents each sat in one long turn and took
 * its 5-hour window from 0 to 100% in half an hour. Sable looked at the cap only before a message and at a
 * turn's end, so neither chat moved until the plan's own limit stopped it. Now a reading past the cap during
 * a turn ends that turn there, as a plan limit would: one card names the cap, the chat moves to the next
 * account under its own cap and carries on by itself there. The owner then asked for it to be safe without
 * exception: a cap is never run past. A turn that begins on an account already past its cap is ended within
 * seconds whatever began it, and with no account under its cap the work stops and the chat waits on the card.
 * The person's Stop during the grace ends nothing else.
 * Demo agent only.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_ACCOUNT, type NoticeItem, type TimelineItem, type ToolItem, type UserItem } from '@shared/protocol';
import { RESUME_UNDER_ANOTHER } from '@shared/synthetic';
import { App } from '../server/app';
import { SessionRuntime } from '../server/core/runtime';
import { DemoProvider } from '../server/providers/demo';
import type { ProviderContext, ProviderSession } from '../server/providers/types';

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));
async function until(pred: () => boolean, what: string, ms = 8000) {
  const end = Date.now() + ms;
  while (!pred()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await tick(10);
  }
}

/** The demo agent recording each message it was given, with the account the chat was on then. */
class RecordingDemo extends DemoProvider {
  constructor(
    ctx: ProviderContext,
    private sent: { text: string; account: string }[],
    speed: number,
    private builtInFull = false,
  ) {
    super(ctx, { speed });
  }
  override limitProfile() {
    const own = super.limitProfile();
    return this.builtInFull && own === 'calm' && !this.configHome() ? ('cap' as const) : own;
  }
  override async open(rt: SessionRuntime, opts: { loadTranscript?: boolean }): Promise<ProviderSession> {
    const s = await super.open(rt, opts);
    const send = s.send.bind(s);
    s.send = (item) => {
      this.sent.push({ text: item.text, account: rt.meta.accountId ?? DEFAULT_ACCOUNT });
      return send(item);
    };
    return s;
  }
}

type Profile = 'calm' | 'cap' | 'near' | 'light';

async function setProfile(app: App, account: { id: string; dir?: string }, label: string, profile: Profile) {
  writeFileSync(path.join(account.dir!, 'demo-auth.json'), JSON.stringify({ email: `${label.toLowerCase()}@example.dev`, plan: 'Max', limits: profile }));
  await app.call('auth.refresh', { provider: 'demo', accountId: account.id });
  await app.call('provider.limits', { provider: 'demo', accountId: account.id, force: true });
}

async function demoAccount(app: App, label: string, profile: Profile) {
  const { account } = await app.call('account.add', { provider: 'demo', label });
  await setProfile(app, account, label, profile);
  return account;
}

const cards = (items: TimelineItem[]) => items.filter((i): i is NoticeItem => i.type === 'notice' && !!i.limit);

/** Max3 capped at 50% of its 5-hour window (and 80% of its week), a long turn (300 steps) running on it. */
async function longTurnOnMax3(opts: { other?: boolean; capGraceMs?: number; quick?: boolean; capStartMs?: number; slow?: boolean } = {}) {
  const home = mkdtempSync(path.join(tmpdir(), 'sable-cap-turn-'));
  cleanups.push(() => rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const cwd = path.join(home, 'proj');
  mkdirSync(cwd, { recursive: true });
  const sent: { text: string; account: string }[] = [];
  const app = new App({
    home,
    quiet: true,
    userHome: path.join(home, 'user'),
    // Slow enough that the marathon runs for many seconds; with no other account the built-in one is at its limit.
    providers: [(ctx) => new RecordingDemo(ctx, sent, opts.quick && !opts.slow ? 0 : 3, opts.other === false)],
    backgroundLimitMs: { settle: 60, max: 400 },
    capTurnGraceMs: 300,
    capGraceMs: opts.capGraceMs,
    capStartMs: opts.capStartMs ?? 300,
  });
  cleanups.push(() => app.dispose());
  await app.call('app.setSettings', { patch: { continueAtLimit: true } });
  const max3 = await demoAccount(app, 'Max3', 'light');
  const ultra3 = opts.other === false ? undefined : await demoAccount(app, 'Ultra3', 'light');
  await app.call('provider.limits', { provider: 'demo', force: true });
  await app.call('app.setSettings', { patch: { accountCaps: { [`demo:${max3.id}`]: { weekly: 80, session: 50 } } } });
  const snap = await app.call('session.create', { provider: 'demo', cwd, accountId: max3.id, mode: 'bypassPermissions' });
  const rt = app.runtime(snap.session.id);
  if (opts.quick) {
    await app.call('session.send', { sessionId: rt.id, text: 'hi' });
    await until(() => !rt.turnActive && rt.items.some((i) => i.type === 'text'), 'the first answer');
    return { app, rt, sent, max3, ultra3 };
  }
  await app.call('session.send', { sessionId: rt.id, text: 'run the marathon' });
  await until(() => rt.turnActive && rt.items.filter((i) => i.type === 'tool').length >= 3, 'the long turn at work');
  return { app, rt, sent, max3, ultra3 };
}

const agentStep = (i: number): ToolItem => ({
  id: `toolu_${i}`,
  ts: Date.now(),
  type: 'tool',
  name: 'Agent',
  kind: 'agent',
  title: `Audit part ${i}`,
  status: 'done',
  detail: { description: `Audit part ${i}`, subagent: 'Explore', background: true },
  result: { agent: { background: 'running' } },
});

describe('a turn running past the cap the person set', { timeout: 30_000 }, () => {
  it('is ended at the cap after a short grace, moves to the next account under its cap and carries on there', async () => {
    const h = await longTurnOnMax3();
    expect(h.sent).toEqual([{ text: 'run the marathon', account: h.max3.id }]);
    // Max3's 5-hour window climbs past 50% while the turn works (86%).
    await setProfile(h.app, h.max3, 'Max3', 'near');
    // Within the grace the turn goes on.
    expect(h.rt.turnActive).toBe(true);
    expect(cards(h.rt.items)).toEqual([]);
    // The grace is over: one card names the cap, the turn ends, the chat moves and carries on by itself.
    await until(() => h.rt.meta.accountId === h.ultra3!.id, 'the move to Ultra3');
    const card = cards(h.rt.items);
    expect(card).toHaveLength(1);
    expect(card[0]).toMatchObject({ text: 'Max3 reached its 50% 5-hour cap', limit: { window: '50% 5-hour limit', continuedWith: h.ultra3!.id } });
    await until(() => h.sent.some((s) => s.account === h.ultra3!.id), 'the carry-on on Ultra3');
    expect(h.sent.find((s) => s.account === h.ultra3!.id)!.text).toContain(RESUME_UNDER_ANOTHER);
    // Nothing more went out on the account past its cap.
    expect(h.sent.filter((s) => s.account === h.max3.id)).toHaveLength(1);
    await h.rt.handle?.interrupt();
  });

  it('stops and waits on the card when no other account is under its cap', async () => {
    const h = await longTurnOnMax3({ other: false });
    await setProfile(h.app, h.max3, 'Max3', 'near');
    await until(() => !h.rt.turnActive && !!cards(h.rt.items)[0]?.limit?.provider, 'the stop at the cap');
    const card = cards(h.rt.items);
    expect(card).toHaveLength(1);
    expect(card[0]).toMatchObject({ text: 'Max3 reached its 50% 5-hour cap', limit: { window: '50% 5-hour limit' } });
    expect(card[0].limit?.continuedWith).toBeUndefined();
    expect(card[0].limit?.next).toBeUndefined();
    await tick(600);
    expect(h.rt.turnActive).toBe(false);
    expect(h.rt.meta.accountId).toBe(h.max3.id);
    // Nothing more went out anywhere.
    expect(h.sent).toEqual([{ text: 'run the marathon', account: h.max3.id }]);
  });

  it('refuses a message when no account is under its cap: nothing goes out, and it says why', async () => {
    const h = await longTurnOnMax3({ quick: true, other: false });
    await setProfile(h.app, h.max3, 'Max3', 'near');
    h.sent.length = 0;
    await expect(h.app.call('session.send', { sessionId: h.rt.id, text: 'run the marathon' })).rejects.toThrow(/^Max3 reached its 50% 5-hour cap and no other account is under its cap, so nothing was sent\./);
    await tick(400);
    expect(h.sent).toEqual([]);
    expect(h.rt.turnActive).toBe(false);
    expect(h.rt.meta.accountId).toBe(h.max3.id);
  });

  it('ends a turn the agent begins by itself on an account already past its cap within seconds', async () => {
    const h = await longTurnOnMax3({ quick: true, other: false, slow: true });
    await setProfile(h.app, h.max3, 'Max3', 'near');
    h.sent.length = 0;
    // A turn no message of the person's began (a wake, a report, the queue): straight to the agent.
    const item = h.rt.add<UserItem>({ type: 'user', text: 'run the marathon', state: 'sent' });
    await h.rt.handle!.send(item);
    await until(() => h.rt.turnActive, 'the turn');
    await until(() => !h.rt.turnActive, 'the turn ended at the cap', 4000);
    const card = cards(h.rt.items);
    expect(card).toHaveLength(1);
    expect(card[0].text).toBe('Max3 reached its 50% 5-hour cap');
    await tick(600);
    expect(h.rt.turnActive).toBe(false);
    expect(h.sent).toHaveLength(1);
  });

  it('ends nothing more when the person stops the turn during the grace', async () => {
    const h = await longTurnOnMax3();
    await setProfile(h.app, h.max3, 'Max3', 'near');
    await h.app.call('session.interrupt', { sessionId: h.rt.id });
    await until(() => !h.rt.turnActive, 'the stop');
    await tick(900);
    expect(cards(h.rt.items)).toEqual([]);
    expect(h.sent.filter((s) => s.account !== h.max3.id)).toEqual([]);
  });

  it('leaves a turn under its cap alone', async () => {
    const h = await longTurnOnMax3();
    await h.app.call('provider.limits', { provider: 'demo', accountId: h.max3.id, force: true });
    await tick(900);
    expect(h.rt.turnActive).toBe(true);
    expect(cards(h.rt.items)).toEqual([]);
    await h.rt.handle?.interrupt();
  });

  it('moves a chat whose background agents run past the cap without waiting for a message', async () => {
    const h = await longTurnOnMax3({ quick: true, capGraceMs: 400 });
    h.rt.add<UserItem>({ type: 'user', text: 'audit two parts in the background', state: 'sent' });
    for (let i = 1; i <= 2; i++) h.rt.add<ToolItem>(agentStep(i));
    expect(h.rt.meta.background).toBe(2);
    h.sent.length = 0;
    // A reading past the cap while they work; nobody sends anything.
    await setProfile(h.app, h.max3, 'Max3', 'near');
    await until(() => h.rt.meta.accountId === h.ultra3!.id, 'the move after the grace');
    for (const id of ['toolu_1', 'toolu_2']) expect(h.rt.get<ToolItem>(id)!.result!.agent).toMatchObject({ background: 'stopped', limit: { window: '50% 5-hour limit' } });
    expect(h.sent.filter((s) => s.account === h.max3.id)).toEqual([]);
  });

  it('stops background agents past the cap where they run when no other account is under its cap', async () => {
    const h = await longTurnOnMax3({ quick: true, other: false, capGraceMs: 0 });
    h.rt.add<UserItem>({ type: 'user', text: 'audit two parts in the background', state: 'sent' });
    for (let i = 1; i <= 2; i++) h.rt.add<ToolItem>(agentStep(i));
    expect(h.rt.meta.background).toBe(2);
    h.sent.length = 0;
    await setProfile(h.app, h.max3, 'Max3', 'near');
    await until(() => h.rt.meta.background === 0, 'the agents stopped at the cap');
    for (const id of ['toolu_1', 'toolu_2']) expect(h.rt.get<ToolItem>(id)!.result!.agent).toMatchObject({ background: 'stopped', limit: { window: '50% 5-hour limit' } });
    const card = cards(h.rt.items);
    expect(card).toHaveLength(1);
    expect(card[0]).toMatchObject({ text: 'Max3 reached its 50% 5-hour cap', limit: { origin: 'background' } });
    expect(h.rt.meta.accountId).toBe(h.max3.id);
    expect(h.sent).toEqual([]);
  });
});
