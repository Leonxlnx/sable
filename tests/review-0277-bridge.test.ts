/**
 * The bridge findings of the review of 0.2.77 (cook/compare/codex-bridge-0277.md), each as the
 * sequence that went wrong: OpenCode sending in Build while Sable shows Plan (#1), a cancelled
 * OpenCode prompt's card (#2, not a defect: pinned), a phone's send stopped while it was saved (#3),
 * the drain after a Stop through a phone's take (#4), an OpenCode prompt that never answers (#5),
 * an update download that stalls or cannot be written (#6, #7), abort listeners of answered prompts (#8).
 */
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { getEventListeners } from 'node:events';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NoticeItem, SessionMeta, UserItem } from '@shared/protocol';
import { App } from '../server/app';
import { SessionRuntime } from '../server/core/runtime';
import { DemoProvider } from '../server/providers/demo';
import { OpenCodeProvider, PROMPT_QUIET_MS } from '../server/providers/opencode';
import { AcpClient } from '../server/providers/opencode-acp';
import { RELEASES_URL, Updater } from '../server/services/update';

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  while (cleanups.length) await cleanups.pop()!();
});

const temp = (name: string) => {
  const dir = mkdtempSync(path.join(tmpdir(), name));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  return dir;
};

async function until(pred: () => boolean, what: string, ms = 6000) {
  const start = Date.now();
  while (!pred()) {
    if (Date.now() - start > ms) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 2));
  }
}
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));
const users = (rt: SessionRuntime) => rt.items.filter((i): i is UserItem => i.type === 'user');
const notices = (rt: SessionRuntime) => rt.items.filter((i): i is NoticeItem => i.type === 'notice');

// ── OpenCode, against a fake ACP client ──

type Call = { method: string; params: any; resolve: (v: unknown) => void; reject: (e: Error) => void };

function fakeAcp(answer: (c: Call) => void = () => {}) {
  const calls: Call[] = [];
  const notes: { method: string; params: any }[] = [];
  const acp = {
    alive: true,
    init: { agentCapabilities: {} },
    request(method: string, params: any) {
      return new Promise((resolve, reject) => {
        const call = { method, params, resolve, reject };
        calls.push(call);
        if (method === 'session/new') resolve({ sessionId: 'oc-1', configOptions: [] });
        else answer(call);
      });
    },
    notify(method: string, params: any) {
      notes.push({ method, params });
    },
    close: async () => {},
  };
  return { acp, calls, notes, prompts: () => calls.filter((c) => c.method === 'session/prompt') };
}

const MODE_OPTION = { id: 'mode', category: 'mode', currentValue: 'build', options: [{ value: 'build' }, { value: 'plan' }] };

async function chat(answer?: (c: Call) => void, options: object[] = []) {
  const cwd = temp('sable-oc-0277-');
  const now = Date.now();
  const meta: SessionMeta = { id: 's1', provider: 'opencode', cwd, title: 'New session', titleSource: 'auto', model: '', mode: 'build', status: 'idle', createdAt: now, updatedAt: now, usage: { inputTokens: 0, outputTokens: 0, turns: 0 } };
  const rt = new SessionRuntime(meta, () => {}, () => {});
  const fake = fakeAcp(answer);
  const provider = new OpenCodeProvider({ emit: () => {}, log: () => {} });
  (provider as unknown as { client: () => Promise<unknown> }).client = async () => fake.acp;
  (provider as unknown as { servers: () => Promise<unknown[]> }).servers = async () => [];
  const session = await provider.open(rt, {});
  const inner = session as unknown as { options: object[]; readApplied(): void; onUpdate(u: object): void };
  inner.options = options;
  inner.readApplied();
  const card = (text: string) => rt.add<UserItem>({ type: 'user', text, authored: true, state: 'queued' });
  return { rt, session, fake, card, update: (u: object) => inner.onUpdate(u) };
}

