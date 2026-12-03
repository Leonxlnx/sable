/**
 * The limit card's options each work, and a move costs as little as it can: "Continue with" any
 * account that takes the refused model (the card lists them all, in the bridge's order), "Continue
 * with <model>" on the same account when the full window is one model's own week, the move's own
 * line ("Moved to X" with the context, the living line while it runs), and the token saving for a
 * big chat (a compaction by a model that is not held, else a summary unless the whole conversation is
 * asked for, and "Bring the whole conversation" after). The Demo agent; temporary folders only.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { NoticeItem, TimelineItem, ToolItem, TurnItem } from '@shared/protocol';
import { App } from '../server/app';
import { DemoProvider } from '../server/providers/demo';
import type { ProviderContext, ProviderSession } from '../server/providers/types';
import type { SessionRuntime } from '../server/core/runtime';
import { moveContextWords } from '../server/core/move-context';
import { bigChat, heldModelChoices } from '../src/features/accounts/limit-choices';
import { MODELS, rateLimits } from '../server/providers/demo-catalog';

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

interface Sent {
  text: string;
  home: string;
  /** The process's model when the send went (what a turn runs on). */
  model?: string;
}

/** The Demo agent recording every send, the account and the model it went with. */
class LogDemo extends DemoProvider {
  constructor(ctx: ProviderContext, private log: Sent[]) {
    super(ctx, { speed: 0 });
  }
  override async open(rt: SessionRuntime, opts: { loadTranscript?: boolean }): Promise<ProviderSession> {
    const s = await super.open(rt, opts);
    const send = s.send.bind(s);
    let model = rt.meta.model;
    const setModel = s.setModel.bind(s);
    s.setModel = async (m) => {
      model = m;
      return setModel(m);
    };
    s.send = async (item) => {
      this.log.push({ text: item.text, home: this.configHome(), model });
      return send(item);
    };
    return s;
  }
}

function start() {
  const sent: Sent[] = [];
  const home = temp('sable-limopt-');
  const app = new App({ home, providers: [(ctx) => new LogDemo(ctx, sent)], quiet: true, userHome: temp('sable-limopt-user-') });
  apps.push(app);
  return { app, home, sent };
}

type Profile = 'calm' | 'cap' | 'near' | 'light' | 'modelcap';
async function demoAccount(app: App, label: string, profile: Profile) {
  const { account } = await app.call('account.add', { provider: 'demo', label });
  writeFileSync(path.join(account.dir!, 'demo-auth.json'), JSON.stringify({ email: `${label.toLowerCase()}@example.invalid`, plan: 'Max', limits: profile }));
  await app.call('auth.refresh', { provider: 'demo', accountId: account.id });
  await app.call('provider.limits', { provider: 'demo', accountId: account.id });
  return account;
}

const notices = (items: TimelineItem[]) => items.filter((i): i is NoticeItem => i.type === 'notice');
const card = (rt: SessionRuntime) => notices(rt.items).find((n) => n.limit?.provider);
const moveLines = (rt: SessionRuntime) => notices(rt.items).filter((n) => n.move && !n.move.live);

/** A chat on `from` refused at its limit (`model` picks the chat's model), optionally made big. */
async function refused(app: App, home: string, from: string, opts: { model?: string; tokens?: number } = {}) {
  const snap = await app.call('session.create', { provider: 'demo', cwd: path.join(home, 'p'), accountId: from, ...(opts.model ? { model: opts.model } : {}) });
  const rt = app.runtime(snap.session.id);
  if (opts.tokens) {
    // A long conversation before the refusal.
    rt.add({ type: 'user', text: 'port the importer to streams', state: 'sent' });
    rt.add({ type: 'text', text: 'Done with the parser; the CLI flags are next.', streaming: false });
  }
  await app.call('session.send', { sessionId: rt.id, text: 'hi' });
  await until(() => !!card(rt)?.limit?.provider && !rt.turnActive, `the limit card (${rt.meta.status}, ${JSON.stringify(card(rt)?.limit)})`);
  // A long conversation the agent keeps under its own id (the Demo keeps none of its own for a refused first turn).
  if (opts.tokens) rt.update({ providerSessionId: rt.meta.providerSessionId ?? 'conv-1', usage: { ...rt.meta.usage, contextTokens: opts.tokens, contextWindow: 1_000_000 } });
  return rt;
}

