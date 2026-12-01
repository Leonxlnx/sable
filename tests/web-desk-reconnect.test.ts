/**
 * The desk transport (src/web/bridge-web.ts) never stays dead on a connection that says it is open:
 * a first hello that failed is asked again (and the wire checked), a wire replaced with no "offline"
 * between is a reconnect for the window, and the page coming back in front wakes the connection.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => {
  type L = () => void;
  const f = {
    state: 'unpaired' as string,
    calls: [] as { method: string; params: unknown; resolve: (v: unknown) => void; reject: (e: unknown) => void }[],
    events: new Set<(e: unknown) => void>(),
    opens: new Set<L>(),
    states: new Set<L>(),
    checks: 0,
    wakes: 0,
    sleeps: 0,
    init: async () => {},
    on(l: (e: unknown) => void) { f.events.add(l); return () => f.events.delete(l); },
    onOpen(l: L) { f.opens.add(l); return () => f.opens.delete(l); },
    onState(l: L) { f.states.add(l); return () => f.states.delete(l); },
    call(method: string, params: unknown) { return new Promise((resolve, reject) => f.calls.push({ method, params, resolve, reject })); },
    check() { f.checks++; },
    wake() { f.wakes++; },
    sleep() { f.sleeps++; },
    set(s: string) { f.state = s; for (const l of f.states) l(); if (s === 'open') for (const l of f.opens) l(); },
  };
  return f;
});
vi.mock('../mobile/src/lib/conn', () => ({ conn: fake }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  fake.calls.length = 0;
  fake.checks = fake.wakes = fake.sleeps = 0;
  fake.events.clear();
  fake.opens.clear();
  fake.states.clear();
  fake.state = 'unpaired';
});

describe('the desk transport on a connection that says open', () => {
  it('asks the hello again after one that failed, checks the wire, and then serves what waited', async () => {
    vi.useFakeTimers();
    const doc = { hidden: false, listeners: [] as (() => void)[], addEventListener(_t: string, l: () => void) { doc.listeners.push(l); } };
    vi.stubGlobal('document', doc);
    vi.stubGlobal('location', { replace: vi.fn() });
    const { Bridge } = await import('../src/web/bridge-web');
    const b = new Bridge();
    const statuses: string[] = [];
    b.onStatus((s) => statuses.push(s));
    b.start();
    // Before the first hello nothing of the desktop's is offered (History showed for the seconds a page waited).
    const { mayCall, may } = await import('../src/lib/remote');
    expect([mayCall('history.list'), mayCall('session.send'), may('send')]).toEqual([false, false, false]);
    fake.set('open');
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.calls.map((c) => c.method)).toEqual(['app.hello']);
    const waited = b.call('session.snapshot', { sessionId: 's1', page: 'end' });
    // The desktop was slow, or the socket died without a word: the hello times out on a wire still in use.
    fake.calls[0].reject(new Error('timeout'));
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.checks).toBe(1);
    expect(statuses).toEqual([]);
    // Not at once, and only this once per failure.
    await vi.advanceTimersByTimeAsync(Bridge.HELLO_RETRY_MS - 1);
    expect(fake.calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2);
    expect(fake.calls.map((c) => c.method)).toEqual(['app.hello', 'app.hello']);
    expect(fake.calls[1].params).toEqual({ ui: 'desk' });
    fake.calls[1].resolve({ sessions: [], remote: { send: true } });
    await vi.advanceTimersByTimeAsync(0);
    expect(statuses).toEqual(['open']);
    expect(fake.calls.map((c) => c.method)).toEqual(['app.hello', 'app.hello', 'session.snapshot']);
    fake.calls[2].resolve({ items: [] });
    await expect(waited).resolves.toEqual({ items: [] });

    // A retry is dropped when the wire went meanwhile: the next wire asks its own hello, once.
    fake.set('offline');
    fake.set('open');
    await vi.advanceTimersByTimeAsync(0);
    fake.calls[3].reject(new Error('timeout'));
    await vi.advanceTimersByTimeAsync(0);
    fake.set('offline');
    await vi.advanceTimersByTimeAsync(Bridge.HELLO_RETRY_MAX_MS);
    expect(fake.calls).toHaveLength(4);

    // The page goes behind and comes back: the connection is told both, so a dead socket is found.
    doc.hidden = true;
    for (const l of doc.listeners) l();
    doc.hidden = false;
    for (const l of doc.listeners) l();
    expect([fake.sleeps, fake.wakes]).toEqual([1, 1]);
  });

  it('a wire replaced with no offline between is a reconnect for the window', async () => {
    vi.stubGlobal('location', { replace: vi.fn() });
    const { Bridge } = await import('../src/web/bridge-web');
    const b = new Bridge();
    const statuses: string[] = [];
    b.onStatus((s) => statuses.push(s));
    b.start();
    fake.set('open');
    await Promise.resolve();
    fake.calls[0].resolve({ sessions: [], remote: {} });
    await new Promise((r) => setTimeout(r, 0));
    expect(statuses).toEqual(['open']);
    // The connection's wake put a new socket in while the old one kept the screen: the state never left "open".
    fake.set('open');
    await Promise.resolve();
    expect(statuses).toEqual(['open', 'closed']);
    expect(fake.calls.map((c) => c.method)).toEqual(['app.hello', 'app.hello']);
    fake.calls[1].resolve({ sessions: [], remote: {} });
    await new Promise((r) => setTimeout(r, 0));
    // The window reads its hello and the chat on screen again (store.ts does so on every "open").
    expect(statuses).toEqual(['open', 'closed', 'open']);
  });

  // A socket that died without a word (the tablet changed networks, the computer slept) never closes: the
  // page stood on "Working" until something was asked. A quiet wire is asked while the page is in front.
  it('asks a wire that has gone quiet whether it lives, only in front, and never while events come', async () => {
    vi.useFakeTimers();
    const doc = { hidden: false, addEventListener() {} };
    vi.stubGlobal('document', doc);
    vi.stubGlobal('location', { replace: vi.fn() });
    const { Bridge } = await import('../src/web/bridge-web');
    const b = new Bridge();
    b.start();
    fake.set('open');
    await vi.advanceTimersByTimeAsync(0);
    fake.calls[0].resolve({ sessions: [], remote: {} });
    await vi.advanceTimersByTimeAsync(0);
    expect(b.status).toBe('open');
    // Events keep it quiet.
    for (let i = 0; i < 6; i++) {
      await vi.advanceTimersByTimeAsync(Bridge.QUIET_MS / 2);
      for (const l of fake.events) l({ type: 'session.updated', id: 's', patch: {} });
    }
    expect(fake.checks).toBe(0);
    // Nothing for the whole span: one question, and the next only after another span.
    await vi.advanceTimersByTimeAsync(Bridge.QUIET_MS * 1.4);
    expect(fake.checks).toBe(1);
    await vi.advanceTimersByTimeAsync(Bridge.QUIET_MS / 3);
    expect(fake.checks).toBe(1);
    // While a call waits for its answer (a message just sent) the wire is asked sooner.
    await vi.advanceTimersByTimeAsync(Bridge.QUIET_MS / 3);
    const sent = b.call('session.send', { sessionId: 's', text: 'hi' } as never);
    await vi.advanceTimersByTimeAsync(Bridge.BUSY_QUIET_MS / 2 + 1);
    expect(fake.checks).toBe(2);
    fake.calls[fake.calls.length - 1].resolve({ ok: true });
    await sent;
    fake.checks = 1;
    // Behind another tab nothing is asked (the wake on return does that).
    doc.hidden = true;
    await vi.advanceTimersByTimeAsync(Bridge.QUIET_MS * 3);
    expect(fake.checks).toBe(1);
    doc.hidden = false;
    await vi.advanceTimersByTimeAsync(Bridge.BUSY_QUIET_MS / 2 + 1);
    expect(fake.checks).toBe(2);
    // A call nobody answered asks at once.
    const lost = b.call('session.context', { sessionId: 's' }, 1000);
    lost.catch(() => {});
    await vi.advanceTimersByTimeAsync(1001);
    await expect(lost).rejects.toThrow(/timed out/);
    expect(fake.checks).toBe(3);
  });
});
