/**
 * Claude Code's suggested next message costs one more request after every turn: it is asked only
 * after a turn the person began in a chat a desktop window shows (`ClaudeSession.syncSuggest`,
 * `App.setScreen`, `app.onScreen`). Paused for a turn the agent began by itself, for Sable's own
 * input (a report, a lost-work wake), for a chat no window shows; never asked of a delegated child or
 * a read-only turn check. Driven on a stand-in process, no real agent.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type SessionMeta, type UserItem } from '@shared/protocol';
import { SessionRuntime } from '../server/core/runtime';
import { ClaudeProvider, suggestsTo } from '../server/providers/claude';
import { screenKey } from '../src/state/screen-report';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { App } from '../server/app';
import { DemoProvider } from '../server/providers/demo';

vi.mock('../server/providers/claude-history', () => ({ claudeHistory: async () => [] }));

type Obj = Record<string, unknown>;
const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

async function chat(opts: { id?: string; options?: SessionMeta['options'] } = {}) {
  const shown = new Set<string>();
  const p = new ClaudeProvider({ emit: () => {}, log: () => {}, settings: () => DEFAULT_SETTINGS, onScreen: (id) => shown.has(id) });
  const anyP = p as unknown as Obj;
  anyP.caps = async () => ({ models: [{ id: 'm', name: 'M', isDefault: true }], modes: [], commands: [], skills: [], agents: [], mcpServers: [], tools: [], features: { steer: true } });
  anyP.readLimits = async () => [];
  const now = Date.now();
  const meta: SessionMeta = { id: opts.id ?? 's1', provider: 'claude', cwd: process.cwd(), title: 't', titleSource: 'auto', model: 'm', mode: 'default', status: 'idle', createdAt: now, updatedAt: now, usage: { inputTokens: 0, outputTokens: 0, turns: 0 }, ...(opts.options ? { options: opts.options } : {}) };
  const rt = new SessionRuntime(meta, () => {}, () => {});
  const session = (await p.open(rt, {})) as unknown as Obj & { send(item: UserItem, o?: Obj): Promise<void>; screenChanged(): void; close(): Promise<void> };
  const told: boolean[] = [];
  const stand = { interrupt: async () => undefined, close: () => {}, setPromptSuggestionsPaused: async (paused: boolean) => void told.push(paused) };
  session.ensure = function (this: Obj) {
    this.q ??= stand;
    this.input ??= { push: () => {}, end: () => {} };
    return this.q;
  };
  cleanups.push(() => session.close());
  const send = async (personal: boolean) => {
    const item = rt.add<UserItem>({ type: 'user', text: 'go on', state: rt.turnActive ? 'queued' : 'sent' });
    await session.send(item, { personal });
  };
  const frame = (m: Obj) => (session.onMessage as (m: unknown) => void).call(session, { session_id: 'cc1', ...m });
  const result = () => frame({ type: 'result', subtype: 'success', is_error: false, duration_ms: 10, usage: {}, total_cost_usd: 0 });
  const wake = () => frame({ type: 'assistant', uuid: `a-${Math.random()}`, parent_tool_use_id: null, message: { id: `m-${Math.random()}`, role: 'assistant', content: [{ type: 'text', text: 'A task finished.' }] } });
  const show = (on: boolean) => {
    if (on) shown.add(meta.id);
    else shown.delete(meta.id);
    session.screenChanged();
  };
  // Claude Code's own user frame (a background task's notification) that opens a turn before any output.
  const notify = () => frame({ type: 'user', uuid: `n-${Math.random()}`, parent_tool_use_id: null, isReplay: true, isSynthetic: true, message: { role: 'user', content: 'A background task finished.' } });
  return { rt, session, told, send, result, wake, show, notify };
}

describe("Claude Code's suggested next message", () => {
  it('is asked only after a turn the person began in a chat on screen', async () => {
    const c = await chat();
    c.show(true);
    expect(c.told).toEqual([]); // no process yet
    await c.send(true);
    expect(c.told).toEqual([]); // a new process suggests: nothing to say
    c.result();
    // The agent begins a turn by itself (a task's notification): paused for it.
    c.wake();
    expect(c.rt.turnActive).toBe(true);
    expect(c.told).toEqual([true]);
    c.result();
    // The person's next message: on again.
    await c.send(true);
    expect(c.told).toEqual([true, false]);
  });

  it('is paused for a turn a notification frame begins, before the CLI says it runs', async () => {
    const c = await chat();
    c.show(true);
    await c.send(true);
    c.result();
    expect(c.rt.turnActive).toBe(false);
    c.notify();
    expect(c.rt.turnActive).toBe(true);
    expect(c.told).toEqual([true]);
  });

  it("is paused for Sable's own input and for a chat no window shows", async () => {
    const c = await chat();
    c.show(true);
    await c.send(false); // a report or a lost-work wake
    expect(c.told).toEqual([true]);
    c.result();
    c.show(false);
    await c.send(true); // the person's message from a phone
    expect(c.told).toEqual([true]);
    // The window comes to the chat before the turn ends: the suggestion is wanted again.
    c.show(true);
    expect(c.told).toEqual([true, false]);
    // And it leaves before the result: paused, as nobody would read it.
    c.show(false);
    expect(c.told).toEqual([true, false, true]);
  });

  it("a personal message steered into the agent's own turn makes it the person's", async () => {
    const c = await chat();
    c.show(true);
    await c.send(true);
    c.result();
    c.wake();
    expect(c.told).toEqual([true]);
    await c.send(true);
    expect(c.told).toEqual([true, false]);
  });

  it('is never asked of a delegated child or a read-only turn check', async () => {
    expect(suggestsTo({ id: 'sub-1' })).toBe(false);
    expect(suggestsTo({ id: 's1', options: { readOnly: true } })).toBe(false);
    expect(suggestsTo({ id: 's1' })).toBe(true);
    const child = await chat({ id: 'sub-1' });
    await child.send(false);
    child.result();
    child.wake();
    child.show(false);
    expect(child.told).toEqual([]);
  });

  it('the window says each set of chats once, in any order', () => {
    expect(screenKey(['b', 'a'])).toBe(screenKey(['a', 'b']));
    expect(screenKey([])).toBe('');
  });
});

describe('what the windows show (app.onScreen)', () => {
  it('is kept per window, told to the chats that came or left, and forgotten with the window', async () => {
    const dirs = [mkdtempSync(path.join(tmpdir(), 'sable-screen-')), mkdtempSync(path.join(tmpdir(), 'sable-screen-user-'))];
    const app = new App({ home: dirs[0], providers: [(ctx) => new DemoProvider(ctx, { speed: 0 })], quiet: true, userHome: dirs[1] });
    cleanups.push(async () => {
      await app.dispose();
      for (const d of dirs) rmSync(d, { recursive: true, force: true });
    });
    const told: string[] = [];
    const fake = (id: string) => ({ handle: { screenChanged: () => told.push(id) } });
    const sessions = (app as unknown as { sessions: Map<string, unknown> }).sessions;
    sessions.set('a', fake('a'));
    sessions.set('b', fake('b'));
    const one = {};
    const two = {};
    expect(await app.call('app.onScreen', { sessionIds: ['a'] })).toEqual({ ok: false }); // not a window
    expect(await app.call('app.onScreen', { sessionIds: ['a'] }, { viewer: one })).toEqual({ ok: true });
    expect(app.isOnScreen('a')).toBe(true);
    expect(told).toEqual(['a']);
    await app.call('app.onScreen', { sessionIds: ['a'] }, { viewer: one });
    expect(told).toEqual(['a']); // nothing changed
    await app.call('app.onScreen', { sessionIds: ['b'] }, { viewer: two });
    await app.call('app.onScreen', { sessionIds: ['b'] }, { viewer: one });
    expect(told.sort()).toEqual(['a', 'a', 'b', 'b']);
    expect([app.isOnScreen('a'), app.isOnScreen('b')]).toEqual([false, true]);
    app.setScreen(two);
    expect(app.isOnScreen('b')).toBe(true); // the other window still shows it
    app.setScreen(one);
    expect(app.isOnScreen('b')).toBe(false);
    sessions.delete('a');
    sessions.delete('b');
  });
});
