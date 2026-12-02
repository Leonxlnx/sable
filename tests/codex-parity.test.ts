/**
 * A Codex chat gets what a Claude Code chat gets (the owner's two Codex accounts beside seven Claude
 * Code ones): the Agents tab's rows of Codex sub-agents say what they do, and the other checks of
 * this round. A fake app-server only: no real agent turns.
 */
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ToolItem, TimelineItem } from '@shared/protocol';
import { App } from '../server/app';
import { CodexProvider, NEW_THREAD_TOOLS, receiverStepId } from '../server/providers/codex';
import { CodexRpc } from '../server/providers/codex-rpc';
import { BROWSER_HINT } from '../server/providers/browser-tool';
import { doingNow, progressIndex, readProgress } from '../src/features/rail/now-model';

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

async function until(pred: () => boolean, what: string, ms = 4000) {
  const start = Date.now();
  while (!pred()) {
    if (Date.now() - start > ms) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 2));
  }
}

type Answers = Partial<Record<string, (params: Record<string, unknown>, n: number) => unknown>>;

async function codexFake(answers: Answers = {}, settings: Record<string, unknown> = {}, options?: Record<string, unknown>) {
  const home = mkdtempSync(path.join(tmpdir(), 'sable-codex-parity-'));
  cleanups.push(() => rmSync(home, { recursive: true, force: true }));
  const cwd = path.join(home, 'proj');
  mkdirSync(cwd, { recursive: true });
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  const seen = new Map<string, number>();
  let threads = 0;
  const rpc = {
    request: async (method: string, params: Record<string, unknown>, _timeout?: number, written?: () => void) => {
      calls.push({ method, params });
      written?.();
      const n = (seen.get(method) ?? 0) + 1;
      seen.set(method, n);
      const own = answers[method];
      if (own) return own(params, n);
      if (method === 'thread/start') return { thread: { id: `th${++threads}`, model: 'm' }, model: 'm' };
      if (method === 'thread/resume') return { thread: { id: String(params.threadId), model: 'm' }, model: 'm' };
      if (method === 'turn/start') return { turn: { id: `turn${n}` } };
      if (method === 'account/read') return { account: { type: 'apiKey' }, requiresOpenaiAuth: true };
      return {};
    },
  };
  let currentRpc!: CodexRpc;
  const starts = vi.spyOn(CodexRpc, 'start').mockImplementation(async () => {
    currentRpc = { ...rpc, alive: true, close: async () => {} } as unknown as CodexRpc;
    return currentRpc;
  });
  cleanups.push(() => { starts.mockRestore(); });
  let provider!: CodexProvider;
  const instances: CodexProvider[] = [];
  const app = new App({
    home,
    userHome: home,
    providers: [
      (ctx) => {
        const p = new CodexProvider(ctx);
        const anyP = p as unknown as Record<string, unknown>;
        anyP.version = async () => ({ installed: true, version: '1' });
        anyP.caps = async () => ({ models: [{ id: 'm', name: 'M', isDefault: true }], modes: [], commands: [], skills: [], agents: [], mcpServers: [], tools: [], skillTrigger: '$', features: { steer: true, compact: true } });
        provider ??= p;
        instances.push(p);
        return p;
      },
    ],
    quiet: true,
  });
  cleanups.push(() => app.dispose());
  if (Object.keys(settings).length) await app.call('app.setSettings', { patch: settings });
  const snap = await app.call('session.create', { provider: 'codex', cwd, mode: 'default', model: 'm', ...(options ? { options } : {}) });
  const id = snap.session.id;
  const rt = app.runtime(id);
  const notify = (method: string, p: Record<string, unknown>) => (provider as unknown as { onNotification(m: string, p: unknown): void }).onNotification(method, { threadId: 'th1', ...p });
  const serverDied = () => {
    currentRpc.alive = false;
    currentRpc.onExit!({ code: 1, signal: null, stderr: 'test process exited' });
  };
  return { app, id, rt, calls, notify, serverDied, provider, instances, send: (text: string) => app.call('session.send', { sessionId: id, text }) };
}

type Fake = Awaited<ReturnType<typeof codexFake>>;

