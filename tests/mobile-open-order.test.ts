/**
 * The phone's opens of one chat (review of 0.2.77, UI findings 1 and 10):
 * - a search hit opens a page around its message (`openAt`); a reconnect's refresh or a stale page
 *   (`openSession` in the background) must not put the newest page in its place, whichever answer
 *   comes back last, and an older open's late answer never replaces a newer one;
 * - a desktop from before pages makes the phone use whole snapshots, but only for that desktop: a new
 *   pairing or a new connection asks for pages again.
 */
import { describe, expect, it, vi } from 'vitest';
import type { SessionMeta } from '@shared/protocol';

type Pending = { method: string; params: Record<string, unknown>; resolve: (v: unknown) => void; reject: (e: Error) => void };

const fake = vi.hoisted(() => ({
  calls: [] as Pending[],
  hold: false,
  noPages: false,
  stateFns: [] as (() => void)[],
  conn: {
    state: 'open',
    pairing: undefined as unknown,
    on: () => {},
    onState: (f: () => void) => void fake.stateFns.push(f),
    call: (method: string, params: Record<string, unknown>): Promise<unknown> =>
      new Promise((resolve, reject) => {
        const call = { method, params, resolve, reject };
        fake.calls.push(call);
        if (method === 'app.hello') return resolve({ sessions: [fake.meta('a')], providers: [], projects: [], version: 'test' });
        if (method === 'usage.limits') return resolve([]);
        if (method === 'phone.tail' && fake.noPages) return reject(new Error('Not available from the phone'));
        if (method === 'session.snapshot') return resolve(fake.page('a', ['n1', 'n2']));
        if (!fake.hold) call.resolve(method === 'phone.tail' ? fake.page('a', ['n1', 'n2']) : undefined);
      }),
  },
  meta: (id: string) => ({ id, title: id, provider: 'demo', cwd: '/x', status: 'idle', createdAt: 1, updatedAt: 1 }) as unknown as SessionMeta,
  page: (id: string, ids: string[], more: Record<string, unknown> = {}) => ({
    session: fake.meta(id),
    items: ids.map((i) => ({ id: i, type: 'text', text: i, ts: 1 })),
    permissions: [],
    questions: [],
    queue: [],
    todos: [],
    ...more,
  }),
}));
vi.mock('../mobile/src/lib/conn', () => ({ conn: fake.conn }));
vi.mock('../mobile/src/lib/native', () => ({
  clearAnsweredNote: () => {},
  clearChatNotifications: () => {},
  clearShortcuts: () => {},
  loadPref: async (_k: string, f: unknown) => f,
  durable: async () => {},
}));
vi.mock('@desk/features/timeline/lead-in', async () => await import('../src/features/timeline/lead-in'));

const mem = new Map<string, string>();
vi.stubGlobal('localStorage', {
  get length() {
    return mem.size;
  },
  key: (i: number) => [...mem.keys()][i] ?? null,
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, String(v)),
  removeItem: (k: string) => void mem.delete(k),
});
vi.stubGlobal('window', globalThis);
vi.stubGlobal('requestAnimationFrame', (f: () => void) => setTimeout(f, 0));
vi.stubGlobal('cancelAnimationFrame', (h: ReturnType<typeof setTimeout>) => clearTimeout(h));

type Store = {
  refresh: (open: string[]) => Promise<{ complete: boolean }>;
  openSession: (id: string, to?: string, background?: boolean) => Promise<void>;
  openAt: (id: string, itemId: string) => Promise<'here' | 'gone'>;
  closeGap: (id: string) => Promise<void>;
  forgetDesktop: () => void;
  getState: () => { data: Record<string, { roots: string[]; next?: string; items: Record<string, unknown> }> };
};
// By a name in a variable: the root type-check does not follow it into the phone's own aliases.
const STORE = '../mobile/src/lib/store';
const load = async () => (await import(/* @vite-ignore */ STORE)) as Store;
const flush = () => new Promise((r) => setTimeout(r, 0));
const tail = (pred: (p: Pending) => boolean) => fake.calls.filter((c) => c.method === 'phone.tail').find(pred)!;
const AROUND = fake.page('a', ['old1', 'hit', 'old2'], { at: 'hit', next: 'old2', cursor: 'old1' });

describe('a chat opened at a search hit', () => {
  it('keeps the hit when a reconnect reads the chat again and its newest page answers last', async () => {
    const s = await load();
    fake.hold = true;
    fake.calls.length = 0;
    const opened = s.openAt('a', 'hit');
    const refreshed = s.refresh(['a']);
    await flush();
    await flush();
    tail((c) => c.params.around === 'hit').resolve(AROUND);
    expect(await opened).toBe('here');
    // The reconnect's own read of the newest page, if it asked at all, answers after the hit landed.
    for (const c of fake.calls.filter((x) => x.method === 'phone.tail' && !x.params.around)) c.resolve(fake.page('a', ['n1', 'n2']));
    await refreshed;
    await flush();
    expect(s.getState().data.a.roots).toEqual(['old1', 'hit', 'old2']);
    expect(s.getState().data.a.next).toBe('old2');
    // A stale page later on leaves the window alone as well: the pages to the newest come as the person reads on.
    fake.hold = false;
    await s.openSession('a', undefined, true);
    expect(s.getState().data.a.roots).toEqual(['old1', 'hit', 'old2']);
  });

  it("an older open's late answer never replaces the newest the person asked for", async () => {
    const s = await load();
    fake.hold = true;
    fake.calls.length = 0;
    const opened = s.openAt('a', 'deep');
    // "Jump to the newest" while the hit's page is on its way.
    const newest = s.openSession('a');
    await flush();
    tail((c) => !c.params.around).resolve(fake.page('a', ['n1', 'n2']));
    await newest;
    tail((c) => c.params.around === 'deep').resolve(fake.page('a', ['x1', 'deep', 'x2'], { at: 'deep', next: 'x2', cursor: 'x1' }));
    await opened;
    expect(s.getState().data.a.roots).toEqual(['n1', 'n2']);
    fake.hold = false;
  });
});

