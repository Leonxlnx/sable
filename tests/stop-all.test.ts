/**
 * "Stop all chats" (brief N24): one command stops every running turn and all background work, the
 * chats it stopped offer Resume ("Continue" as the person's own word), and a stopped chat's queue
 * waits for the person instead of going as the next turn (`session.interrupt` with `hold`). The
 * model is pure; the bridge part runs on the Demo agent.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { SessionMeta, UserItem } from '@shared/protocol';
import { App } from '../server/app';
import type { SessionRuntime } from '../server/core/runtime';
import { DemoProvider } from '../server/providers/demo';
import { confirmWords, KEEP_MAX, KEEP_MS, markStopped, readStopped, reconcile, resumable, resumeAllWords, stoppedWords, toStop, works, type Stopped } from '../src/features/stopall/model';

type Chat = Pick<SessionMeta, 'id' | 'status' | 'background' | 'commands' | 'serving' | 'until' | 'tracked' | 'trackedTitle'>;
const chat = (id: string, status: SessionMeta['status'] = 'idle', more: Partial<Chat> = {}): Chat => ({ id, status, ...more });
const byId = (...list: Chat[]) => Object.fromEntries(list.map((c) => [c.id, c]));
const NOW = 1_800_000_000_000;

describe('which chats it stops', () => {
  it('every chat with a turn or background work, and no chat at rest or only serving', () => {
    const list = [
      chat('run', 'running'),
      chat('start', 'starting'),
      chat('ask', 'awaiting'),
      chat('idle'),
      chat('failed', 'error'),
      chat('agents', 'idle', { background: 2 }),
      chat('command', 'idle', { commands: 1 }),
      chat('job', 'error', { tracked: 1 }),
      chat('serving', 'idle', { serving: 1 }),
    ];
    expect(toStop(list).map((c) => c.id)).toEqual(['run', 'start', 'ask', 'agents', 'command', 'job']);
    expect(works(chat('serving', 'idle', { serving: 2 }))).toBe(false);
  });

  it('is asked in place with the count, and says what it did', () => {
    expect(confirmWords(1)).toBe('Stop 1 chat');
    expect(confirmWords(4)).toBe('Stop 4 chats');
    expect(stoppedWords(1)).toBe('Stopped 1 chat');
    expect(stoppedWords(4)).toBe('Stopped 4 chats');
    expect(resumeAllWords(3)).toBe('Resume all 3');
  });
});

describe('the chats it stopped', () => {
  it('offer Resume once they have come to rest, oldest stop first', () => {
    let s: Stopped = markStopped({}, ['a'], NOW);
    s = markStopped(s, ['b'], NOW + 5);
    // Still winding down: nothing to resume yet.
    expect(resumable(s, byId(chat('a', 'running'), chat('b', 'idle', { background: 1 })))).toEqual([]);
    const still = byId(chat('a', 'running'), chat('b'));
    s = reconcile(s, still, NOW + 10);
    expect(s).toEqual({ a: { at: NOW, settled: false }, b: { at: NOW + 5, settled: true } });
    expect(resumable(s, still)).toEqual(['b']);
    const rest = byId(chat('a'), chat('b'));
    s = reconcile(s, rest, NOW + 20);
    expect(resumable(s, rest)).toEqual(['a', 'b']);
  });

  it('lose the mark when they work again, are removed, or the mark is old', () => {
    const settled: Stopped = { a: { at: NOW, settled: true }, b: { at: NOW, settled: true }, c: { at: NOW, settled: true } };
    // a was resumed (or the person wrote to it), b was deleted, c still rests.
    const next = reconcile(settled, byId(chat('a', 'running'), chat('c')), NOW + 1000);
    expect(next).toEqual({ c: { at: NOW, settled: true } });
    expect(reconcile(next, byId(chat('c')), NOW + KEEP_MS)).toEqual({});
    // Nothing changed: the same object, so nothing is written or drawn again.
    expect(reconcile(next, byId(chat('c')), NOW + 2000)).toBe(next);
  });

  it('an error at rest still offers Resume, a chat that never stopped never does', () => {
    const s: Stopped = { a: { at: NOW, settled: true }, b: { at: NOW, settled: false } };
    expect(resumable(s, byId(chat('a', 'error'), chat('b', 'running')))).toEqual(['a']);
  });

  it('are bounded, and read back from storage safely', () => {
    const many = markStopped({}, Array.from({ length: KEEP_MAX + 40 }, (_, i) => `c${i}`), NOW);
    expect(Object.keys(many)).toHaveLength(KEEP_MAX);
    expect(readStopped(JSON.stringify({ a: { at: NOW, settled: true }, b: { at: 'x' }, c: null, d: { at: NOW - KEEP_MS - 1, settled: true } }), NOW)).toEqual({ a: { at: NOW, settled: true } });
    expect(readStopped('not json', NOW)).toEqual({});
    expect(readStopped('[1]', NOW)).toEqual({});
    expect(readStopped(null, NOW)).toEqual({});
  });
});

// ── the bridge: a held Stop ──

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});
async function until(pred: () => boolean, what: string, ms = 6000) {
  const start = Date.now();
  while (!pred()) {
    if (Date.now() - start > ms) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 2));
  }
}
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));
const users = (rt: SessionRuntime) => rt.items.filter((i): i is UserItem => i.type === 'user');
const REFACTOR = 'Refactor the session expiry logic out of the auth middleware';

async function demo() {
  const home = mkdtempSync(path.join(tmpdir(), 'sable-stop-all-'));
  cleanups.push(() => rmSync(home, { recursive: true, force: true }));
  const app = new App({ home, providers: [(ctx) => new DemoProvider(ctx, { speed: 0 })], quiet: true });
  cleanups.push(() => app.dispose());
  const make = async () => {
    const snap = await app.call('session.create', { provider: 'demo', cwd: path.join(home, 'relay-api'), mode: 'default' });
    return app.runtime(snap.session.id);
  };
  return { app, make };
}

describe('a Stop of every chat at once', () => {
  it('holds the queue of each chat it stops, and "Continue" carries on and lets the queue go after it', async () => {
    const h = await demo();
    const a = await h.make();
    const b = await h.make();
    for (const rt of [a, b]) {
      await h.app.call('session.send', { sessionId: rt.id, text: REFACTOR });
      await until(() => rt.snapshot().permissions.length === 1, 'permission');
    }
    expect(await h.app.call('session.send', { sessionId: a.id, text: 'and the tests' })).toMatchObject({ queued: true });
    // What the window does for "Stop all chats": each chat's own Stop, held.
    await Promise.all([a, b].map((rt) => h.app.call('session.interrupt', { sessionId: rt.id, hold: true })));
    await until(() => !a.turnActive && !b.turnActive, 'both turns end');
    await tick(80);
    // Nothing goes by itself: the queued message waits, and the tray's head says the queue is paused.
    expect(a.turnActive).toBe(false);
    expect(a.queue.map((q) => q.text)).toEqual(['and the tests']);
    expect(a.meta.queuePaused).toBe('ended');
    expect(users(a).some((u) => u.text === 'and the tests' && u.state === 'sent')).toBe(false);
    expect(b.meta.queuePaused).toBeUndefined();
    expect(b.meta.status).not.toBe('running');

    // Resume: the person's own word. The chat works again and the queue goes on after that turn.
    expect(await h.app.call('session.send', { sessionId: a.id, text: 'Continue' })).toMatchObject({ ok: true });
    await until(() => users(a).some((u) => u.text === 'Continue'), 'Continue is in the conversation');
    expect(a.meta.queuePaused).toBeUndefined();
  });

  it("leaves a chat's own Stop as it was: its queue goes on", async () => {
    const h = await demo();
    const a = await h.make();
    await h.app.call('session.send', { sessionId: a.id, text: REFACTOR });
    await until(() => a.snapshot().permissions.length === 1, 'permission');
    await h.app.call('session.send', { sessionId: a.id, text: 'hi again' });
    await h.app.call('session.interrupt', { sessionId: a.id });
    await until(() => users(a).some((u) => u.text === 'hi again' && u.state === 'sent'), 'the queued message goes');
    expect(a.meta.queuePaused).toBeUndefined();
  });

  it("the tray's Resume lets a held queue go", async () => {
    const h = await demo();
    const a = await h.make();
    await h.app.call('session.send', { sessionId: a.id, text: REFACTOR });
    await until(() => a.snapshot().permissions.length === 1, 'permission');
    await h.app.call('session.send', { sessionId: a.id, text: 'hi again' });
    await h.app.call('session.interrupt', { sessionId: a.id, hold: true });
    await until(() => !a.turnActive, 'turn ends');
    await tick(40);
    expect(a.meta.queuePaused).toBe('ended');
    expect(await h.app.call('queue.resume', { sessionId: a.id })).toEqual({ ok: true });
    await until(() => users(a).some((u) => u.text === 'hi again' && u.state === 'sent'), 'the queue goes on when resumed');
  });
});

describe('where it is offered', () => {
  const src = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
  it('one command in the palette, asked once in place, and the way back', () => {
    const items = src('../src/features/palette/items.ts');
    expect(items).toMatch(/'stop-all', 'Stop all chats'[^\n]*confirm: confirmWords\(working\)/);
    expect(items).toMatch(/'resume-all'/);
    const palette = src('../src/features/palette/Palette.tsx');
    expect(palette).toMatch(/item\.confirm && armed !== item\.id/);
    // Each chat's Stop is the held one, and Resume is the person's own word.
    const store = src('../src/features/stopall/stopped.ts');
    expect(store).toMatch(/'session\.interrupt', \{ sessionId: s\.id, hold: true \}/);
    expect(store).toMatch(/sendMessage\(sessionId, 'Continue'\)/);
  });
});
