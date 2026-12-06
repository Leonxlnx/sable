/**
 * Codex turns under Stop, an idle thread and a restarted app-server (review wave 3):
 * - #10: `/review` and `/compact` start like a message does: a Stop while their start is out waits for
 *   its answer and interrupts the real command once its id is known, never leaving it running.
 * - #11: news of the running turn's own work makes an idle probe out now moot; when the store keeps
 *   saying the turn runs, the turn stays open and says it is not known how it ended, the queue held,
 *   until its real end comes (honoured) or the person stops it.
 * - #13: reloads of the thread after an app-server restart are one at a time and shared; one no longer
 *   wanted commits nothing and leaves no thread subscribed.
 * A fake app-server only: no real agent turns.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { STEER_FIRST_BLOCK, agentMessage, type NoticeItem, type ToolItem } from '@shared/protocol';
import { App } from '../server/app';
import { CodexProvider } from '../server/providers/codex';
import { READ } from '../server/core/session-file';
import { Store } from '../server/core/store';
import { isLight } from '../server/core/trim';
import { CodexRpc } from '../server/providers/codex-rpc';

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));
async function until(pred: () => boolean, what: string, ms = 4000) {
  const start = Date.now();
  while (!pred()) {
    if (Date.now() - start > ms) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 2));
  }
}
function gate<T = unknown>() {
  let open!: (v: T) => void;
  const shut = new Promise<T>((r) => (open = r));
  return { wait: () => shut, open };
}

type Answers = Partial<Record<string, (params: Record<string, unknown>, n: number) => unknown>>;

async function codexFake(answers: Answers = {}) {
  const home = mkdtempSync(path.join(tmpdir(), 'sable-codex-w3-'));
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
      if (method === 'review/start') return { turn: { id: `rev${n}` } };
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
        return p;
      },
    ],
    quiet: true,
  });
  cleanups.push(() => app.dispose());
  const snap = await app.call('session.create', { provider: 'codex', cwd, mode: 'default', model: 'm' });
  const id = snap.session.id;
  const rt = app.runtime(id);
  const notify = (method: string, p: Record<string, unknown>) => (provider as unknown as { onNotification(m: string, p: unknown): void }).onNotification(method, { threadId: 'th1', ...p });
  const status = (type: 'idle' | 'active', threadId = 'th1') => notify('thread/status/changed', { threadId, status: type === 'active' ? { type, activeFlags: [] } : { type } });
  const started = (turn: string, threadId = 'th1') => notify('turn/started', { threadId, turn: { id: turn, status: 'inProgress', items: [] } });
  const complete = (turn: string, s = 'completed', threadId = 'th1') => notify('turn/completed', { threadId, turn: { id: turn, status: s, items: [] } });
  const count = (method: string) => calls.filter((c) => c.method === method).length;
  const serverDied = () => {
    currentRpc.alive = false;
    currentRpc.onExit!({ code: 1, signal: null, stderr: 'test process exited' });
  };
  const session = () => [...provider.sessions.values()][0] as unknown as Record<string, unknown>;
  return {
    app,
    id,
    rt,
    calls,
    notify,
    status,
    started,
    complete,
    count,
    serverDied,
    processes: () => starts.mock.calls.length,
    session,
    provider,
    send: (text: string) => app.call('session.send', { sessionId: id, text }),
    stop: () => app.call('session.interrupt', { sessionId: id }),
    interrupted: (turnId: string) => calls.some((c) => c.method === 'turn/interrupt' && c.params.turnId === turnId),
  };
}

describe('Codex native process exit', () => {
  async function withReceiver(answers?: Answers) {
    const h = await codexFake(answers);
    await h.send('split the work');
    h.notify('item/completed', { turnId: 'turn1', item: { type: 'collabAgentToolCall', id: 'spawn1', tool: 'spawnAgent', status: 'completed',
      receiverThreadIds: ['child'], prompt: 'Check formatting', agentsStates: { child: { status: 'running' } } } });
    h.started('child-turn', 'child');
    h.complete('turn1');
    expect(h.rt.meta.background).toBe(1);
    return h;
  }

  it('cuts an open turn once and settles its running tool', async () => {
    const h = await codexFake();
    await h.send('run tests');
    h.notify('item/started', { turnId: 'turn1', item: { id: 'shell', type: 'commandExecution', command: 'test', cwd: h.rt.meta.cwd, status: 'inProgress' } });
    h.serverDied();
    await tick();
    expect(h.rt.get<ToolItem>('turn1:shell')?.status).toBe('cancelled');
    expect(h.rt.items.filter(i => i.type === 'notice' && i.early)).toMatchObject([{ text: 'Ended early', early: 'died', detail: expect.stringContaining('test process exited') }]);
    expect(h.rt.items.filter(i => i.type === 'turn')).toHaveLength(0);
    expect(h.rt.turnActive).toBe(false);
    expect(h.processes()).toBe(1);
  });

  it('resumes the thread for a lost receiver and holds a second crash within two minutes', async () => {
    const h = await withReceiver();
    h.serverDied();
    expect(h.rt.get<ToolItem>('turn1:spawn1')?.result?.agent?.background).toBe('stopped');
    expect(h.rt.meta.background ?? 0).toBe(0);
    await until(() => h.count('turn/start') === 2, 'recovery prompt');
    expect(h.processes()).toBe(2);
    expect(h.calls.filter(c => c.method === 'thread/resume')).toMatchObject([{ params: { threadId: 'th1' } }]);
    expect(JSON.stringify(h.calls.filter(c => c.method === 'turn/start')[1].params.input)).toContain('spawn1');
    expect(h.rt.items.filter(i => i.type === 'user')).toHaveLength(1);
    expect(h.rt.items.filter(i => i.type === 'notice' && i.early)).toHaveLength(0);
    const notices = () => h.rt.items.filter((i): i is NoticeItem => i.type === 'notice' && !!i.detail?.includes('spawn1'));
    expect(notices()).toMatchObject([{ text: expect.stringContaining('The agent was told'), detail: expect.stringContaining('Check formatting') }]);
    h.notify('item/completed', { turnId: 'turn2', item: { type: 'collabAgentToolCall', id: 'spawn2', tool: 'spawnAgent', status: 'completed',
      receiverThreadIds: ['child2'], prompt: 'Check again', agentsStates: { child2: { status: 'running' } } } });
    h.serverDied();
    await tick();
    expect(h.rt.meta.lossWake?.blocked).toEqual(expect.any(Number));
    expect(h.rt.pendingLost().names.join()).toContain('spawn2');
    expect(h.rt.items.filter(i => i.type === 'notice' && i.early)).toHaveLength(1);
    expect(h.processes()).toBe(2);
    expect(h.count('turn/start')).toBe(2);
  });

  it('cuts the recovery turn if the replacement dies during thread/resume', async () => {
    const reply = gate();
    const h = await withReceiver({ 'thread/resume': async () => { await reply.wait(); throw new Error('Codex exited'); } });
    h.serverDied();
    try {
      await until(() => h.count('thread/resume') === 1, 'resume before a second exit');
      h.serverDied();
    } finally { reply.open(undefined); }
    await tick();
    expect(h.rt.turnActive).toBe(false);
    expect(h.rt.meta.lossWake?.blocked).toEqual(expect.any(Number));
    expect(h.rt.pendingLost().count).toBe(1);
    expect(h.count('turn/start')).toBe(1);
    expect(h.rt.items.filter(i => i.type === 'notice' && i.early)).toMatchObject([{ early: 'died' }]);
    expect(h.rt.items.some(i => i.type === 'notice' && i.text.includes('The agent was told'))).toBe(false);
  });

  it('sends the loss once when a personal steer overlaps the recovery receipt', async () => {
    const reply = gate();
    const h = await withReceiver({ 'turn/start': async (_p, n) => {
      if (n === 2) await reply.wait();
      return { turn: { id: `turn${n}` } };
    } });
    h.serverDied();
    await until(() => h.count('turn/start') === 2, 'recovery RPC');
    const steering = h.app.call('session.send', { sessionId: h.id, text: 'Also check the imports', steer: true });
    try {
      await until(() => h.rt.items.some(i => i.type === 'user' && i.text === 'Also check the imports'), 'personal steer');
      await tick();
    } finally { reply.open(undefined); }
    await steering;
    expect(h.calls.filter(c => c.method === 'turn/steer')).toHaveLength(1);
    const inputs = h.calls.filter(c => c.method === 'turn/steer' || c.method === 'turn/start');
    expect(inputs.filter(c => JSON.stringify(c.params.input).includes('spawn1'))).toHaveLength(1);
    expect(h.rt.pendingLost().count).toBe(0);
  });

  it('releases the loss and ends the recovery turn if thread/resume is refused', async () => {
    const h = await withReceiver({ 'thread/resume': async (p, n) => {
      if (n === 1) throw new Error('resume refused');
      return { thread: { id: p.threadId, model: 'm' }, model: 'm' };
    } });
    h.serverDied();
    await until(() => h.count('thread/resume') === 1 && !h.rt.turnActive, 'refused recovery resume');
    expect(h.rt.items.filter(i => i.type === 'notice' && i.detail?.includes('spawn1'))).toMatchObject([
      { text: expect.stringContaining("hasn't confirmed") },
    ]);
    expect(h.rt.pendingLost().count).toBe(1);
    await h.send('try again');
    expect(JSON.stringify(h.calls.filter(c => c.method === 'turn/start').at(-1)?.params.input)).toContain('spawn1');
    expect(h.rt.pendingLost().count).toBe(0);
  });

  it('keeps the receiver loss for the next personal message after Stop', async () => {
    const h = await withReceiver();
    const watcher = h.rt.add<ToolItem>({ type: 'tool', kind: 'bash', name: 'Bash', title: 'Watch tests', status: 'done', detail: {} });
    h.rt.taskStarted(watcher.id, { id: 'watch-tests', kind: 'monitor' });
    await h.stop();
    h.serverDied();
    await tick();
    expect(h.processes()).toBe(1);
    expect(h.rt.items.filter(i => i.type === 'notice' && i.detail?.includes('spawn1'))).toHaveLength(1);
    expect(h.rt.get<ToolItem>(watcher.id)?.task).toMatchObject({ state: 'lost', why: 'process' });
    expect(h.rt.pendingLost().count).toBe(2);
    await h.send('carry on');
    expect(JSON.stringify(h.calls.filter(c => c.method === 'turn/start').at(-1)?.params.input)).toContain('spawn1');
    expect(JSON.stringify(h.calls.filter(c => c.method === 'turn/start').at(-1)?.params.input)).toContain('watch-tests');
    expect(h.rt.pendingLost().count).toBe(0);
  });

  it('remembers a receiver whose turn started before a spawn with no state report', async () => {
    const h = await codexFake();
    await h.send('split the work');
    h.started('early-turn', 'child');
    h.notify('item/completed', { turnId: 'turn1', item: { type: 'collabAgentToolCall', id: 'early-spawn', tool: 'spawnAgent', status: 'completed',
      receiverThreadIds: ['child'], prompt: 'Review names', agentsStates: {} } });
    h.complete('turn1');
    h.serverDied();
    await until(() => h.count('turn/start') === 2, 'wake for early receiver');
    expect(JSON.stringify(h.calls.filter(c => c.method === 'turn/start')[1].params.input)).toContain('Review names');
    expect(h.rt.get<ToolItem>('turn1:early-spawn')?.result?.agent?.background).toBe('stopped');
  });

  it('cancels a pending receiver wake when the chat closes', async () => {
    const h = await withReceiver();
    h.serverDied();
    await h.app.call('session.close', { sessionId: h.id });
    await tick();
    expect(h.rt.handle).toBeUndefined();
    expect(h.count('turn/start')).toBe(1);
    expect(h.processes()).toBe(1);
  });
});

it.each([false, true])('restores the queued instruction once when quit interrupts turn/start (native receipt %s)', async received => {
  const reply = gate();
  const h = await codexFake({ 'turn/start': async () => { await reply.wait(); return { turn: { id: 'turn1' } }; } });
  const entry = h.rt.enqueue('Only explain the change');
  const sending = h.app.call('queue.sendNow', { sessionId: h.id, id: entry.id });
  try {
    await until(() => h.count('turn/start') === 1, 'pending turn/start');
    if (received) {
      h.started('turn1');
      h.notify('item/started', { turnId: 'turn1', item: { type: 'userMessage', id: 'written', content: h.calls.find(c => c.method === 'turn/start')!.params.input } });
    } else expect(h.rt.get(entry.id)).toMatchObject({ state: 'queued' });
    let saved!: () => void;
    const durable = new Promise<void>(resolve => { saved = resolve; });
    const quitting = h.app.dispose(saved);
    await durable;
    const restored = new App({ home: h.app.store.dir, userHome: h.app.store.dir, providers: [() => h.provider], quiet: true });
    try {
      const snap = await restored.call('session.snapshot', { sessionId: h.id });
      if (received) {
        expect(snap.queue).toEqual([]);
        expect(snap.items.filter(i => i.type === 'user' && i.text === entry.text)).toMatchObject([{ id: entry.id, state: 'sent' }]);
      } else {
        expect(snap.queue.filter(q => q.text === entry.text)).toMatchObject([{ id: entry.id, resend: true }]);
        expect(snap.items.some(i => i.id === entry.id)).toBe(false);
      }
      expect(h.count('turn/start')).toBe(1);
    } finally {
      reply.open(undefined);
      await quitting;
      await restored.dispose();
    }
  } finally { reply.open(undefined); await sending; }
});

it('attributes a limit before output to the accepted corrective steer', async () => {
  const h = await codexFake();
  await h.send('Change the files');
  h.started('turn1');
  await h.app.call('session.send', { sessionId: h.id, text: 'Only explain the change', steer: true });
  const correction = h.rt.items.find(i => i.type === 'user' && i.text === 'Only explain the change')!;
  expect(h.count('turn/steer')).toBe(1);
  h.notify('error', { turnId: 'turn1', willRetry: false, error: { message: 'Usage limit reached', codexErrorInfo: 'usageLimitExceeded' } });
  expect(h.rt.items.findLast((i): i is NoticeItem => i.type === 'notice' && !!i.limit)?.limit?.userItemId).toBe(correction.id);
});

it("never steers an agent's message: it waits behind the running turn, the person's steer keeps its note", async () => {
  const h = await codexFake();
  await h.send('Change the files');
  h.started('turn1');
  await h.app.call('session.send', { sessionId: h.id, text: 'Only explain the change', steer: true });
  await h.app.call('session.send', { sessionId: h.id, text: agentMessage('Main', 'Also check the imports.'), steer: true });
  const steers = h.calls.filter((c) => c.method === 'turn/steer').map((c) => JSON.stringify(c.params.input));
  expect(steers).toHaveLength(1);
  expect(steers[0]).toContain(JSON.stringify(STEER_FIRST_BLOCK));
  expect(h.rt.queue.map((q) => q.text)).toEqual([agentMessage('Main', 'Also check the imports.')]);
});

describe('#10: a command start is tracked like a message', () => {
  it('a /review stopped while review/start is out is interrupted on the server once its id comes', async () => {
    const g = gate();
    const h = await codexFake({ 'review/start': async () => (await g.wait(), { turn: { id: 'rev1' } }) });
    void h.send('/review');
    await until(() => h.count('review/start') === 1, 'review/start');
    const stopping = h.stop();
    await tick();
    g.open(undefined);
    await stopping;
    expect(h.interrupted('rev1')).toBe(true);
    // Its own end (interrupted) closes it; the next message is a turn of its own.
    h.complete('rev1', 'interrupted');
    expect(h.rt.turnActive).toBe(false);
    await h.send('next');
    await until(() => h.count('turn/start') === 1, 'turn/start');
    h.started('turn1');
    h.complete('turn1');
    expect(h.rt.turnActive).toBe(false);
  });

  it('a /compact stopped while its start is out: the turn it then starts is interrupted, not shown as a new one', async () => {
    const g = gate();
    const h = await codexFake({ 'thread/compact/start': async () => (await g.wait(), {}) });
    void h.send('/compact');
    await until(() => h.count('thread/compact/start') === 1, 'thread/compact/start');
    const stopping = h.stop();
    await tick();
    g.open(undefined);
    await stopping;
    expect(h.rt.turnActive).toBe(false);
    // The compaction's turn shows itself after the stop: it is stopped too, and the chat stays idle.
    h.started('cmp1');
    await tick();
    expect(h.interrupted('cmp1')).toBe(true);
    expect(h.rt.turnActive).toBe(false);
    // Codex ends it (a start never goes while it may still run: review wave 6, #12).
    h.complete('cmp1', 'interrupted');
    // The person's next message is its own turn, with its own id.
    await h.send('next');
    await until(() => h.count('turn/start') === 1, 'turn/start');
    h.started('turn1');
    h.complete('turn1');
    expect(h.rt.turnActive).toBe(false);
  });
});

describe('#11: an idle thread whose turn is still at work', () => {
  it("news of the turn's own work makes an idle probe out now moot", async () => {
    const g = gate();
    const h = await codexFake({ 'thread/turns/list': async () => (await g.wait(), { data: [{ id: 'turn1', status: 'completed', items: [] }] }) });
    await h.send('first');
    await tick();
    h.started('turn1');
    h.status('idle');
    await until(() => h.count('thread/turns/list') === 1, 'the idle probe', 3000);
    // The turn goes on writing while the probe is out.
    h.notify('item/agentMessage/delta', { turnId: 'turn1', itemId: 'msg1', delta: 'Still ' });
    g.open(undefined);
    await tick(50);
    expect(h.rt.turnActive).toBe(true);
    h.complete('turn1');
    expect(h.rt.turnActive).toBe(false);
  });

  it('a store that keeps saying "running" leaves the turn open and unsure, the queue held, until its real end comes', async () => {
    const h = await codexFake({ 'thread/turns/list': () => ({ data: [{ id: 'turn1', status: 'inProgress', items: [] }] }) });
    await h.send('first');
    await tick();
    h.started('turn1');
    h.session().idleRecheckMs = [20, 20];
    await h.send('second');
    h.status('idle');
    await until(() => h.count('thread/turns/list') === 3, 'the rechecks', 3000);
    await tick(60);
    // Not ended by guess: open, saying it is not known, nothing queued sent.
    expect(h.rt.turnActive).toBe(true);
    expect(h.rt.items.some((i) => i.type === 'notice' && /not said how this turn ended/.test((i as NoticeItem).text))).toBe(true);
    expect(h.rt.queue.map((q) => q.text)).toEqual(['second']);
    expect(h.count('turn/start')).toBe(1);
    // Its real end comes after all: honoured, and the queue goes on.
    h.complete('turn1');
    expect(h.rt.turnActive).toBe(false);
    await until(() => h.count('turn/start') === 2, 'the queued message sent');
  });

  it('the person can stop a turn left unsure', async () => {
    const h = await codexFake({ 'thread/turns/list': () => ({ data: [{ id: 'turn1', status: 'inProgress', items: [] }] }) });
    await h.send('first');
    await tick();
    h.started('turn1');
    h.session().idleRecheckMs = [20];
    h.status('idle');
    await until(() => h.count('thread/turns/list') === 2, 'the rechecks', 3000);
    await tick(40);
    expect(h.rt.turnActive).toBe(true);
    await h.stop();
    expect(h.interrupted('turn1')).toBe(true);
    h.complete('turn1', 'interrupted');
    expect(h.rt.turnActive).toBe(false);
  });
});

describe('#13: reloads after an app-server restart', () => {
  it('a stopped message and the next one share one reload; the next one ends on its own thread', async () => {
    const g = gate();
    const h = await codexFake({ 'thread/resume': async () => (await g.wait(), Promise.reject(new Error('no rollout found for thread id th1'))) });
    await h.send('first');
    await tick();
    h.complete('turn1');
    await tick();
    h.serverDied();
    void h.send('A').catch(() => {});
    await until(() => h.count('thread/resume') === 1, 'thread/resume');
    await h.stop();
    expect(h.rt.turnActive).toBe(false);
    void h.send('B').catch(() => {});
    await tick();
    g.open(undefined);
    await until(() => h.count('turn/start') === 2, "B's turn/start");
    await tick();
    // One reload, one new thread, and B's turn on it.
    expect(h.count('thread/start')).toBe(2);
    const thread = h.calls.filter((c) => c.method === 'turn/start').at(-1)!.params.threadId as string;
    expect(thread).toBe('th2');
    h.complete('turn2', 'completed', thread);
    expect(h.rt.turnActive).toBe(false);
  });

  it('a reload whose session closed meanwhile commits nothing and leaves its new thread unsubscribed', async () => {
    const g = gate();
    const h = await codexFake({ 'thread/resume': async () => (await g.wait(), Promise.reject(new Error('no rollout found for thread id th1'))) });
    await h.send('first');
    await tick();
    h.complete('turn1');
    await tick();
    h.serverDied();
    void h.send('A').catch(() => {});
    await until(() => h.count('thread/resume') === 1, 'thread/resume');
    await h.rt.handle!.close();
    g.open(undefined);
    await until(() => h.count('thread/start') === 2, 'the replacement thread');
    await tick(30);
    expect(h.calls.some((c) => c.method === 'thread/unsubscribe' && c.params.threadId === 'th2')).toBe(true);
    expect(h.provider.sessions.has('th2')).toBe(false);
    expect(h.count('turn/start')).toBe(1);
  });
});

it('accepts an empty patchUpdated diff over a settled indexed edit', async () => {
  const h = await codexFake();
  await h.send('edit a');
  const edit: ToolItem = { type: 'tool', id: 'turn1:e', ts: 1, name: 'Edit', kind: 'edit', title: 'Edit', status: 'done', detail: { path: 'a' },
    result: { diff: [{ path: 'a', status: 'modified', additions: 1, deletions: 0, hunks: [{ oldStart: 0, oldLines: 0, newStart: 1, newLines: 1, lines: ['+old'] }] }] } };
  const rows = [edit, ...Array.from({ length: 4 }, (_, ts) => ({ id: 'end'+ts, ts, type: 'turn', durationMs: 1 }))];
  writeFileSync(path.join(h.app.store.dir, 'sessions', h.id + '.json'), '{"gen":1,"items":[\n' + rows.map(i => JSON.stringify(i)).join(',\n') + '\n],"todos":[]}');
  const threshold = READ.inWorkerAbove;
  READ.inWorkerAbove = 1;
  try {
    h.rt.load((await h.app.store.loadSessionAsync(h.id)).items);
    expect(isLight(h.rt.get(edit.id)!)).toBe(true);
    h.notify('item/fileChange/patchUpdated', { turnId: 'turn1', itemId: 'e', changes: [{ path: 'a', kind: { type: 'update' }, diff: '' }] });
    const replacement = [{ additions: 0, deletions: 0, hunks: [] }];
    expect(h.rt.get<ToolItem>(edit.id)?.result?.diff).toMatchObject(replacement);
    await h.app.store.flush();
    const reopened = new Store(h.app.store.dir);
    const data = await reopened.loadSessionAsync(h.id);
    const saved = data.items.find(item => item.id === edit.id)!;
    expect((reopened.wholeItem(h.id, saved) as ToolItem).result?.diff).toMatchObject(replacement);
  } finally { READ.inWorkerAbove = threshold; }
});

it('reports an unavailable native fork before creating a chat', async () => {
  const h = await codexFake({ 'thread/fork': () => ({}) });
  await h.send('keep this conversation');
  const answer = h.rt.add({ type: 'text', id: 'turn1:reply', text: 'Done', streaming: false });
  h.complete('turn1');
  const before = [...h.app.sessions.keys()];
  await expect(h.app.call('session.fork', { sessionId: h.id, itemId: answer.id })).rejects.toThrow(/summary/);
  expect(h.count('thread/fork')).toBe(1);
  expect([...h.app.sessions.keys()]).toEqual(before);
});