describe('#1 OpenCode runs a message in Plan only once it confirmed Plan', () => {
  it('sends nothing when OpenCode refuses the switch: the message stays queued and the error says why', async () => {
    const h = await chat((c) => c.method === 'session/set_config_option' && c.reject(new Error('mode refused')), [MODE_OPTION]);
    h.rt.update({ mode: 'plan' });
    const item = h.card('only read the code');
    await h.session.send(item);
    expect(h.fake.prompts()).toHaveLength(0);
    expect(h.rt.turnActive).toBe(false);
    expect(h.rt.queue.map((q) => q.id)).toEqual([item.id]);
    expect(notices(h.rt).find((n) => n.variant === 'error')?.detail).toMatch(/did not switch to Plan: mode refused/);
  });

  it('sends nothing when OpenCode offers no Plan to switch to', async () => {
    const h = await chat();
    h.rt.update({ mode: 'plan' });
    await h.session.send(h.card('only read the code'));
    expect(h.fake.prompts()).toHaveLength(0);
    expect(notices(h.rt).find((n) => n.variant === 'error')?.detail).toMatch(/did not confirm Plan/);
  });

  it('sends once OpenCode switched (its answer with or without the options list)', async () => {
    for (const withList of [true, false]) {
      const h = await chat((c) => {
        if (c.method !== 'session/set_config_option') return;
        c.resolve(withList ? { configOptions: [{ ...MODE_OPTION, currentValue: c.params.value }] } : {});
      }, [MODE_OPTION]);
      h.rt.update({ mode: 'plan' });
      await h.session.send(h.card('only read the code'));
      expect(h.fake.calls.find((c) => c.method === 'session/set_config_option')?.params).toMatchObject({ configId: 'mode', value: 'plan' });
      expect(h.fake.prompts()).toHaveLength(1);
    }
  });

  it('switches again when OpenCode reported another mode by itself (review B2)', async () => {
    const h = await chat((c) => {
      if (c.method !== 'session/set_config_option') return;
      c.resolve({ configOptions: [{ ...MODE_OPTION, currentValue: c.params.value }] });
    }, [MODE_OPTION]);
    h.rt.update({ mode: 'plan' });
    await h.session.send(h.card('first'));
    h.fake.prompts()[0].resolve({ stopReason: 'end_turn' });
    await vi.waitFor(() => expect(h.rt.turnActive).toBe(false));
    // OpenCode says it builds now (its own switch), with no options list.
    h.update({ sessionUpdate: 'current_mode_update', currentModeId: 'build' });
    h.rt.update({ mode: 'plan' });
    await h.session.send(h.card('second'));
    expect(h.fake.calls.filter((c) => c.method === 'session/set_config_option').map((c) => c.params.value)).toEqual(['plan', 'plan']);
    expect(h.fake.prompts()).toHaveLength(2);
  });

  it('a failed switch back to Build still sends (Plan is the safe side)', async () => {
    const h = await chat((c) => c.method === 'session/set_config_option' && c.reject(new Error('busy')), [{ ...MODE_OPTION, currentValue: 'plan' }]);
    await h.session.send(h.card('now change it'));
    expect(h.fake.prompts()).toHaveLength(1);
  });
});

