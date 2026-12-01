/**
 * Stop one agent from the Agents tab (`session.stopAgent`, `session.stopAgents`, `phone.stopAgent`):
 * exactly that piece of work stops, whatever kind it is; its row says stopped (by the person: never
 * lost, never failed); the chat's counts follow; the agent is told once, with the person's next
 * message, in a note of Sable's that no reader takes for the person's words; nothing else of the chat
 * is touched; a row that has ended is refused in words; a phone may stop in a chat it may read,
 * never in the Customize chat.
 * The Demo's `outlive` leaves a server, a watcher, a monitor and a workflow after its turn. Claude
 * Code's own stop is in tests/claude-lifetime.test.ts, Codex's in tests/limit-background.test.ts.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NoticeItem, ToolItem, UserItem } from '@shared/protocol';
import { importedSteerText, personStoppedNote, stripWrappers, userItemText } from '@shared/synthetic';
import { App } from '../server/app';
import type { SessionRuntime } from '../server/core/runtime';
import { runSubAgent } from '../server/core/sub-agent';
import { PHONE_CUSTOM_REFUSED } from '../server/services/custom';
import { DemoProvider } from '../server/providers/demo';
import { PhoneService } from '../server/services/phone';
import type { Link } from '../server/services/phone-secure';
import { isAgentLive, outcomeOf } from '../src/features/rail/now-model';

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

/** A Demo chat whose `outlive` turn has ended: two servers, a monitor and a workflow go on. */
async function outlive() {
  const home = mkdtempSync(path.join(tmpdir(), 'sable-stop-'));
  const app = new App({ home, providers: [(ctx) => new DemoProvider(ctx, { speed: 0 })], quiet: true });
  cleanups.push(async () => {
    await app.dispose();
    rmSync(home, { recursive: true, force: true });
  });
  const snap = await app.call('session.create', { provider: 'demo', cwd: path.join(home, 'relay-api'), mode: 'bypassPermissions' });
  const id = snap.session.id;
  const rt: SessionRuntime = app.runtime(id);
  const idle = () => until(() => !rt.turnActive && rt.meta.status !== 'running', 'the turn to end');
  await app.call('session.send', { sessionId: id, text: 'outlive' });
  await idle();
  const tools = () => rt.items.filter((i): i is ToolItem => i.type === 'tool');
  const byTask = (task: string) => tools().find((t) => t.task?.id === task)!;
  const workflow = () => tools().find((t) => !!t.workflow)!;
  /** What the agent is given with each message from now on. */
  const given: string[] = [];
  const handle = rt.handle!;
  const send = handle.send.bind(handle);
  handle.send = (item, opts) => (given.push(item.text), send(item, opts));
  return { app, id, rt, idle, tools, byTask, workflow, given, stop: (itemId: string) => app.call('session.stopAgent', { sessionId: id, itemId }) };
}