async function withSpawn(h: Fake) {
  await h.send('split the work');
  await until(() => h.rt.turnActive && h.provider.sessions.size > 0, 'the turn');
  h.notify('item/completed', { turnId: 'turn1', item: { type: 'collabAgentToolCall', id: 'sp1', tool: 'spawnAgent', status: 'completed',
    receiverThreadIds: ['child'], prompt: 'Check formatting', model: 'gpt-5.5', agentsStates: { child: { status: 'running', message: null } } } });
  h.notify('turn/started', { threadId: 'child', turn: { id: 'ct1', status: 'inProgress', items: [] } });
  return 'turn1:sp1';
}

const kids = (items: TimelineItem[], parent: string) => items.filter((i) => i.parentId === parent);
const byId = (items: TimelineItem[]) => Object.fromEntries(items.map((i) => [i.id, i]));
const command = (id: string, cmd: string, cwd: string, status = 'inProgress') => ({ type: 'commandExecution', id, command: cmd, cwd, status, commandActions: [], ...(status === 'completed' ? { exitCode: 0, aggregatedOutput: 'ok' } : {}) });

describe('Codex sub-agents in the Agents tab', () => {
  it("shows a sub-agent's own steps under its spawn step, so its row says what it does now", async () => {
    const h = await codexFake();
    const spawn = await withSpawn(h);
    expect(h.rt.get<ToolItem>(spawn)).toMatchObject({ kind: 'agent', result: { agent: { background: 'running' } } });

    h.notify('item/started', { threadId: 'child', turnId: 'ct1', item: { type: 'reasoning', id: 'r1', summary: [], content: [] } });
    expect(doingNow(byId(h.rt.items), kids(h.rt.items, spawn).map((i) => i.id))).toBe('Thinking');
    h.notify('item/completed', { threadId: 'child', turnId: 'ct1', item: { type: 'reasoning', id: 'r1', summary: [], content: [] } });
    expect(kids(h.rt.items, spawn)).toHaveLength(0);

    h.notify('item/started', { threadId: 'child', turnId: 'ct1', item: command('c1', 'npm test', h.rt.meta.cwd) });
    const step = h.rt.get<ToolItem>(receiverStepId(spawn, 'child', 'ct1', 'c1'));
    expect(step).toMatchObject({ type: 'tool', kind: 'bash', status: 'running', parentId: spawn });
    const progress = progressIndex();
    const now = () => readProgress(progress(byId(h.rt.items), kids(h.rt.items, spawn).map((i) => i.id)));
    expect(now()).toMatchObject({ steps: 1, now: step!.title });
    // The parent's live line is the parent's: a sub-agent's step never names it.
    expect(h.rt.meta.activity).not.toBe(step!.title);

    h.notify('item/completed', { threadId: 'child', turnId: 'ct1', item: command('c1', 'npm test', h.rt.meta.cwd, 'completed') });
    expect(h.rt.get<ToolItem>(step!.id)?.status).toBe('done');
    expect(h.rt.items.filter((i) => i.type === 'user')).toHaveLength(1);
  });

  it('ends the steps still in flight when the sub-agent ends or its process goes', async () => {
    const h = await codexFake();
    const spawn = await withSpawn(h);
    h.notify('item/started', { threadId: 'child', turnId: 'ct1', item: command('c1', 'npm test', h.rt.meta.cwd) });
    h.notify('turn/completed', { threadId: 'child', turn: { id: 'ct1', status: 'interrupted', items: [] } });
    expect(h.rt.get<ToolItem>(receiverStepId(spawn, 'child', 'ct1', 'c1'))?.status).toBe('cancelled');

    h.notify('turn/started', { threadId: 'child', turn: { id: 'ct2', status: 'inProgress', items: [] } });
    h.notify('item/started', { threadId: 'child', turnId: 'ct2', item: command('c2', 'npm run lint', h.rt.meta.cwd) });
    expect(h.rt.get<ToolItem>(spawn)?.result?.agent?.background).toBe('running');
    h.serverDied();
    expect(h.rt.get<ToolItem>(receiverStepId(spawn, 'child', 'ct2', 'c2'))?.status).toBe('cancelled');
    expect(h.rt.get<ToolItem>(spawn)?.result?.agent?.background).toBe('stopped');
  });

  it("keeps an unknown thread's items out of the chat", async () => {
    const h = await codexFake();
    await withSpawn(h);
    const before = h.rt.items.length;
    h.notify('item/started', { threadId: 'stranger', turnId: 'x', item: command('c9', 'ls', h.rt.meta.cwd) });
    expect(h.rt.items.length).toBe(before);
  });
});