describe('#5 an OpenCode prompt that goes quiet ends', () => {
  it('cancels after PROMPT_QUIET_MS of silence and ends the turn as failed', async () => {
    vi.useFakeTimers();
    const h = await chat();
    const item = h.card('do something');
    await h.session.send(item);
    expect(h.rt.turnActive).toBe(true);
    await vi.advanceTimersByTimeAsync(PROMPT_QUIET_MS - 1000);
    expect(h.fake.notes.map((n) => n.method)).not.toContain('session/cancel');
    await vi.advanceTimersByTimeAsync(2000);
    expect(h.fake.notes.map((n) => n.method)).toContain('session/cancel');
    // OpenCode answers the cancel: a failure of the turn, never "Interrupted" (nobody pressed Stop).
    h.fake.prompts()[0].resolve({ stopReason: 'cancelled' });
    await vi.advanceTimersByTimeAsync(0);
    expect(h.rt.turnActive).toBe(false);
    expect(notices(h.rt).map((n) => n.text)).not.toContain('Interrupted');
    expect(notices(h.rt).find((n) => n.variant === 'error')?.detail).toMatch(/stopped answering/);
    // OpenCode answered the prompt that carried it: it had the message (#2).
    expect(h.rt.get<UserItem>(item.id)?.state).toBe('sent');
  });

  it('a prompt that never answers the cancel either still ends, after the grace, and its message is never put back', async () => {
    vi.useFakeTimers();
    const h = await chat();
    const item = h.card('do something');
    await h.session.send(item);
    await vi.advanceTimersByTimeAsync(PROMPT_QUIET_MS + 9_000);
    expect(h.rt.turnActive).toBe(false);
    expect(notices(h.rt).find((n) => n.variant === 'error')?.detail).toMatch(/stopped answering/);
    // OpenCode had the prompt (it went down the pipe): sending it again would run it twice (review B1).
    expect(h.rt.queue).toEqual([]);
    expect(h.rt.get<UserItem>(item.id)?.state).toBe('sent');
  });

  it('a timer that fires late after the computer slept gives OpenCode its time again (review B1)', async () => {
    vi.useFakeTimers();
    const h = await chat();
    await h.session.send(h.card('do something'));
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    // Asleep for 15 minutes: the clock moved on and no timer ran; the deadline's timer then fires 15 minutes late.
    vi.setSystemTime(Date.now() + 15 * 60_000);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(h.fake.notes.map((n) => n.method)).not.toContain('session/cancel');
    expect(h.rt.turnActive).toBe(true);
    // From the wake it has the whole time again; a word on the way keeps it going.
    await vi.advanceTimersByTimeAsync(PROMPT_QUIET_MS - 60_000);
    h.update({ sessionUpdate: 'agent_message_chunk', messageId: 'm', content: { text: 'back' } });
    await vi.advanceTimersByTimeAsync(PROMPT_QUIET_MS - 60_000);
    expect(h.fake.notes.map((n) => n.method)).not.toContain('session/cancel');
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    expect(h.fake.notes.map((n) => n.method)).toContain('session/cancel');
  });

  it('every word of OpenCode, a step in flight and a question for the person keep it going', async () => {
    vi.useFakeTimers();
    const h = await chat();
    await h.session.send(h.card('do something'));
    for (let i = 0; i < 3; i++) {
      await vi.advanceTimersByTimeAsync(PROMPT_QUIET_MS - 60_000);
      h.update({ sessionUpdate: 'agent_message_chunk', messageId: 'm', content: { text: 'more ' } });
    }
    // A long command: no word for an hour, and it still runs.
    h.update({ sessionUpdate: 'tool_call', toolCallId: 't1', name: 'bash', status: 'in_progress', rawInput: { command: 'make' } });
    await vi.advanceTimersByTimeAsync(PROMPT_QUIET_MS * 6);
    h.update({ sessionUpdate: 'tool_call_update', toolCallId: 't1', status: 'completed' });
    // The person takes an hour to answer.
    const asked = h.rt.requestPermission({ toolName: 'x', kind: 'other', title: 'x', options: [{ id: 'y', label: 'Allow once', tone: 'allow' }] } as never);
    await vi.advanceTimersByTimeAsync(PROMPT_QUIET_MS * 6);
    expect(h.fake.notes.map((n) => n.method)).not.toContain('session/cancel');
    expect(h.rt.turnActive).toBe(true);
    h.rt.answerPermission(h.rt.snapshot().permissions[0].id, { optionId: 'y' });
    await asked;
    h.fake.prompts()[0].resolve({ stopReason: 'end_turn' });
    await vi.advanceTimersByTimeAsync(0);
    expect(h.rt.turnActive).toBe(false);
    expect(notices(h.rt).filter((n) => n.variant === 'error')).toEqual([]);
  });
});

// ── the bridge with OpenCode (#2) and with the Demo agent (#3, #4) ──

describe('#2 a Stop OpenCode answers "cancelled" (not a defect: the answer is the receipt)', () => {
  it('leaves the card sent and sends nothing again, so the Stop stays a Stop', async () => {
    const home = temp('sable-oc-stop-');
    const fake = fakeAcp((c) => c.method === 'session/set_config_option' && c.resolve({}));
    vi.spyOn(AcpClient, 'start').mockImplementation(async () => fake.acp as unknown as AcpClient);
    const app = new App({ home, userHome: home, quiet: true, providers: [(ctx) => {
      const p = new OpenCodeProvider(ctx);
      p.info = async () => ({ id: 'opencode', name: 'OpenCode', installed: true, auth: { loggedIn: true } });
      p.servers = async () => [];
      p.limits = async () => [];
      p.caps = async () => p.capsOf({ models: [], commands: [], at: Date.now() });
      return p;
    }] });
    cleanups.push(() => app.dispose());
    const { session } = await app.call('session.create', { provider: 'opencode', cwd: home });
    await app.call('session.send', { sessionId: session.id, text: 'begin' });
    const rt = app.runtime(session.id);
    await until(() => fake.prompts().length === 1, 'the prompt');
    await app.call('session.interrupt', { sessionId: session.id });
    fake.prompts()[0].resolve({ stopReason: 'cancelled' });
    await until(() => !rt.turnActive, 'the turn ends');
    await tick(200);
    expect(fake.prompts()).toHaveLength(1);
    expect(users(rt).map((u) => `${u.text}:${u.state}`)).toEqual(['begin:sent']);
    expect(rt.queue).toEqual([]);
  });
});

const REFACTOR = 'Refactor the session expiry logic out of the auth middleware';

