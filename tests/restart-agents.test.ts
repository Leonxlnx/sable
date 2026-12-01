/**
 * Sub-agents across a restart of Sable (brief K, 1 Dec): a chat whose agent had three sub-agents
 * working when Sable went down. After the restart nothing of them runs (they died with the old agent
 * process), the agent is told so with the person's next message, and the sub-agents it then resumes
 * (SendMessage to the old ids) or launches again show as working in the Agents tab and in
 * `SessionMeta.background`. A fake SDK message stream: no real agent turns.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, type NoticeItem, type SessionMeta, type TimelineItem, type ToolItem, type UserItem } from '@shared/protocol';
import { importedSteerText, stripWrappers, userText } from '@shared/synthetic';
import { App } from '../server/app';
import { DemoProvider } from '../server/providers/demo';
import { SessionRuntime } from '../server/core/runtime';
import { ClaudeProvider } from '../server/providers/claude';
import type { ProviderContext, ProviderSession } from '../server/providers/types';
import { agentIndex, liveKey, overview } from '../src/features/rail/agents-model';

type Obj = Record<string, unknown>;
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

const result = (uuids?: string[]) => ({ type: 'result', subtype: 'success', is_error: false, duration_ms: 10, usage: {}, total_cost_usd: 0, ...(uuids ? { user_message_uuids: uuids, user_message_uuid: uuids.at(-1) } : {}) });

/** The Claude Code adapter on `rt`, with a stand-in process that records what is pushed. */
async function adapter(rt: SessionRuntime) {
  const p = new ClaudeProvider({ emit: () => {}, log: () => {}, settings: () => DEFAULT_SETTINGS });
  p.seen.names = false;
  const anyP = p as unknown as Obj;
  anyP.caps = async () => ({ models: [{ id: 'm', name: 'M', isDefault: true }], modes: [], commands: [], skills: [], agents: [], mcpServers: [], tools: [], features: { steer: true } });
  anyP.readLimits = async () => [];
  const session = (await p.open(rt, {})) as unknown as Obj & ProviderSession;
  const pushed: { uuid: string; message?: { content?: unknown } }[] = [];
  session.ensure = function (this: Obj) {
    this.q ??= { interrupt: async () => undefined, close: () => {}, stopTask: async () => {} };
    this.input ??= { push: (m: { uuid: string }) => pushed.push(m), end: () => {} };
    return this.q;
  };
  cleanups.push(() => session.close());
  const message = (m: Obj) => (session.onMessage as (m: unknown) => void).call(session, { session_id: 'cc1', ...m });
  const system = (m: Obj) => message({ type: 'system', uuid: `sys-${Math.random()}`, ...m });
  const call = (id: string, name: string, input: Obj) =>
    message({ type: 'assistant', uuid: `a-${id}`, parent_tool_use_id: null, message: { id: `msg-${id}`, role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } });
  const done = (id: string, structured: unknown, content = 'ok') =>
    message({ type: 'user', uuid: `u-${id}`, parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content }] }, tool_use_result: structured });
  const send = async (text: string) => {
    const item = rt.add<UserItem>({ type: 'user', text, state: 'sent' });
    await session.send(item);
    const uuid = pushed.at(-1)!.uuid;
    message({ type: 'user', isReplay: true, uuid, parent_tool_use_id: null, message: { role: 'user', content: text } });
    return { item, uuid };
  };
  /** The process's live background tasks (Claude Code's level: every one, each time). */
  const level: Obj[] = [];
  const live = (task: Obj) => {
    level.push(task);
    system({ subtype: 'background_tasks_changed', tasks: [...level] });
  };
  /** A builder launched in the background with the Agent tool, as Claude Code says it. */
  const launch = (n: number, run = '01') => {
    const id = `toolu_build${n}-${run}`;
    const task = `agent${n}${run === '01' ? '' : `-${run}`}`;
    call(id, 'Agent', { description: `Build part ${n}`, prompt: 'build it', subagent_type: 'builder', run_in_background: true });
    live({ task_id: task, run_id: run, task_type: 'local_agent', description: `Build part ${n}` });
    system({ subtype: 'task_started', task_id: task, run_id: run, tool_use_id: id, task_type: 'local_agent', description: `Build part ${n}`, is_backgrounded: true });
    done(id, { status: 'async_launched', agentId: task }, 'Async agent launched successfully.');
    return id;
  };
  return { p, session, pushed, message, system, call, done, send, launch, live };
}

function chat(): SessionRuntime {
  const now = Date.now();
  const meta: SessionMeta = { id: 's1', provider: 'claude', cwd: process.cwd(), title: 't', titleSource: 'auto', model: 'm', mode: 'default', status: 'idle', createdAt: now, updatedAt: now, usage: { inputTokens: 0, outputTokens: 0, turns: 0 } };
  return new SessionRuntime(meta, () => {}, () => {});
}

