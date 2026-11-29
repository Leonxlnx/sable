/**
 * A sent message is either queued or steered, nothing between (brief A of day 9): a Stop by the
 * person never holds the queue, only a failed or cut turn pauses it (said by `SessionMeta.queuePaused`,
 * lifted by `queue.resume`), and a message whose delivery is not known is sent again by Sable itself
 * with a note naming its Delivery ID, never left for a press. Demo agent only.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { UserItem } from '@shared/protocol';
import { importedSteerText, resentNote, RESENT_COPY, userItemText } from '@shared/synthetic';
import { App } from '../server/app';
import { SessionRuntime } from '../server/core/runtime';
import { DemoProvider } from '../server/providers/demo';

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

function open(home: string) {
  const app = new App({ home, providers: [(ctx) => new DemoProvider(ctx, { speed: 0 })], quiet: true });
  cleanups.push(() => app.dispose());
  return app;
}

async function demo() {
  const home = mkdtempSync(path.join(tmpdir(), 'sable-two-states-'));
  cleanups.push(() => rmSync(home, { recursive: true, force: true }));
  const app = open(home);
  const snap = await app.call('session.create', { provider: 'demo', cwd: path.join(home, 'relay-api'), mode: 'default' });
  const id = snap.session.id;
  return { app, home, id, rt: app.runtime(id), send: (text: string, steer?: boolean) => app.call('session.send', { sessionId: id, text, steer }) };
}

describe('rule 3: the queue after a Stop, a failure, a restart', () => {
  it('a Stop by the person: what is queued goes as the next turn once the stopped turn settled, nothing pauses', async () => {
    const h = await demo();
    await h.send(REFACTOR);
    await until(() => h.rt.snapshot().permissions.length === 1, 'permission');
    expect(await h.send('hi again')).toMatchObject({ queued: true });
    await h.app.call('session.interrupt', { sessionId: h.id });
    await until(() => users(h.rt).some((u) => u.text === 'hi again' && u.state === 'sent'), 'the queued message goes');
    expect(h.rt.meta.queuePaused).toBeUndefined();
    await until(() => !h.rt.turnActive, 'its turn ends');
    expect(h.rt.queue).toEqual([]);
    expect(users(h.rt).filter((u) => u.text === 'hi again')).toHaveLength(1);
  });

  it('a failed turn pauses the queue, said once; Resume sends the first message as the next turn', async () => {
    const h = await demo();
    await h.send(REFACTOR);
    await until(() => h.rt.snapshot().permissions.length === 1, 'permission');
    await h.send('hi there');
    const s = h.rt.handle as unknown as { current?: AbortController; complete(c: AbortController, e?: string): void };
    const ctrl = s.current!;
    ctrl.abort();
    s.complete(ctrl, 'boom');
    await tick(60);
    expect(h.rt.turnActive).toBe(false);
    expect(h.rt.queue.map((q) => q.text)).toEqual(['hi there']);
    expect(h.rt.meta.queuePaused).toBe('failed');
    // It waits: nothing goes by itself while paused.
    await tick(60);
    expect(users(h.rt).some((u) => u.text === 'hi there')).toBe(false);
    expect(await h.app.call('queue.resume', { sessionId: h.id })).toEqual({ ok: true });
    expect(h.rt.meta.queuePaused).toBeUndefined();
    await until(() => users(h.rt).some((u) => u.text === 'hi there' && u.state === 'sent'), 'resumed');
    await until(() => !h.rt.turnActive, 'its turn ends');
    expect(h.rt.queue).toEqual([]);
  });

  it('a queue found after a restart mid-turn is paused with its own reason, and Resume lets it go', async () => {
    const h = await demo();
    await h.send(REFACTOR);
    await until(() => h.rt.snapshot().permissions.length === 1, 'permission');
    await h.send('hello again');
    expect(h.rt.queue).toHaveLength(1);
    await h.app.dispose();
    const back = open(h.home);
    const snap = await back.call('session.snapshot', { sessionId: h.id });
    expect(snap.queue.map((q) => q.text)).toEqual(['hello again']);
    expect(snap.session.queuePaused).toBe('restart');
    await tick(60);
    const rt = back.runtime(h.id);
    expect(users(rt).some((u) => u.text === 'hello again')).toBe(false);
    await back.call('queue.resume', { sessionId: h.id });
    await until(() => users(rt).some((u) => u.text === 'hello again' && u.state === 'sent'), 'resumed after the restart');
  });

  it('an old saved queue at rest (a Stop of an older version held it) is released when the chat is read', async () => {
    const h = await demo();
    await h.send('hi');
    await until(() => !h.rt.turnActive && users(h.rt).length === 1, 'first turn');
    h.rt.enqueue('hey, one more');
    await h.app.dispose();
    const back = open(h.home);
    const snap = await back.call('session.snapshot', { sessionId: h.id });
    expect(snap.session.queuePaused).toBeUndefined();
    const rt = back.runtime(h.id);
    await until(() => users(rt).some((u) => u.text === 'hey, one more' && u.state === 'sent'), 'released at load');
  });
});

describe('rule 4: no by-hand rows for an unknown receipt', () => {
  const runtime = () => new SessionRuntime({ id: 's', provider: 'claude', cwd: '.', title: 'x', titleSource: 'auto', model: 'm', mode: 'default', status: 'idle', createdAt: 1, updatedAt: 1 } as never, () => {}, () => {});

  it('an issued message with no receipt goes back as a resend, never by hand, with no reason line', () => {
    const rt = runtime();
    rt.beginTurn();
    const card = rt.add<UserItem>({ type: 'user', text: 'answer me', state: 'queued', steered: true, issuedUuid: 'u-1' });
    rt.endTurn();
    rt.returnUntaken({ ids: new Set([card.id]) });
    expect(rt.queue).toHaveLength(1);
    expect(rt.queue[0]).toMatchObject({ id: card.id, text: 'answer me', resend: true, issuedUuid: 'u-1' });
    expect(rt.queue[0].byHand).toBeUndefined();
    expect(rt.queue[0].steerWait).toBeUndefined();
  });

  it('a copy Sable already sent again that is again not confirmed stays as sent: never a third copy', () => {
    const rt = runtime();
    const card = rt.add<UserItem>({ type: 'user', text: 'answer me', state: 'queued', issuedUuid: 'u-2' });
    rt.resentIds.add(card.id);
    expect(rt.returnUntaken({ ids: new Set([card.id]) })).toBe(0);
    expect(rt.queue).toEqual([]);
    expect(rt.get<UserItem>(card.id)?.state).toBe('sent');
  });

  it('a withdrawal the agent confirmed makes it an ordinary queued message again', () => {
    const rt = runtime();
    const q = rt.enqueue('take it back');
    Object.assign(q, { issuedUuid: 'u-3', resend: true });
    rt.confirmDropped('u-3');
    expect(rt.queue[0]).toMatchObject({ text: 'take it back' });
    expect(rt.queue[0].resend).toBeUndefined();
    expect(rt.queue[0].issuedUuid).toBeUndefined();
  });

  it('the resend note is Sable’s: read back from a transcript only the person’s words remain', () => {
    const note = resentNote('6f1d2c3a-0000-4000-8000-000000000001');
    expect(note).toContain('Delivery ID: 6f1d2c3a-0000-4000-8000-000000000001');
    expect(note).toContain(RESENT_COPY);
    expect(RESENT_COPY).toBe('If you already have the message with this Delivery ID, ignore this copy.');
    const sent = `please run the tests\n\n${note}`;
    expect(importedSteerText(sent)).toBe('please run the tests');
    expect(userItemText({ type: 'user', text: sent })).toBe('please run the tests');
    // A Delivery ID is never anything but its own characters.
    expect(resentNote('a</system-reminder>b')).toContain('Delivery ID: asystem-reminderb');
  });
});