describe('Codex instructions follow the tools the thread has', () => {
  const instr = (c: { params: Record<string, unknown> }) => String(c.params.developerInstructions ?? '');
  const hasBrowserTools = (c: { params: Record<string, unknown> }) => JSON.stringify(c.params.dynamicTools ?? []).includes('browser_read');

  it('keeps the same bytes and never names tools the thread lacks after the Browser switch changes', async () => {
    const h = await codexFake();
    await h.send('look at the page');
    await until(() => h.rt.turnActive, 'the turn');
    const start = h.calls.find((c) => c.method === 'thread/start')!;
    expect(hasBrowserTools(start)).toBe(true);
    expect(instr(start)).toContain(BROWSER_HINT);
    h.notify('turn/completed', { turn: { id: 'turn1', status: 'completed', items: [] } });
    await until(() => !h.rt.turnActive, 'the end of the turn');

    // Off, then the process goes and the thread is resumed: the thread keeps its tools, so the words stay.
    await h.app.call('session.setOptions', { sessionId: h.id, options: { ...h.rt.meta.options, browserTab: false } });
    h.serverDied();
    await h.send('carry on');
    await until(() => h.calls.some((c) => c.method === 'thread/resume'), 'the resume');
    expect(instr(h.calls.find((c) => c.method === 'thread/resume')!)).toBe(instr(start));
  });

  it('a thread started without the Browser tab is not told of its tools when the switch goes on', async () => {
    const h = await codexFake({}, {}, { browserTab: false });
    await h.send('first');
    await until(() => h.rt.turnActive, 'the turn');
    const start = h.calls.find((c) => c.method === 'thread/start')!;
    expect(hasBrowserTools(start)).toBe(false);
    expect(instr(start)).not.toContain(BROWSER_HINT);
    h.notify('turn/completed', { turn: { id: 'turn1', status: 'completed', items: [] } });
    await until(() => !h.rt.turnActive, 'the end of the turn');
    await h.app.call('session.setOptions', { sessionId: h.id, options: { ...h.rt.meta.options, browserTab: true } });
    h.serverDied();
    await h.send('second');
    await until(() => h.calls.some((c) => c.method === 'thread/resume'), 'the resume');
    expect(instr(h.calls.find((c) => c.method === 'thread/resume')!)).toBe(instr(start));
  });

  it('says on the switch that a Browser tab turned on reaches Codex only in a new chat', async () => {
    const h = await codexFake({}, {}, { browserTab: false });
    await h.send('first');
    await until(() => h.rt.turnActive, 'the turn');
    expect(h.rt.meta.capState?.browserTab).toBeUndefined();
    h.notify('turn/completed', { turn: { id: 'turn1', status: 'completed', items: [] } });
    await until(() => !h.rt.turnActive, 'the end of the turn');
    await h.app.call('session.setOptions', { sessionId: h.id, options: { ...h.rt.meta.options, browserTab: true } });
    expect(h.rt.meta.capState?.browserTab).toEqual({ status: NEW_THREAD_TOOLS, tone: 'waiting' });
    // Off again: nothing to say.
    await h.app.call('session.setOptions', { sessionId: h.id, options: { ...h.rt.meta.options, browserTab: false } });
    expect(h.rt.meta.capState?.browserTab).toBeUndefined();
  });

  it('a thread started with the Browser tab says nothing on its switch', async () => {
    const h = await codexFake();
    await h.send('first');
    await until(() => h.rt.turnActive, 'the turn');
    expect(h.rt.meta.capState?.browserTab).toBeUndefined();
  });

  it('a thread that must be started again takes the tools and words of now', async () => {
    const h = await codexFake({ 'thread/resume': () => { throw new Error('no rollout found for thread th1'); } });
    await h.send('first');
    await until(() => h.rt.turnActive, 'the turn');
    h.notify('turn/completed', { turn: { id: 'turn1', status: 'completed', items: [] } });
    await until(() => !h.rt.turnActive, 'the end of the turn');
    await h.app.call('session.setOptions', { sessionId: h.id, options: { ...h.rt.meta.options, browserTab: false } });
    h.serverDied();
    await h.send('second');
    await until(() => h.calls.filter((c) => c.method === 'thread/start').length === 2, 'the new thread');
    const again = h.calls.filter((c) => c.method === 'thread/start')[1];
    expect(hasBrowserTools(again)).toBe(false);
    expect(instr(again)).not.toContain(BROWSER_HINT);
  });
});