/** The Agents tab's working rows, as the window computes them. */
function working(rt: SessionRuntime) {
  const items = Object.fromEntries(rt.items.map(i => [i.id, i])) as Record<string, TimelineItem>;
  const roots = rt.items.filter(i => !i.parentId).map(i => i.id);
  const children: Record<string, string[]> = {};
  for (const i of rt.items) if (i.parentId) (children[i.parentId] ??= []).push(i.id);
  const ids = agentIndex()({ items, roots, children });
  return overview(ids, liveKey(items, ids), items, [], roots).working;
}

/** Sable went down with three builders working and a command running; the chat is read again by a new bridge. */
async function restarted() {
  const before = chat();
  const old = await adapter(before);
  const first = await old.send('Build the three parts in the background.');
  const builders = [1, 2, 3].map(n => old.launch(n));
  old.call('toolu_srv', 'Bash', { command: 'node watch.js', description: 'Watch the build', run_in_background: true });
  old.done('toolu_srv', { stdout: '', stderr: '', interrupted: false, backgroundTaskId: 'srv' }, 'Command running in background with ID: srv');
  old.live({ task_id: 'srv', task_type: 'local_bash', description: 'Watch the build' });
  old.system({ subtype: 'task_started', task_id: 'srv', tool_use_id: 'toolu_srv', task_type: 'local_bash', is_backgrounded: true, description: 'Watch the build' });
  old.message(result([first.uuid]));
  expect(before.meta.background).toBe(3);
  expect(working(before)).toEqual(builders);
  // The new bridge reads the saved chat (server/app.ts loadInto: loadRestored, then the settle).
  const rt = chat();
  rt.loadRestored(structuredClone(before.items));
  rt.settle('cancelled', { endUnknown: true });
  const h = await adapter(rt);
  return { rt, h, builders };
}

describe('sub-agents across a restart of Sable', () => {
  it('nothing works after the restart, and the agent is told every sub-agent and command that died', async () => {
    const { rt } = await restarted();
    expect(rt.meta.background).toBe(0);
    expect(rt.meta.commands).toBe(0);
    expect(working(rt)).toEqual([]);
    const lost = rt.pendingLost();
    expect(lost.count).toBe(4);
    for (const n of [1, 2, 3]) expect(lost.names.join('\n')).toContain(`Build part ${n}`);
    expect(lost.names.join('\n')).toContain('Watch the build');
  });

  it('a builder resumed with SendMessage to its old id works again, in the tab and the count', async () => {
    const { rt, h, builders } = await restarted();
    const next = await h.send('carry on');
    h.call('toolu_msg1', 'SendMessage', { to: 'agent1', message: 'Carry on with part 1', summary: 'Resume part 1' });
    h.live({ task_id: 'agent1', run_id: '02', task_type: 'local_agent', description: 'Build part 1' });
    h.system({ subtype: 'task_started', task_id: 'agent1', run_id: '02', tool_use_id: 'toolu_msg1', task_type: 'local_agent', description: 'Build part 1', is_backgrounded: true });
    h.done('toolu_msg1', { success: true, message: 'Resuming agent agent1', resumedAgentId: 'agent1', revivedAgentId: 'agent1' }, 'Resuming agent agent1');
    h.message(result([next.uuid]));
    expect(working(rt)).toEqual([builders[0]]);
    expect(rt.meta.background).toBe(1);
  });

  it('a builder Claude Code resumes as an in-process teammate (a task id of its own) works on its own row, and stops with its end', async () => {
    const { rt, h, builders } = await restarted();
    const next = await h.send('carry on');
    h.call('toolu_msg2', 'SendMessage', { to: 'agent2', message: 'Carry on with part 2', summary: 'Resume part 2' });
    const task = { task_id: 'tm2', task_type: 'in_process_teammate', description: 'Carry on with part 2' };
    h.live(task);
    h.system({ ...task, subtype: 'task_started', tool_use_id: 'toolu_msg2' });
    h.done('toolu_msg2', { success: true, message: 'Teammate "agent2" was not running; resumed it as an in-process teammate with 12 prior messages and your message as its next prompt.' });
    h.message(result([next.uuid]));
    expect(working(rt)).toEqual([builders[1]]);
    expect(rt.meta.background).toBe(1);
    expect(rt.items.filter(i => i.type === 'tool' && i.name === 'local_agent')).toEqual([]);
    h.system({ ...task, subtype: 'task_notification', status: 'completed', summary: 'Part 2 built' });
    expect(working(rt)).toEqual([]);
    expect(rt.meta.background).toBe(0);
  });

  it('a builder revived for another agent (its result names it only as revived) works again', async () => {
    const { rt, h, builders } = await restarted();
    const next = await h.send('carry on');
    h.call('toolu_msg3', 'SendMessage', { to: 'agent3', message: 'Carry on with part 3' });
    h.done('toolu_msg3', { success: true, message: 'Resuming agent agent3', revivedAgentId: 'agent3' });
    h.message(result([next.uuid]));
    expect(working(rt)).toEqual([builders[2]]);
    expect(rt.meta.background).toBe(1);
  });

  it('a level that names a teammate before its start stands in, then gives way to the row of the builder', async () => {
    const { rt, h, builders } = await restarted();
    const next = await h.send('carry on');
    h.call('toolu_msg1', 'SendMessage', { to: 'agent1', message: 'Carry on with part 1' });
    const task = { task_id: 'tm1', task_type: 'in_process_teammate', description: 'Carry on with part 1' };
    h.live(task);
    expect(rt.meta.background).toBe(1);
    h.system({ ...task, subtype: 'task_started', tool_use_id: 'toolu_msg1' });
    h.message(result([next.uuid]));
    expect(working(rt)).toEqual([builders[0]]);
    expect(rt.items.filter(i => i.type === 'tool' && i.name === 'local_agent')).toEqual([]);
    expect(rt.meta.background).toBe(1);
  });

  it('a builder launched again works, in the tab and the count', async () => {
    const { rt, h } = await restarted();
    const next = await h.send('carry on');
    const again = h.launch(2, '02');
    h.message(result([next.uuid]));
    expect(working(rt)).toEqual([again]);
    expect(rt.meta.background).toBe(1);
  });
});