const firstTurn = (rt: SessionRuntime) => rt.items.find((i): i is TurnItem => i.type === 'turn');

// ───────────────────────────── pure parts ─────────────────────────────

describe('the card’s model choices', () => {
  const now = Date.now();
  it('offers the other models only when the full window is one model’s own week and every other window has room', () => {
    const held = rateLimits(now, 'modelcap');
    expect(heldModelChoices(held, 'Weekly · Demo Large', MODELS, 'demo-large', now).map((m) => m.id)).toEqual(['demo-deep', 'demo-fast', 'demo-mini']);
    // The 5-hour window or the week of all models: another model does not help.
    expect(heldModelChoices(rateLimits(now, 'cap'), '5-hour limit', MODELS, 'demo-large', now)).toEqual([]);
    expect(heldModelChoices(rateLimits(now, 'cap'), 'Weekly · all models', MODELS, 'demo-large', now)).toEqual([]);
    // A model week, but the 5-hour window is full too: nothing runs on this account.
    const both = held.map((l) => (l.id === 'five_hour' ? { ...l, percent: 100 } : l));
    expect(heldModelChoices(both, 'Weekly · Demo Large', MODELS, 'demo-large', now)).toEqual([]);
  });

  it('knows a big chat as the bridge does, and says what a move did to the context', () => {
    expect(bigChat(149_999, 1_000_000)).toBe(false);
    expect(bigChat(150_000, 1_000_000)).toBe(true);
    expect(bigChat(90_000, 200_000)).toBe(true);
    expect(moveContextWords({ kind: 'compacted', before: 740_000, after: 38_000 }, 'conversation')).toBe('context 740k → 38k');
    expect(moveContextWords({ kind: 'asIs', tokens: 740_000 }, 'conversation')).toBe('the whole conversation (740k), read again with your next message');
    expect(moveContextWords({ kind: 'asIs', tokens: 740_000 }, 'conversation', true)).toBe('the whole conversation (740k), read again to carry on');
    expect(moveContextWords({ kind: 'plain' }, 'summary')).toBe('from a summary');
    expect(moveContextWords({ kind: 'plain' }, 'conversation')).toBeUndefined();
  });
});

// ───────────────────────────── the card ─────────────────────────────

describe('the limit card', { timeout: 20_000 }, () => {
  it('lists every account that takes the refused model, and continuing with any of them works', async () => {
    const { app, home, sent } = start();
    const capped = await demoAccount(app, 'Studio', 'cap');
    const a = await demoAccount(app, 'Work', 'light');
    const b = await demoAccount(app, 'Spare', 'calm');
    const full = await demoAccount(app, 'Full', 'cap');
    const rt = await refused(app, home, capped.id);
    const limit = card(rt)!.limit!;
    const offered = [limit.next, ...(limit.others ?? [])];
    // Every account with room, once each, and never one at its cap.
    expect(new Set(offered)).toEqual(new Set([a.id, b.id, 'default']));
    expect(offered).not.toContain(full.id);
    // The last one in the menu works as well as the first.
    const pick = offered[offered.length - 1]!;
    sent.length = 0;
    await app.call('session.switchAccount', { sessionId: rt.id, accountId: pick, retry: true, refusalId: card(rt)!.id });
    await until(() => rt.items.some((i) => i.type === 'text') && rt.meta.status === 'idle', 'the answer');
    expect((rt.meta.accountId ?? 'default')).toBe(pick);
    expect(sent[0].text.split('\n')[0]).toBe('hi');
    expect(card(rt)!.limit!.continuedWith).toBe(pick);
    expect(moveLines(rt).pop()!.text).toMatch(/^Moved to /);
  });

  it('a full model week continues on the same account with another model, with no move', async () => {
    const { app, home, sent } = start();
    const held = await demoAccount(app, 'Studio', 'modelcap');
    const rt = await refused(app, home, held.id, { model: 'demo-large' });
    const c = card(rt)!;
    expect(c.limit!.window).toBe('Weekly · Demo Large');
    // Another account was there: it is not a model choice's business (the Demo's built-in account has room).
    sent.length = 0;
    const res = await app.call('session.switchAccount', { sessionId: rt.id, accountId: held.id, retry: true, refusalId: c.id, model: 'demo-fast' });
    expect(res.ok).toBe(true);
    await until(() => rt.items.some((i) => i.type === 'text') && rt.meta.status === 'idle', 'the answer on Demo Fast');
    expect(rt.meta.accountId).toBe(held.id);
    expect(rt.meta.model).toBe('demo-fast');
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ home: expect.stringContaining(path.basename(held.dir!)), model: 'demo-fast' });
    expect(card(rt)!.limit).toMatchObject({ continuedWith: held.id, continuedModel: 'demo-fast' });
    expect(moveLines(rt)).toEqual([]);
  });

  it('refuses another model from anywhere but the card, on the chat’s own account', async () => {
    const { app, home } = start();
    const held = await demoAccount(app, 'Studio', 'modelcap');
    const work = await demoAccount(app, 'Work', 'light');
    const rt = await refused(app, home, held.id, { model: 'demo-large' });
    await expect(app.call('session.switchAccount', { sessionId: rt.id, accountId: work.id, retry: true, refusalId: card(rt)!.id, model: 'demo-fast' })).rejects.toThrow(/limit card/);
    await expect(app.call('session.switchAccount', { sessionId: rt.id, accountId: held.id, model: 'demo-fast' })).rejects.toThrow(/limit card/);
    await expect(app.call('session.switchAccount', { sessionId: rt.id, accountId: held.id, retry: true, refusalId: card(rt)!.id, model: 'no-such' })).rejects.toThrow(/does not offer/);
    expect(rt.meta.model).toBe('demo-large');
  });
});