describe('Codex account moves', () => {
  it('a big chat whose account is spent goes on from a summary on the other Codex account', async () => {
    const h = await codexFake();
    const second = (await h.app.call('account.add', { provider: 'codex', label: 'Second' })).account.id;
    await h.send('Rename the parser module');
    await until(() => h.rt.turnActive, 'the turn');
    h.notify('item/completed', { turnId: 'turn1', item: { type: 'agentMessage', id: 'a1', text: 'Renamed it to reader.' } });
    h.notify('turn/completed', { turn: { id: 'turn1', status: 'completed', items: [] } });
    await until(() => !h.rt.turnActive, 'the end of the turn');
    h.rt.update({ usage: { ...h.rt.meta.usage, contextTokens: 400_000, contextWindow: 1_000_000 } });
    // The default account's 5-hour window is used up: it can run nothing, so it cannot compact.
    const resetsAt = Math.floor(Date.now() / 1000) + 3600;
    (h.provider as unknown as { onNotification(m: string, p: unknown): void }).onNotification('account/rateLimits/updated', { rateLimits: { limitId: 'codex', primary: { usedPercent: 100, windowDurationMins: 300, resetsAt }, secondary: null } });

    const before = h.calls.length;
    await h.app.call('session.switchAccount', { sessionId: h.id, accountId: second, context: 'summary' });
    expect(h.rt.meta.accountId).toBe(second);
    expect(h.rt.meta.providerSessionId).toBeUndefined();
    // No compaction was tried on the spent account.
    expect(h.calls.slice(before).some((c) => c.method === 'thread/compact/start' || (c.method === 'turn/start' && JSON.stringify(c.params.input).includes('/compact')))).toBe(false);
    expect(h.rt.items.some((i) => i.type === 'notice' && /summary/i.test(`${i.text} ${i.detail ?? ''}`))).toBe(true);

    await h.send('Now update the imports');
    await until(() => h.calls.slice(before).some((c) => c.method === 'turn/start'), 'the first turn on the new account');
    const after = h.calls.slice(before);
    expect(after.some((c) => c.method === 'thread/resume')).toBe(false);
    expect(after.filter((c) => c.method === 'thread/start')).toHaveLength(1);
    const input = JSON.stringify(after.find((c) => c.method === 'turn/start')!.params.input);
    expect(input).toContain('Rename the parser module');
    expect(input).toContain('Now update the imports');
    expect(h.instances.length).toBeGreaterThanOrEqual(2);
  });
});

describe('Codex instant send', () => {
  it('says Starting while the app-server and thread come back, Thinking once the turn can go', async () => {
    let release!: () => void;
    let hold = false;
    const h = await codexFake({ 'thread/resume': async (params) => {
      if (hold) await new Promise<void>((r) => (release = r));
      return { thread: { id: String(params.threadId), model: 'm' }, model: 'm' };
    } });
    await h.send('first');
    await until(() => h.rt.turnActive, 'the turn');
    expect(h.rt.meta.activity).toBe('Thinking');
    h.notify('turn/completed', { turn: { id: 'turn1', status: 'completed', items: [] } });
    await until(() => !h.rt.turnActive, 'the end of the turn');

    h.serverDied();
    hold = true;
    const sending = h.send('second');
    await until(() => h.calls.some((c) => c.method === 'thread/resume'), 'the resume');
    expect(h.rt.turnActive).toBe(true);
    expect(h.rt.meta.activity).toBe('Starting');
    release();
    await sending;
    await until(() => h.calls.filter((c) => c.method === 'turn/start').length === 2, 'the second turn');
    expect(h.rt.meta.activity).toBe('Thinking');
  });
});

