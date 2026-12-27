/**
 * "Continue at a limit" is owed until it happened. 27 Dec: a workflow of 17 agents met the 5-hour limit and
 * ended by itself, and its chat stood on the button "Continue with Ultra2" from 8:09 until its owner wrote at
 * 12:50, with the setting on: the agent's process still said it ran, so the move was put off, and nothing
 * looked at the card again. The day before a move did happen, but the new account's agent never confirmed
 * the carry-on, and that chat stood still too. The demo agent only.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { type NoticeItem, type ProviderId } from '@shared/protocol';
import { App } from '../server/app';
import { LIMIT_FAILURES_MAX, LIMIT_RETRY_MS, limitRetryMs } from '../server/core/limit-policy';
import type { SessionRuntime } from '../server/core/runtime';
import { DemoProvider } from '../server/providers/demo';
import type { ProviderSession } from '../server/providers/types';

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));
async function until(pred: () => boolean, what: string, ms = 10_000) {
  const end = Date.now() + ms;
  while (!pred()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await tick(10);
  }
}

const refused = () => ({ window: '5-hour limit', resetsAt: Date.now() + 3600_000, detail: "You've hit your 5-hour limit" });
const cards = (rt: SessionRuntime) => rt.items.filter((i): i is NoticeItem => i.type === 'notice' && !!i.limit);

/** A chat on First, which is at its 5-hour limit; Second has room; "continue at a limit" is on. */
async function atLimit(id: ProviderId = 'demo') {
  const home = mkdtempSync(path.join(tmpdir(), 'sable-limit-owed-'));
  cleanups.push(() => rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const cwd = path.join(home, 'proj');
  mkdirSync(cwd);
  const app = new App({
    home, quiet: true, userHome: path.join(home, 'user'),
    backgroundLimitMs: { settle: 60, max: 400, rest: 200, retry: [60, 120] },
    providers: [(ctx) => Object.assign(new DemoProvider(ctx, { speed: 0 }), { id })],
  });
  cleanups.push(() => app.dispose());
  await app.call('app.setSettings', { patch: { continueAtLimit: true } });
  const add = async (label: string) => (await app.call('account.add', { provider: id, label })).account;
  const plan = async (a: { id: string; dir?: string }, limits: 'light' | 'cap') => {
    writeFileSync(path.join(a.dir!, 'demo-auth.json'), JSON.stringify({ email: `${a.id}@example.test`, plan: 'Max', limits }));
    await app.call('auth.refresh', { provider: id, accountId: a.id });
    await app.call('provider.limits', { provider: id, accountId: a.id, force: true });
  };
  const first = await add('First'), second = await add('Second');
  await plan(first, 'light');
  await plan(second, 'light');
  const rt = app.runtime((await app.call('session.create', { provider: id, cwd, accountId: first.id, mode: 'bypassPermissions' })).session.id);
  await app.call('session.send', { sessionId: rt.id, text: 'hi' });
  await until(() => rt.meta.status === 'idle' && rt.items.some((i) => i.type === 'text'), 'first answer');
  await plan(first, 'cap');
  /** What the agent on Second is sent, by process. */
  const sent: { text: string; process: number }[] = [];
  const dest = app.provider(id, second.id);
  const open = dest.open.bind(dest);
  let processes = 0;
  const opens: { fail: number; mute: boolean; closed: number } = { fail: 0, mute: false, closed: 0 };
  dest.open = async (...args) => {
    const process = ++processes;
    if (opens.fail-- > 0) throw new Error('The start failed.');
    const handle = await open(...args);
    const send = handle.send.bind(handle), close = handle.close.bind(handle);
    const mute = opens.mute;
    opens.mute = false;
    handle.close = async (...a) => { opens.closed++; return close(...a); };
    handle.send = async (item, o) => {
      sent.push({ text: item.text, process });
      if (!mute) return send(item, o);
      // It never says it read this one.
      rt.beginTurn('Thinking', { keepHold: true });
      o?.uncertain?.();
    };
    return handle;
  };
  return { app, rt, first, second, sent, opens, processes: () => processes };
}

/** The chat's own process says it runs for as long as `busy.on`; stopping it ends that only with `stops`. */
function windingDown(rt: SessionRuntime, stops: boolean) {
  const busy = { on: true, stopped: 0 };
  const handle = rt.handle as ProviderSession & { liveWork(): unknown; stopBackgroundWork(): Promise<boolean> };
  handle.liveWork = () => ({ turn: busy.on, agents: 0, commands: 0 });
  handle.stopBackgroundWork = async () => { busy.stopped++; if (stops) busy.on = false; return true; };
  return busy;
}
const putOff = (rt: SessionRuntime) => until(() => !!cards(rt)[0]?.limit?.next && !cards(rt)[0].limit!.moving, 'the move put off');

describe('a continuation at a limit is owed until it happened', { timeout: 40_000 }, () => {
  it('waits longer each time, then keeps the last wait', () => {
    expect(LIMIT_RETRY_MS.map((_, n) => limitRetryMs(n))).toEqual(LIMIT_RETRY_MS);
    expect(limitRetryMs(99)).toBe(LIMIT_RETRY_MS.at(-1));
    expect(limitRetryMs(-1)).toBe(LIMIT_RETRY_MS[0]);
  });

  it('stops a process that only says it runs, and goes on at once', async () => {
    const h = await atLimit();
    const busy = windingDown(h.rt, true);
    h.rt.limitInBackground(refused());
    await until(() => h.sent.length > 0, 'the carry-on on Second');
    expect(busy.stopped).toBe(1);
    expect(h.rt.meta.accountId).toBe(h.second.id);
    await until(() => cards(h.rt)[0].limit?.continuedWith === h.second.id, 'the card closed');
    await tick(400);
    expect(h.sent).toHaveLength(1);
  });

  it('tries again when the move was put off, until it happened', async () => {
    const h = await atLimit();
    const busy = windingDown(h.rt, false);
    h.rt.limitInBackground(refused());
    await putOff(h.rt);
    expect(h.rt.meta.accountId).toBe(h.first.id);
    busy.on = false;
    await until(() => h.sent.length > 0, 'the carry-on on Second');
    await until(() => cards(h.rt)[0].limit?.continuedWith === h.second.id, 'the card closed');
    expect(cards(h.rt)).toHaveLength(1);
    expect(cards(h.rt)[0].detail ?? '').not.toContain('Could not');
    await tick(400);
    expect(h.sent).toHaveLength(1);
  });

  it('never tries again after the person stopped the chat', async () => {
    const h = await atLimit();
    const busy = windingDown(h.rt, false);
    h.rt.limitInBackground(refused());
    await putOff(h.rt);
    await h.app.call('session.interrupt', { sessionId: h.rt.id });
    busy.on = false;
    await tick(800);
    expect(h.rt.meta.accountId).toBe(h.first.id);
    expect(h.sent).toEqual([]);
  });

  it('never tries again once "continue at a limit" is off', async () => {
    const h = await atLimit();
    const busy = windingDown(h.rt, false);
    h.rt.limitInBackground(refused());
    await putOff(h.rt);
    await h.app.call('app.setSettings', { patch: { continueAtLimit: false } });
    busy.on = false;
    await tick(800);
    expect(h.rt.meta.accountId).toBe(h.first.id);
    expect(h.sent).toEqual([]);
  });

  it('tries a move that failed again, and says the failure once', async () => {
    const h = await atLimit();
    h.opens.fail = 2;
    h.rt.limitInBackground(refused());
    await until(() => h.sent.length > 0, 'the carry-on on Second', 20_000);
    await until(() => cards(h.rt)[0].limit?.continuedWith === h.second.id, 'the card closed');
    expect(h.processes()).toBe(3);
    expect(h.sent).toHaveLength(1);
    expect(cards(h.rt)[0].detail!.split('Could not continue with Second')).toHaveLength(2);
  });

  it('waits for the reset of its own account when the move keeps failing', async () => {
    const h = await atLimit();
    h.opens.fail = 99;
    h.rt.limitInBackground(refused());
    await until(() => h.rt.meta.spare?.reason === 'reset', 'the wait for the reset', 30_000);
    expect(h.processes()).toBe(LIMIT_FAILURES_MAX);
    expect(h.rt.meta.spare).toMatchObject({ refusalId: cards(h.rt)[0].id, accountId: h.first.id });
    expect(h.rt.meta.accountId).toBe(h.first.id);
  });

  it('sends a carry-on the new account never confirmed once more, in a new process', async () => {
    const h = await atLimit('claude');
    h.opens.mute = true;
    h.rt.limitInBackground(refused());
    await until(() => h.sent.length === 1 && h.rt.meta.accountId === h.second.id && !h.rt.meta.moving, 'the move');
    // It still says it goes on: no button and no "could not", since Sable takes care of it.
    await tick(100);
    expect(cards(h.rt)[0].limit).toMatchObject({ moving: true, next: h.second.id });
    expect(cards(h.rt)[0].detail ?? '').not.toContain('Could not');
    expect(h.sent).toHaveLength(1);
    // The turn it opened ends with nothing read.
    h.rt.endTurn();
    await until(() => h.sent.length === 2, 'the carry-on again');
    expect(h.sent[1]).toEqual({ text: h.sent[0].text, process: 2 });
    expect(h.opens.closed).toBe(1);
    await until(() => cards(h.rt)[0].limit?.continuedWith === h.second.id, 'the card closed');
    await until(() => !h.rt.turnActive, 'the turn');
    await tick(400);
    expect(h.sent).toHaveLength(2);
    expect(h.rt.items.some((i) => i.type === 'notice' && i.text === 'Delivery unconfirmed')).toBe(false);
  });

  it('takes a late answer for the confirmation: nothing is sent twice', async () => {
    const h = await atLimit('claude');
    h.opens.mute = true;
    h.rt.limitInBackground(refused());
    await until(() => h.sent.length === 1 && h.rt.meta.accountId === h.second.id && !h.rt.meta.moving, 'the move');
    h.rt.add({ type: 'text', text: 'Carrying on with the open parts.', streaming: false });
    await until(() => cards(h.rt)[0].limit?.continuedWith === h.second.id, 'the card closed');
    h.rt.endTurn();
    await tick(400);
    expect(h.sent).toHaveLength(1);
    expect(h.opens.closed).toBe(0);
  });
});