// ───────────────────────────── the move’s line ─────────────────────────────

describe('the move’s line', { timeout: 20_000 }, () => {
  it('says "Moved to X" with no context words for a small chat, and leaves no living line behind', async () => {
    const { app, home } = start();
    const studio = await demoAccount(app, 'Studio', 'light');
    const work = await demoAccount(app, 'Work', 'light');
    const snap = await app.call('session.create', { provider: 'demo', cwd: path.join(home, 'p'), accountId: studio.id });
    const rt = app.runtime(snap.session.id);
    await app.call('session.switchAccount', { sessionId: rt.id, accountId: work.id });
    const line = moveLines(rt).pop()!;
    expect(line.text).toBe('Moved to Work');
    expect(line.move).toEqual({ to: 'Work' });
    expect(notices(rt.items).some((n) => n.move?.live)).toBe(false);
  });
});

// ───────────────────────────── token saving ─────────────────────────────

describe('a big chat that moves at a limit', { timeout: 20_000 }, () => {
  it('goes on from a summary by default, and brings the whole conversation once when asked', async () => {
    const { app, home, sent } = start();
    const capped = await demoAccount(app, 'Studio', 'cap');
    const work = await demoAccount(app, 'Work', 'light');
    const rt = await refused(app, home, capped.id, { tokens: 740_000 });
    sent.length = 0;
    const res = await app.call('session.switchAccount', { sessionId: rt.id, accountId: work.id, retry: true, refusalId: card(rt)!.id });
    expect(res.carried).toBe('summary');
    await until(() => rt.items.some((i) => i.type === 'text') && rt.meta.status === 'idle', 'the answer under Work');
    const line = moveLines(rt).pop()!;
    expect(line.text).toBe('Moved to Work');
    expect(line.move).toMatchObject({ to: 'Work', context: 'from a summary', whole: { from: capped.id, conversation: expect.any(String), tokens: 740_000 } });
    // The refused message went with Sable's bounded handover, not the 740k conversation.
    expect(sent[0].text).toContain('hi');
    expect(sent[0].text.length).toBeLessThan(10_000);
    // The summary was taken by that message: "Bring the whole conversation" is no longer offered.
    expect(rt.meta.moveNote?.summary).toBeUndefined();
    await expect(app.call('session.switchAccount', { sessionId: rt.id, accountId: work.id, context: 'whole' })).rejects.toThrow(/summary already/);
  });

  it('brings the whole conversation from the line while no message took the summary', async () => {
    const { app, home } = start();
    const studio = await demoAccount(app, 'Studio', 'cap');
    const work = await demoAccount(app, 'Work', 'light');
    // A big chat moved by hand while its account can run nothing: from a summary, nothing sent yet.
    const snap = await app.call('session.create', { provider: 'demo', cwd: path.join(home, 'p'), accountId: studio.id });
    const rt = app.runtime(snap.session.id);
    rt.update({ providerSessionId: 'conv-2', usage: { ...rt.meta.usage, contextTokens: 600_000, contextWindow: 1_000_000 } });
    rt.add({ type: 'user', text: 'port the importer', state: 'sent' });
    rt.add({ type: 'text', text: 'Working on it.', streaming: false });
    const res = await app.call('session.switchAccount', { sessionId: rt.id, accountId: work.id });
    expect(res.carried).toBe('summary');
    const line = moveLines(rt).pop()!;
    expect(rt.meta.moveNote?.summary).toBe(line.id);
    expect(rt.meta.providerSessionId).toBeUndefined();
    const back = await app.call('session.switchAccount', { sessionId: rt.id, accountId: work.id, context: 'whole' });
    expect(back).toEqual({ ok: true, carried: 'conversation' });
    expect(rt.meta.providerSessionId).toBe('conv-2');
    expect(rt.meta.usage.contextTokens).toBe(600_000);
    expect(rt.meta.moveNote).toEqual({ line: line.id });
    expect(rt.get<NoticeItem>(line.id)!.move).toMatchObject({ context: 'the whole conversation (600k), read again with your next message' });
    expect(rt.get<NoticeItem>(line.id)!.move!.whole).toBeUndefined();
  });

  it('carries the whole conversation when the setting asks for it, or the card does', async () => {
    const { app, home } = start();
    await app.call('app.setSettings', { patch: { moveContext: 'whole' } });
    const capped = await demoAccount(app, 'Studio', 'cap');
    const work = await demoAccount(app, 'Work', 'light');
    const rt = await refused(app, home, capped.id, { tokens: 740_000 });
    const res = await app.call('session.switchAccount', { sessionId: rt.id, accountId: work.id, retry: true, refusalId: card(rt)!.id });
    expect(res.carried).toBe('conversation');
    expect(moveLines(rt).pop()!.move).toMatchObject({ context: 'the whole conversation (740k), read again to carry on' });

    // The card's own choice wins over the setting.
    const { app: app2, home: home2 } = start();
    const capped2 = await demoAccount(app2, 'Studio', 'cap');
    const work2 = await demoAccount(app2, 'Work', 'light');
    const rt2 = await refused(app2, home2, capped2.id, { tokens: 740_000 });
    const res2 = await app2.call('session.switchAccount', { sessionId: rt2.id, accountId: work2.id, retry: true, refusalId: card(rt2)!.id, context: 'whole' });
    expect(res2.carried).toBe('conversation');
  });

  it('compacts on the old account with a model that is not held when only the chat model’s week is full', async () => {
    const { app, home, sent } = start();
    const held = await demoAccount(app, 'Studio', 'modelcap');
    const work = await demoAccount(app, 'Work', 'light');
    const rt = await refused(app, home, held.id, { model: 'demo-large', tokens: 740_000 });
    sent.length = 0;
    await app.call('session.switchAccount', { sessionId: rt.id, accountId: work.id, retry: true, refusalId: card(rt)!.id });
    await until(() => rt.meta.accountId === work.id && rt.items.some((i) => i.type === 'text') && rt.meta.status === 'idle', 'the move and the answer', 10_000);
    // `/compact` on the old account, by its smallest model the week does not hold; the chat keeps its model.
    expect(sent[0]).toMatchObject({ text: '/compact', model: 'demo-mini', home: expect.stringContaining(path.basename(held.dir!)) });
    expect(rt.meta.model).toBe('demo-large');
    expect(sent[1].home).toContain(path.basename(work.dir!));
    expect(moveLines(rt).pop()!.move!.context).toMatch(/^context 740k → \d+k$/);
    // The process's switch to the compaction's model is not the chat's: no model line.
    expect(notices(rt.items).some((n) => n.variant === 'model')).toBe(false);
  });
});