describe('Codex limits', () => {
  it("a view's quiet refresh reads a Codex account again and the reading carries what the usage book records", async () => {
    const resetsAt = Math.floor(Date.now() / 1000) + 7200;
    const h = await codexFake({ 'account/rateLimits/read': () => ({ rateLimits: { limitId: 'codex', primary: { usedPercent: 42, windowDurationMins: 300, resetsAt }, secondary: { usedPercent: 63, windowDurationMins: 10080, resetsAt: resetsAt + 86400 } } }) });
    const events: { limits: { id: string; percent: number }[]; meta?: unknown; accountId?: string }[] = [];
    h.app.subscribe((e) => { if (e.type === 'limits.updated' && e.provider === 'codex') events.push(e as never); });
    const limits = await h.app.call('provider.limits', { provider: 'codex', force: true, quiet: true });
    expect(h.calls.filter((c) => c.method === 'account/rateLimits/read')).toHaveLength(1);
    expect(limits.map((l) => [l.id, l.percent, l.label])).toEqual([['codex:primary', 42, '5-hour limit'], ['codex:secondary', 63, 'Weekly limit']]);
    // With meta: the usage book records it with a new reading time (services/usage.ts).
    expect(events.at(-1)).toMatchObject({ accountId: 'default', meta: { planLimits: true } });
  });
});

describe('Codex sub-agents after a restart', () => {
  it("a sub-agent resumed after its process went works again on its own row", async () => {
    const h = await codexFake();
    const spawn = await withSpawn(h);
    h.notify('turn/completed', { turn: { id: 'turn1', status: 'completed', items: [] } });
    h.serverDied();
    expect(h.rt.get<ToolItem>(spawn)?.result?.agent?.background).toBe('stopped');
    expect(h.rt.meta.background ?? 0).toBe(0);
    // The agent is told of the loss and wakes; in that turn it resumes the sub-agent.
    await until(() => h.calls.filter((c) => c.method === 'turn/start').length === 2, 'the recovery turn');
    await until(() => h.rt.turnActive, 'the recovery turn running');
    h.notify('turn/started', { threadId: 'child', turn: { id: 'ct9', status: 'inProgress', items: [] } });
    h.notify('item/started', { turnId: 'turn2', item: { type: 'collabAgentToolCall', id: 'res1', tool: 'resumeAgent', status: 'inProgress', receiverThreadIds: ['child'], prompt: null, model: null, agentsStates: {} } });
    expect(h.rt.get<ToolItem>(spawn)?.result?.agent?.background).toBe('running');
    expect(h.rt.meta.background).toBe(1);
    h.notify('item/started', { threadId: 'child', turnId: 'ct9', item: command('c1', 'npm test', h.rt.meta.cwd) });
    expect(h.rt.get<ToolItem>(receiverStepId(spawn, 'child', 'ct9', 'c1'))?.parentId).toBe(spawn);
    h.notify('turn/completed', { threadId: 'child', turn: { id: 'ct9', status: 'completed', items: [] } });
    expect(h.rt.get<ToolItem>(spawn)?.result?.agent?.background).toBe('done');
    expect(h.rt.meta.background ?? 0).toBe(0);
  });

  it('a message to a sub-agent no step knows changes nothing', async () => {
    const h = await codexFake();
    await h.send('go');
    await until(() => h.rt.turnActive, 'the turn');
    h.notify('item/completed', { turnId: 'turn1', item: { type: 'collabAgentToolCall', id: 'm1', tool: 'sendInput', status: 'completed', receiverThreadIds: ['ghost'], prompt: 'hi', model: null, agentsStates: { ghost: { status: 'running', message: null } } } });
    expect(h.rt.meta.background ?? 0).toBe(0);
  });
});