describe('stop one agent', () => {
  it('stops exactly the piece asked for, whatever kind it is, and the counts follow', async () => {
    const h = await outlive();
    expect(h.rt.meta).toMatchObject({ serving: 2, commands: 1, background: 1 });

    // A monitor.
    expect(await h.stop(h.byTask('m7bld03').id)).toEqual({ ok: true });
    expect(h.byTask('m7bld03').task).toMatchObject({ state: 'stopped', why: 'you', kind: 'monitor' });
    expect(h.byTask('m7bld03').task!.endedAt).toBeGreaterThan(0);
    expect(h.rt.meta).toMatchObject({ serving: 2, commands: 0, background: 1 });

    // A workflow.
    expect(await h.stop(h.workflow().id)).toEqual({ ok: true });
    expect(h.workflow()).toMatchObject({ stoppedBy: 'you', workflow: { status: 'stopped' }, result: { agent: { background: 'stopped' } } });
    expect(outcomeOf(h.workflow())).toBe('stopped');
    expect(isAgentLive(h.workflow())).toBe(false);
    expect(h.rt.meta).toMatchObject({ serving: 2, commands: 0, background: 0 });

    // A server: it stays a server's row, stopped.
    expect(await h.stop(h.byTask('b7dev01').id)).toEqual({ ok: true });
    expect(h.byTask('b7dev01').task).toMatchObject({ state: 'stopped', why: 'you', serving: 'localhost:3311' });
    expect(h.rt.meta).toMatchObject({ serving: 1, commands: 0, background: 0 });
    // The other server was never touched.
    expect(h.byTask('b7tst02').task).toMatchObject({ state: 'running' });

    // Nothing else of the chat: no Stop of the chat, no notice, nothing lost, no failure.
    expect(h.rt.stopRequested).toBeFalsy();
    expect(h.rt.items.filter((i): i is NoticeItem => i.type === 'notice')).toEqual([]);
    expect(h.tools().some((t) => t.task?.state === 'lost' || t.status === 'error')).toBe(false);
    expect(h.rt.meta.lostReports).toBeUndefined();
  });

  it('refuses a row that has ended, in words, and changes nothing', async () => {
    const h = await outlive();
    const monitor = h.byTask('m7bld03').id;
    expect(await h.stop(monitor)).toEqual({ ok: true });
    const before = JSON.stringify(h.rt.items);
    expect(await h.stop(monitor)).toEqual({ ok: false, error: 'That has already ended.' });
    expect(await h.stop('no-such-step')).toEqual({ ok: false, error: 'That is no longer in the conversation.' });
    // A step that never worked beside the turn (the turn's own first call's row is long done).
    const text = h.rt.items.find((i) => i.type === 'text')!;
    expect((await h.stop(text.id)).ok).toBe(false);
    expect(JSON.stringify(h.rt.items)).toBe(before);
    expect(h.rt.meta.personStops).toHaveLength(1);
  });

  it('tells the agent once, with the next message, in a note that is never the person\'s words', async () => {
    const h = await outlive();
    await h.stop(h.byTask('m7bld03').id);
    await h.stop(h.workflow().id);
    expect(h.rt.meta.personStops?.map((s) => s.name)).toEqual(['"Watch the build" (monitor, task m7bld03)', expect.stringContaining('"Fix and verify the auth findings"')]);

    await h.app.call('session.send', { sessionId: h.id, text: 'hi there' });
    await h.idle();
    expect(h.given).toHaveLength(1);
    expect(h.given[0].startsWith('hi there\n\nThe user stopped these background tasks in Sable: "Watch the build" (monitor, task m7bld03); "Fix and verify the auth findings"')).toBe(true);
    expect(h.given[0]).toContain('They ended on purpose. Do not start them again unless the user asks.');
    // The card shows what the person wrote, and the note is gone once taken.
    const card = h.rt.items.filter((i): i is UserItem => i.type === 'user').at(-1)!;
    expect(card.text).toBe('hi there');
    expect(h.rt.meta.personStops).toBeUndefined();

    await h.app.call('session.send', { sessionId: h.id, text: 'and again' });
    await h.idle();
    expect(h.given[1]).toBe('and again');
  });

  it('the note reads back as Sable\'s wherever a transcript is read', () => {
    const note = personStoppedNote(['"Watch the build" (monitor, task m7bld03)', '"Fix it" (call toolu_1)']);
    expect(stripWrappers(`fix the test${note}`)).toBe('fix the test');
    expect(importedSteerText(`fix the test${note}`)).toBe('fix the test');
    expect(userItemText({ type: 'user', text: `fix the test${note}` })).toBe('fix the test');
    // With a file after it, as a provider appends attachments.
    expect(stripWrappers(`fix the test${note}\n\n[Attached file: a.txt]`)).toBe('fix the test\n\n[Attached file: a.txt]');
    // Words of the person's own that merely begin like it stay theirs.
    const quoted = 'why does it say "The user stopped these background tasks in Sable: x" here?';
    expect(stripWrappers(quoted)).toBe(quoted);
    expect(personStoppedNote([])).toBe('');
  });

  it('two dozen long names still read back as Sable’s: the note keeps to what its pattern takes', () => {
    // As long as a name gets: a task of 90 characters, a kind of 40, a call id of 90 (24 of them: 5,700 characters).
    const long = Array.from({ length: 24 }, (_, i) => `"${String(i).padStart(2, '0')} ${'survey the importer and its parsers '.repeat(3).slice(0, 87)}" (${'k'.repeat(40)}, call ${'t'.repeat(90)})`);
    expect(long.join('; ').length).toBeGreaterThan(4000);
    const note = personStoppedNote(long);
    expect(note.length).toBeLessThan(4100);
    expect(note).toMatch(/; \d+ more\. They ended on purpose\./);
    expect(stripWrappers(`fix the test${note}`)).toBe('fix the test');
    expect(importedSteerText(`fix the test${note}`)).toBe('fix the test');
    expect(userItemText({ type: 'user', text: `fix the test${note}` })).toBe('fix the test');
  });

  it('stop all ends what works and leaves the servers running', async () => {
    const h = await outlive();
    expect(await h.app.call('session.stopAgents', { sessionId: h.id })).toEqual({ ok: true, stopped: 2, failed: 0 });
    expect(h.rt.meta).toMatchObject({ serving: 2, commands: 0, background: 0 });
    expect(h.byTask('m7bld03').task).toMatchObject({ state: 'stopped', why: 'you' });
    expect(h.workflow().workflow?.status).toBe('stopped');
    expect(h.rt.meta.personStops).toHaveLength(2);
    // Nothing left: nothing to do, and that is no failure.
    expect(await h.app.call('session.stopAgents', { sessionId: h.id })).toEqual({ ok: true, stopped: 0, failed: 0 });
  });

  it('an agent that does not confirm leaves the row working and says so; one that cannot stop one piece says that', async () => {
    const h = await outlive();
    const monitor = h.byTask('m7bld03').id;
    const handle = h.rt.handle!;
    handle.stopWork = async () => false;
    expect(await h.stop(monitor)).toEqual({ ok: false, error: 'It did not stop. Try again.' });
    expect(h.byTask('m7bld03').task).toMatchObject({ state: 'running' });
    expect(h.rt.meta.personStops).toBeUndefined();
    handle.stopWork = undefined;
    expect(await h.stop(monitor)).toEqual({ ok: false, error: 'Demo cannot stop one piece of its work. Stop the turn instead.' });
    expect(h.rt.meta.commands).toBe(1);
  });

  it('a tracked job is not Sable\'s to stop', async () => {
    const h = await outlive();
    const job = h.rt.add<ToolItem>({ type: 'tool', name: 'track_work', kind: 'other', title: 'Build', status: 'done', detail: {}, tracked: { pid: 1, state: 'running', since: Date.now() } as ToolItem['tracked'] });
    expect(await h.stop(job.id)).toEqual({ ok: false, error: 'Sable only watches that process. Stop tracking it instead.' });
  });

  it('a handed-over task stops alone: its row says stopped and the chat is not stopped', async () => {
    const home = mkdtempSync(path.join(tmpdir(), 'sable-stop-'));
    const app = new App({ home, providers: [(ctx) => new DemoProvider(ctx, { speed: 0 })], quiet: true });
    cleanups.push(async () => {
      await app.dispose();
      rmSync(home, { recursive: true, force: true });
    });
    const snap = await app.call('session.create', { provider: 'demo', cwd: path.join(home, 'p') });
    const rt = app.runtime(snap.session.id);
    const step = rt.add<ToolItem>({ type: 'tool', name: 'delegate_to_codex', kind: 'agent', title: 'Refactor', status: 'running', detail: {} });
    const running = runSubAgent({ provider: (id) => app.provider(id), accountFor: () => undefined, defaultModel: () => undefined, modeFor: () => 'default', log() {} },
      rt, { agent: 'demo', description: 'Refactor', prompt: 'refactor the session module' }, step.id);
    await until(() => rt.prompts().permissions.length > 0, 'the child to ask');
    rt.releaseDelegates();
    await running;
    rt.endTurn();
    expect(rt.meta.background).toBe(1);

    expect(await app.call('session.stopAgent', { sessionId: rt.id, itemId: step.id })).toEqual({ ok: true });
    await until(() => rt.delegates.size === 0, 'the child to wind down');
    expect(rt.get<ToolItem>(step.id)).toMatchObject({ delegateReport: 'stopped', stoppedBy: 'you' });
    expect(rt.meta.background).toBe(0);
    expect(rt.pendingDelegateReports.size).toBe(0);
    expect(rt.stopRequested).toBeFalsy();
    expect(rt.meta.personStops).toHaveLength(1);
    expect(await app.call('session.stopAgent', { sessionId: rt.id, itemId: step.id })).toEqual({ ok: false, error: 'That has already ended.' });
  });

  it('a sub-agent the person stopped reads "Stopped" even when its call comes back as an error', () => {
    const row = { id: 'a', ts: 1, type: 'tool', name: 'Agent', kind: 'agent', title: 'Look', status: 'error', detail: {}, stoppedBy: 'you' } as ToolItem;
    expect(outcomeOf(row)).toBe('stopped');
    expect(outcomeOf({ ...row, stoppedBy: undefined })).toBe('failed');
  });
});