describe('continue at a limit with a compaction first (N17)', { timeout: 30_000 }, () => {
  it('compacts by the model that still runs, moves by itself, loses the command, and the refused message goes on the new account', async () => {
    const { app, home, sent } = start();
    await app.call('app.setSettings', { patch: { continueAtLimit: true } });
    const held = await demoAccount(app, 'Studio', 'modelcap');
    const work = await demoAccount(app, 'Work', 'light');
    const snap = await app.call('session.create', { provider: 'demo', cwd: path.join(home, 'p'), accountId: held.id, model: 'demo-large', mode: 'bypassPermissions' });
    const rt = app.runtime(snap.session.id);
    rt.add({ type: 'user', text: 'render the film in 4k', state: 'sent' });
    rt.add({ type: 'text', text: 'The test render still runs.', streaming: false });
    const step = rt.add<ToolItem>({ type: 'tool', name: 'Bash', kind: 'bash', title: 'Wait for the test and assemble', status: 'done', detail: { command: 'node render.mjs', background: true } } as Omit<ToolItem, 'id' | 'ts'>);
    rt.taskStarted(step.id, { id: 'b1', kind: 'command' });
    rt.update({ providerSessionId: 'conv-1', usage: { ...rt.meta.usage, contextTokens: 696_000, contextWindow: 1_000_000 } });
    await app.call('session.send', { sessionId: rt.id, text: 'go on with the quality pass' });
    await until(() => rt.meta.accountId === work.id && sent.some((s) => s.home.includes(path.basename(work.dir!))) && rt.meta.status === 'idle' && !rt.turnActive, 'the move and the carry-on', 15_000);
    const onStudio = sent.filter((s) => s.home.includes(path.basename(held.dir!))).map((s) => s.text);
    expect(onStudio).toContain('/compact');
    const onWork = sent.filter((s) => s.home.includes(path.basename(work.dir!)));
    expect(onWork).toHaveLength(1);
    expect(onWork[0].text.startsWith('go on with the quality pass')).toBe(true);
    expect(onWork[0].text).toContain('"Wait for the test and assemble" (command, task b1)');
    expect(card(rt)!.limit).toMatchObject({ continuedWith: work.id });
  });
});