describe('a chat opened at a search hit, after a reconnect (review U3)', () => {
  it('reads its window again around the hit, without moving it, so the desktop streams it again', async () => {
    const s = await load();
    fake.hold = true;
    fake.calls.length = 0;
    const page = (text: string) => fake.page('a', ['o1', 'hit3', 'o2'], { at: 'hit3', next: 'o2', cursor: 'o1', items: [
      { id: 'o1', type: 'text', text, ts: 1 },
      { id: 'hit3', type: 'text', text: 'hit3', ts: 1 },
      { id: 'o2', type: 'text', text: 'o2', ts: 1 },
    ] });
    const opened = s.openAt('a', 'hit3');
    await flush();
    tail((c) => c.params.around === 'hit3').resolve(page('o1'));
    expect(await opened).toBe('here');
    fake.calls.length = 0;
    // The connection came back: the list and the open chats are read again.
    const refreshed = s.refresh(['a']);
    await flush();
    await flush();
    const again = tail((c) => c.params.around === 'hit3');
    expect(again).toBeDefined();
    expect(again.params.peek).toBeUndefined();
    again.resolve({ ...page('o1, finished meanwhile'), items: [...page('o1, finished meanwhile').items, { id: 'kid', parentId: 'o2', type: 'tool', name: 'Bash', kind: 'bash', title: 'x', status: 'done', detail: {}, ts: 1 }] });
    await refreshed;
    await flush();
    const d = s.getState().data.a as unknown as { roots: string[]; next?: string; items: Record<string, { text?: string }>; children: Record<string, string[]> };
    expect(d.roots).toEqual(['o1', 'hit3', 'o2']);
    expect(d.next).toBe('o2');
    expect(d.items.o1.text).toBe('o1, finished meanwhile');
    expect(d.children.o2).toEqual(['kid']);
    fake.hold = false;
  });
});

describe('a chat opened at a search hit, after a reconnect: what waits and the queue (review 0.3.0, mobile 3)', () => {
  it("takes the page's prompts, queue and todos while the window stays at the hit", async () => {
    const s = await load();
    fake.hold = true;
    fake.calls.length = 0;
    const perm = { id: 'p1', sessionId: 'a', toolName: 'Bash', title: 'Run it', options: [] };
    const row = { id: 'q1', text: 'queued then', createdAt: 1 };
    const page = (more: Record<string, unknown>) => fake.page('a', ['h1', 'hit4', 'h2'], { at: 'hit4', next: 'h2', cursor: 'h1', ...more });
    const opened = s.openAt('a', 'hit4');
    await flush();
    tail((c) => c.params.around === 'hit4').resolve(page({ permissions: [perm], queue: [row], queueTotal: 12, todos: [{ content: 'a', status: 'pending' }] }));
    expect(await opened).toBe('here');
    const before = s.getState().data.a as unknown as { permissions: unknown[]; queue: unknown[]; queueTotal?: number };
    expect(before.permissions).toHaveLength(1);
    expect(before.queue).toHaveLength(1);
    fake.calls.length = 0;
    // Disconnected meanwhile: the permission was answered and the queue sent on the desktop.
    const refreshed = s.refresh(['a']);
    await flush();
    await flush();
    tail((c) => c.params.around === 'hit4').resolve(page({ permissions: [], queue: [], todos: [] }));
    await refreshed;
    await flush();
    const d = s.getState().data.a as unknown as { roots: string[]; next?: string; permissions: unknown[]; queue: unknown[]; queueTotal?: number; todos: unknown[] };
    expect(d.roots).toEqual(['h1', 'hit4', 'h2']);
    expect(d.next).toBe('h2');
    expect(d.permissions).toEqual([]);
    expect(d.queue).toEqual([]);
    expect(d.queueTotal).toBeUndefined();
    expect(d.todos).toEqual([]);
    expect((s.getState() as unknown as { pending: { permissions: unknown[] } }).pending.permissions).toEqual([]);
    fake.hold = false;
  });
});

describe('a desktop without pages', () => {
  it('is remembered for that desktop only: a new pairing or connection asks for pages again', async () => {
    const s = await load();
    fake.hold = false;
    fake.noPages = true;
    fake.calls.length = 0;
    await s.openSession('a');
    expect(fake.calls.map((c) => c.method)).toEqual(['phone.tail', 'session.snapshot']);
    fake.calls.length = 0;
    await s.openSession('a');
    expect(fake.calls.map((c) => c.method)).toEqual(['session.snapshot']);
    // Forgotten, and paired with a newer desktop.
    fake.noPages = false;
    s.forgetDesktop();
    fake.calls.length = 0;
    await s.openSession('a');
    expect(fake.calls.map((c) => c.method)).toEqual(['phone.tail']);
    // The same after a new connection to a desktop that was updated meanwhile.
    fake.noPages = true;
    await s.openSession('a');
    fake.noPages = false;
    fake.conn.state = 'closed';
    for (const f of fake.stateFns) f();
    fake.conn.state = 'open';
    for (const f of fake.stateFns) f();
    fake.calls.length = 0;
    await s.openSession('a');
    expect(fake.calls.map((c) => c.method)).toEqual(['phone.tail']);
  });
});