describe('a phone stops one agent', () => {
  function endpoint() {
    const dir = mkdtempSync(path.join(tmpdir(), 'sable-stop-phone-'));
    let receive!: (json: string) => void;
    let close!: () => void;
    const frames: { ok?: boolean; error?: string; result?: unknown }[] = [];
    const call = vi.fn(async (method: string, _params: object, _guard: unknown) => (method === 'session.stopAgents' ? { ok: true, stopped: 2, failed: 0 } : { ok: true }));
    const sessions = new Map<string, unknown>([
      ['custom', { meta: { custom: true } }],
      ['s', { meta: { cwd: path.join(tmpdir(), 'ordinary-chat') } }],
    ]);
    const app = { store: { dir, state: { settings: {} } }, onDispose: vi.fn(), sessions, call, emit: vi.fn(), subscribe: () => () => {} };
    const service = new PhoneService(app as unknown as App);
    const device = { id: 'test', tokenHash: '1'.repeat(64) };
    const host = service as unknown as { data: { enabled: boolean; devices: (typeof device)[] }; authenticated(link: Link, d: typeof device): void };
    host.data = { enabled: true, devices: [device] };
    host.authenticated({
      open: true, secure: true, buffered: 0, ping() {}, close() {}, terminate() {},
      onMessage(f) { receive = f; return () => {}; }, onClose(f) { close = f; }, onPong() {},
      send(json) { frames.push(JSON.parse(json)); },
    }, device);
    cleanups.push(async () => { close(); await service.dispose(); rmSync(dir, { recursive: true, force: true }); });
    const send = async (method: string, params: object) => {
      frames.length = 0;
      await receive(JSON.stringify({ id: 1, method, params }));
      return frames.at(-1);
    };
    return { send, call, data: host.data };
  }

  it('one piece or all of a chat it may read, by the desktop\'s own act', async () => {
    const e = endpoint();
    expect(await e.send('phone.stopAgent', { sessionId: 's', itemId: 'step1' })).toMatchObject({ ok: true, result: { ok: true } });
    expect(e.call.mock.calls.at(-1)!.slice(0, 2)).toEqual(['session.stopAgent', { sessionId: 's', itemId: 'step1' }]);
    expect(await e.send('phone.stopAgent', { sessionId: 's' })).toMatchObject({ ok: true, result: { stopped: 2 } });
    expect(e.call.mock.calls.at(-1)!.slice(0, 2)).toEqual(['session.stopAgents', { sessionId: 's' }]);
  });

  it('never in the Customize chat, never a chat that is gone, never by the desktop\'s method name, never unpaired', async () => {
    const e = endpoint();
    expect(await e.send('phone.stopAgent', { sessionId: 'custom', itemId: 'step1' })).toMatchObject({ ok: false, error: PHONE_CUSTOM_REFUSED });
    expect(await e.send('phone.stopAgent', { sessionId: 'gone', itemId: 'step1' })).toMatchObject({ ok: false, error: 'That chat is no longer there.' });
    expect(await e.send('session.stopAgent', { sessionId: 's', itemId: 'step1' })).toMatchObject({ ok: false, error: 'Not available from the phone: session.stopAgent' });
    expect(await e.send('session.stopAgents', { sessionId: 's' })).toMatchObject({ ok: false });
    expect(e.call).not.toHaveBeenCalled();
    e.data.enabled = false;
    await e.send('phone.stopAgent', { sessionId: 's', itemId: 'step1' });
    expect(e.call).not.toHaveBeenCalled();
  });
});