describe('what a move costs (the first turn after it)', { timeout: 30_000 }, () => {
  /** The context the new account reads uncached with its first turn, and that turn's input tokens. */
  async function measure(setup: (app: App) => Promise<void>, profile: Profile, model?: string) {
    const { app, home } = start();
    await setup(app);
    const from = await demoAccount(app, 'Studio', profile);
    const work = await demoAccount(app, 'Work', 'light');
    const rt = await refused(app, home, from.id, { tokens: 740_000, model });
    await app.call('session.switchAccount', { sessionId: rt.id, accountId: work.id, retry: true, refusalId: card(rt)!.id });
    await until(() => rt.meta.accountId === work.id && !!firstTurn(rt) && rt.meta.status === 'idle', 'the first turn', 10_000);
    return { turnIn: firstTurn(rt)!.inputTokens ?? 0 };
  }

  it('is the whole conversation without the saving, a summary with it, a compacted one where a model still runs', async () => {
    const whole = await measure((app) => app.call('app.setSettings', { patch: { moveContext: 'whole' } }).then(() => {}), 'cap');
    const summary = await measure(async () => {}, 'cap');
    const compacted = await measure(async () => {}, 'modelcap', 'demo-large');
    // Printed for the report: input tokens of the first turn on the new account (the Demo reads its
    // whole context per model request; the first request is uncached on a new account).
    const said = `first turn after a move, input tokens: whole ${whole.turnIn}, summary ${summary.turnIn}, compacted ${compacted.turnIn}`;
    if (process.env.SABLE_MEASURE_OUT) writeFileSync(process.env.SABLE_MEASURE_OUT, said);
    expect(whole.turnIn).toBeGreaterThanOrEqual(740_000);
    expect(summary.turnIn).toBeLessThan(whole.turnIn / 10);
    expect(compacted.turnIn).toBeLessThan(whole.turnIn / 10);
  });
});