async function demo() {
  const home = temp('sable-0277-demo-');
  const app = new App({ home, providers: [(ctx) => new DemoProvider(ctx, { speed: 0 })], quiet: true });
  cleanups.push(() => app.dispose());
  const snap = await app.call('session.create', { provider: 'demo', cwd: path.join(home, 'relay-api'), mode: 'default' });
  const id = snap.session.id;
  return { app, id, rt: app.runtime(id), send: (text: string) => app.call('session.send', { sessionId: id, text }) };
}

describe("#3 a phone's send stopped while it is saved", () => {
  it('is never left held by hand: after the person\'s Stop it goes as the next turn', async () => {
    const h = await demo();
    const phoneSender = { deviceId: 'paired', generation: 1 };
    h.app.phoneStillPaired = () => true;
    const real = h.rt.persistInput!;
    let release!: () => void;
    let held = false;
    h.rt.persistInput = async () => {
      if (!held && h.rt.queue.some((q) => q.text === 'from the phone')) {
        held = true;
        await new Promise<void>((r) => (release = r));
      }
      return real();
    };
    const sent = h.app.call('session.send', { sessionId: h.id, text: 'from the phone', submitId: 'phone-1' }, { phoneSender, allowed: () => true });
    await until(() => held, 'the save');
    await h.app.call('session.interrupt', { sessionId: h.id });
    release();
    await sent;
    expect(h.rt.queue.filter((q) => q.byHand)).toEqual([]);
    await until(() => users(h.rt).some((u) => u.text === 'from the phone' && u.state === 'sent'), 'the message goes');
    expect(h.rt.queue).toEqual([]);
  });
});

describe("#3 a phone's send stopped by Stop all while it is saved (review B3)", () => {
  it("waits for the person and says so in the queue's head", async () => {
    const h = await demo();
    h.app.phoneStillPaired = () => true;
    const real = h.rt.persistInput!;
    let release!: () => void;
    let held = false;
    h.rt.persistInput = async () => {
      if (!held && h.rt.queue.some((q) => q.text === 'from the phone')) {
        held = true;
        await new Promise<void>((r) => (release = r));
      }
      return real();
    };
    const sent = h.app.call('session.send', { sessionId: h.id, text: 'from the phone', submitId: 'phone-2' }, { phoneSender: { deviceId: 'paired', generation: 1 }, allowed: () => true });
    await until(() => held, 'the save');
    await h.app.call('session.interrupt', { sessionId: h.id, hold: true });
    release();
    await sent;
    await tick(100);
    expect(h.rt.queue.map((q) => [q.text, !!q.byHand])).toEqual([['from the phone', false]]);
    expect(h.rt.meta.queuePaused).toBe('ended');
    expect(users(h.rt).some((u) => u.text === 'from the phone')).toBe(false);
  });
});

describe('#4 the drain after a Stop waits for a phone taking the first message back', () => {
  for (const settles of ['taken', 'released'] as const) {
    it(`and goes on once the take is ${settles}`, async () => {
      const h = await demo();
      await h.send(REFACTOR);
      await until(() => h.rt.snapshot().permissions.length === 1, 'permission');
      expect(await h.send('first')).toMatchObject({ queued: true });
      expect(await h.send('second')).toMatchObject({ queued: true });
      const first = h.rt.queue.find((q) => q.text === 'first')!;
      const take = h.rt.reserveQueued(first.id)!;
      await h.app.call('session.interrupt', { sessionId: h.id });
      await until(() => !h.rt.turnActive, 'the stopped turn ends');
      await tick(50);
      // Nothing goes past the message being taken back.
      expect(users(h.rt).filter((u) => u.text === 'first' || u.text === 'second')).toEqual([]);
      if (settles === 'taken') h.app.takeReserved(h.rt, first.id, take.rev);
      else h.rt.rollbackReserved(first.id);
      const next = settles === 'taken' ? 'second' : 'first';
      await until(() => users(h.rt).some((u) => u.text === next && u.state === 'sent'), `${next} goes`);
    });
  }
});

// ── updates ──

const BYTES = Buffer.from('MZ fake installer '.repeat(5000));
const SHA = createHash('sha256').update(BYTES).digest('hex');
const RELEASE = {
  tag_name: 'v0.2.5',
  draft: false,
  prerelease: false,
  assets: [{ name: 'Sable-Setup-0.2.5.exe', browser_download_url: 'https://github.com/x/y/releases/download/v0.2.5/Sable-Setup-0.2.5.exe', size: BYTES.length, digest: `sha256:${SHA}` }],
};