// ───────────────────── the bridge: the line, and the note with the next message ─────────────────────

class SentDemo extends DemoProvider {
  constructor(ctx: ProviderContext, private sent: string[]) {
    super(ctx, { speed: 0 });
  }
  override async open(rt: SessionRuntime, opts: { loadTranscript?: boolean }): Promise<ProviderSession> {
    const s = await super.open(rt, opts);
    const send = s.send.bind(s);
    s.send = async (item, o) => {
      this.sent.push(item.text);
      return send(item, o);
    };
    return s;
  }
}

const temps: string[] = [];
const apps: App[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.dispose().catch(() => {});
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});
const temp = (name: string) => {
  const dir = mkdtempSync(path.join(tmpdir(), name));
  temps.push(dir);
  return dir;
};
async function until(pred: () => boolean, what: string, ms = 5000) {
  const t0 = Date.now();
  while (!pred()) {
    if (Date.now() - t0 > ms) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 5));
  }
}
function bridge(home = temp('sable-restart-agents-')) {
  const sent: string[] = [];
  const app = new App({ home, providers: [(cx) => new SentDemo(cx, sent)], quiet: true, userHome: temp('sable-restart-user-') });
  apps.push(app);
  return { app, home, sent };
}

describe('the bridge after a restart of Sable', { timeout: 20_000 }, () => {
  it('says the sub-agents stopped with the command, and tells the agent they are not running with the next message', async () => {
    const first = bridge();
    const snap = await first.app.call('session.create', { provider: 'demo', cwd: path.join(first.home, 'p'), mode: 'bypassPermissions' });
    const rt = first.app.runtime(snap.session.id);
    await first.app.call('session.send', { sessionId: rt.id, text: 'hi' });
    await until(() => rt.meta.status === 'idle' && rt.items.some((i) => i.type === 'text'), 'first answer');
    for (const n of [1, 2, 3]) {
      rt.add<ToolItem>({ type: 'tool', name: 'Agent', kind: 'agent', title: `Build part ${n}`, status: 'done', detail: { description: `Build part ${n}`, subagent: 'builder', background: true },
        result: { agent: { taskId: `agent${n}`, background: 'running' } } } as Omit<ToolItem, 'id' | 'ts'>);
    }
    const cmd = rt.add<ToolItem>({ type: 'tool', name: 'Bash', kind: 'bash', title: 'Watch the build', status: 'done', detail: { command: 'node watch.js', description: 'Watch the build', background: true } } as Omit<ToolItem, 'id' | 'ts'>);
    rt.taskStarted(cmd.id, { id: 'srv', kind: 'command' });
    expect(rt.meta.background).toBe(3);
    await first.app.dispose();
    apps.splice(apps.indexOf(first.app), 1);

    const next = bridge(first.home);
    await next.app.call('session.snapshot', { sessionId: rt.id });
    const again = next.app.runtime(rt.id);
    expect(again.meta.background).toBe(0);
    expect(working(again)).toEqual([]);
    const line = again.items.filter((i): i is NoticeItem => i.type === 'notice').at(-1)!;
    expect(line.text).toBe('3 sub-agents stopped and 1 background command was lost when Sable closed');
    expect(line.detail).toBe('Build part 1\nBuild part 2\nBuild part 3\nWatch the build');

    await next.app.call('session.send', { sessionId: rt.id, text: 'carry on' });
    await until(() => next.sent.length === 1, 'the message');
    const text = next.sent[0];
    expect(text).toContain('Sable lost track of these background tasks when the agent process that ran them went away: "Watch the build" (command, task srv).');
    expect(text).toContain('These sub-agents stopped when the agent process that ran them went away and are not running now: "Build part 1" (builder, call ');
    expect(text.slice(0, text.indexOf('They may have ended'))).not.toContain('Build part');
    expect(stripWrappers(text)).toBe('carry on');
    expect(importedSteerText(text)).toBe('carry on');
    expect(userText(text)).toBe('carry on');
    // Told once.
    await until(() => again.meta.status === 'idle', 'the answer');
    await next.app.call('session.send', { sessionId: rt.id, text: 'and now?' });
    await until(() => next.sent.length === 2, 'the second message');
    expect(next.sent[1]).toBe('and now?');
  });
});