function updater(body: () => ReadableStream<Uint8Array>, opts: { stallMs?: number; fetched?: (dir: string) => void } = {}) {
  const dir = temp('sable-update-0277-');
  const fetcher = (async (url: string | URL) => {
    if (String(url) === RELEASES_URL) return new Response(JSON.stringify(RELEASE), { status: 200 });
    opts.fetched?.(dir);
    return new Response(body(), { status: 200 });
  }) as typeof fetch;
  const u = new Updater(() => {}, { host: { quit: () => {} }, dir, version: '0.2.4', platform: 'win32', fetch: fetcher, run: () => {}, manual: true, stallMs: opts.stallMs });
  return { u, dir };
}

const within = <T>(p: Promise<T>, ms: number) => Promise.race([p, new Promise<'hung'>((r) => setTimeout(() => r('hung'), ms))]);

describe('#6 an installer download that stops delivering', () => {
  it('is given up, its part removed, and the next check can try again', async () => {
    let stall = true;
    const { u, dir } = updater(() => new ReadableStream({
      start(c) {
        c.enqueue(new Uint8Array(BYTES.subarray(0, 1000)));
        if (!stall) {
          c.enqueue(new Uint8Array(BYTES.subarray(1000)));
          c.close();
        }
      },
    }), { stallMs: 150 });
    const state = await within(u.check(true), 3000);
    expect(state).not.toBe('hung');
    expect(u.state).toMatchObject({ status: 'error', error: expect.stringMatching(/download stopped/) });
    expect(readdirSync(dir).filter((f) => f.endsWith('.part'))).toEqual([]);
    stall = false;
    expect((await within(u.check(true), 3000) as { status: string }).status).toBe('ready');
  });
});

describe('#7 an installer that cannot be written', () => {
  it('rejects the download (no hang, no unhandled stream error) and leaves the check usable', async () => {
    const { u } = updater(() => new ReadableStream({
      start(c) {
        for (const p of [BYTES.subarray(0, 1000), BYTES.subarray(1000, 40000), BYTES.subarray(40000)]) c.enqueue(new Uint8Array(p));
        c.close();
      },
    }), { stallMs: 5000, fetched: (dir) => mkdirSync(path.join(dir, 'Sable-Setup-0.2.5.exe.part')) }); // the part file's place is a folder: every write fails
    const state = await within(u.check(true), 3000);
    expect(state).not.toBe('hung');
    expect(u.state.status).toBe('error');
    // The pipeline's own error (the file could not be opened), never the clean-up's.
    expect(u.state.error).toMatch(/open/i);
  });
});

// ── #8 the runtime's prompts ──

describe('#8 answered prompts keep no abort listener on a long-lived signal', () => {
  const runtime = () => {
    const now = Date.now();
    return new SessionRuntime({ id: 's8', provider: 'demo', cwd: process.cwd(), title: 't', titleSource: 'auto', model: '', mode: 'default', status: 'idle', createdAt: now, updatedAt: now, usage: { inputTokens: 0, outputTokens: 0, turns: 0 } }, () => {}, () => {});
  };
  const ask = { toolName: 'x', kind: 'other', title: 'x', options: [{ id: 'y', label: 'Allow once', tone: 'allow' }] } as never;

  it('permissions, questions and Browser tab requests remove theirs once answered', async () => {
    const rt = runtime();
    const life = new AbortController();
    for (let i = 0; i < 20; i++) {
      const p = rt.requestPermission(ask, life.signal);
      rt.answerPermission(rt.snapshot().permissions[0].id, { optionId: 'y' });
      await p;
      const q = rt.ask([{ question: 'q', header: 'h', options: [], multiSelect: false }] as never, undefined, life.signal);
      rt.answerQuestion(rt.snapshot().questions[0].id, { q: ['a'] });
      await q;
      const b = rt.browserRequest({ action: 'read' } as never, 1000, life.signal);
      const id = (rt as unknown as { browserCalls: Map<string, unknown> }).browserCalls.keys().next().value as string;
      rt.answerBrowser(id, { ok: true });
      await b;
    }
    expect(getEventListeners(life.signal, 'abort')).toHaveLength(0);
  });

  it('a request made on a signal that was aborted already settles at once', async () => {
    const rt = runtime();
    const gone = AbortSignal.abort();
    expect(await within(rt.requestPermission(ask, gone), 500)).toBeNull();
    expect(await within(rt.ask([] as never, undefined, gone), 500)).toBeNull();
    expect(await within(rt.browserRequest({ action: 'read' } as never, 60_000, gone), 500)).toEqual({ ok: false, error: 'Stopped.' });
    expect(rt.waitsOnPerson).toBe(false);
  });
});
