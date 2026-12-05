/**
 * "While you were away" on the phone (brief N24; the rule is `shared/away.ts`, tested in
 * away.test.ts): the phone keeps its own ledger, makes a report only from a list the desktop has
 * just sent, counts a sign of the person at the desk as presence, and lets a row go when its chat
 * is opened.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { BridgeEvent, SessionMeta } from '@shared/protocol';
import { AWAY_MS, type AwayLedger } from '@shared/away';

const fake = vi.hoisted(() => ({
  heard: [] as ((e: BridgeEvent) => void)[],
  conn: {
    state: 'open',
    pairing: undefined as unknown,
    on: (l: (e: BridgeEvent) => void) => void fake.heard.push(l),
    onState: () => {},
    call: async (): Promise<unknown> => {
      throw new Error('nothing is asked of the desktop');
    },
  },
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
const docListeners = new Map<string, () => void>();
vi.stubGlobal('document', { visibilityState: 'visible', addEventListener: (type: string, l: () => void) => void docListeners.set(type, l), removeEventListener: () => {}, documentElement: { toggleAttribute: () => {} } });

// By a name in a variable: the root type-check does not follow it into the phone's own aliases.
const STORE = '../mobile/src/lib/store';
const AWAY = '../mobile/src/lib/away';
const NAV = '../mobile/src/lib/nav';
const SCREEN = '../mobile/src/lib/screen';
type Store = { setState: (p: Record<string, unknown>) => void; getState: () => { sessions: Record<string, SessionMeta> } };
type Away = { present: (now?: number) => void; startAway: () => void; awayLedger: () => AwayLedger; setAwayLedger: (l?: AwayLedger) => void; dismissAway: () => void };
const load = async () => ({
  store: (await import(/* @vite-ignore */ STORE)) as Store,
  away: (await import(/* @vite-ignore */ AWAY)) as Away,
  nav: ((await import(/* @vite-ignore */ NAV)) as { nav: { chat: (id: string) => void; reset: () => void } }).nav,
  screen: (await import(/* @vite-ignore */ SCREEN)) as { setScreen: (on: boolean) => void },
});

const meta = (id: string, more: Record<string, unknown> = {}) => ({ id, title: id, provider: 'demo', cwd: '/x', status: 'idle', createdAt: 1, updatedAt: 1, usage: { inputTokens: 0, outputTokens: 0, turns: 0 }, ...more }) as unknown as SessionMeta;
const sessions = (...list: SessionMeta[]) => Object.fromEntries(list.map((s) => [s.id, s]));
// Real time: a sign of presence owed is taken at the moment the desktop's list arrives.
const T0 = Date.now() - 9 * 3_600_000;

describe("the phone's own ledger", () => {
  it('makes a report only from a list the desktop has just sent', async () => {
    const { store, away } = await load();
    away.startAway();
    // Left at T0 with one chat at rest.
    store.setState({ sessions: sessions(meta('a')), loaded: true, fresh: true, conn: 'open' });
    away.setAwayLedger({ lastTouch: T0 - 120_000, base: {}, counts: {} });
    away.present(T0);
    expect(away.awayLedger().base.a).toMatchObject({ turns: 0, state: 'rest' });

    // Back hours later, the app opened from what it kept (not fresh): no report from old figures.
    store.setState({ sessions: sessions(meta('a')), loaded: true, fresh: false, conn: 'connecting' });
    away.present(T0 + 8 * 3_600_000);
    expect(away.awayLedger().report).toBeUndefined();
    expect(away.awayLedger().lastTouch).toBe(T0);

    // The desktop's list arrives: the sign of presence owed is taken with it.
    store.setState({ sessions: sessions(meta('a', { usage: { inputTokens: 0, outputTokens: 0, turns: 4 }, status: 'awaiting' })), loaded: true, fresh: true, conn: 'open' });
    await new Promise((r) => setTimeout(r, 250));
    const report = away.awayLedger().report!;
    expect(report.from).toBe(T0);
    expect(report.end.a).toMatchObject({ turns: 4, state: 'waiting' });
    // It lies in the pairing's own storage (a `sable.` key, erased by Forget).
    expect(JSON.parse(mem.get('sable.away.v1')!).report.from).toBe(T0);
  });

  it('lets a row go when its chat is opened, and the report with the last one', async () => {
    const { store, away, nav } = await load();
    away.startAway();
    store.setState({ sessions: sessions(meta('a'), meta('b')), loaded: true, fresh: true, conn: 'open' });
    nav.reset();
    away.setAwayLedger({ lastTouch: T0, base: {}, counts: {} });
    away.present(T0 + 60_000);
    store.setState({ sessions: sessions(meta('a', { usage: { inputTokens: 0, outputTokens: 0, turns: 1 } }), meta('b', { usage: { inputTokens: 0, outputTokens: 0, turns: 2 } })) });
    away.present(T0 + 60_000 + AWAY_MS);
    expect(Object.keys(away.awayLedger().report!.end)).toEqual(['a', 'b']);
    nav.chat('a');
    expect(away.awayLedger().report!.opened).toEqual(['a']);
    nav.chat('b');
    expect(away.awayLedger().report).toBeUndefined();
  });

  it('a sign of the person at the desk is presence here too, and Dismiss puts the card away', async () => {
    const { store, away, nav } = await load();
    away.startAway();
    nav.reset();
    store.setState({ sessions: sessions(meta('a', { unread: true })), loaded: true, fresh: true, conn: 'open' });
    const now = Date.now();
    // They were last seen 40 minutes ago; a turn has finished since.
    away.setAwayLedger({ lastTouch: now - 40 * 60_000, base: { a: { turns: 0, review: 0, account: 'default', state: 'rest', at: 1 } }, counts: {} });
    store.setState({ sessions: sessions(meta('a', { unread: true, usage: { inputTokens: 0, outputTokens: 0, turns: 1 } })) });
    // A limit card is counted from its event.
    for (const l of fake.heard) l({ type: 'item.added', sessionId: 'a', item: { id: 'n1', type: 'notice', variant: 'error', text: 'x', ts: now, limit: { provider: 'demo' } } } as unknown as BridgeEvent);
    expect(away.awayLedger().counts.a.limits).toEqual(['n1']);
    // The person writes at the desk: they are back, and the phone has its report for when it is picked up.
    for (const l of fake.heard) l({ type: 'item.added', sessionId: 'a', item: { id: 'u1', type: 'user', text: 'go on', ts: now, authored: true } } as unknown as BridgeEvent);
    const report = away.awayLedger().report!;
    expect(report.counts.a.limits).toEqual(['n1']);
    expect(report.end.a.turns).toBe(1);
    away.dismissAway();
    expect(away.awayLedger().report).toBeUndefined();
  });

  it('input counts only while the app is really on screen', async () => {
    const { store, away, screen } = await load();
    away.startAway();
    store.setState({ sessions: sessions(meta('a')), loaded: true, fresh: true, conn: 'open' });
    const then = Date.now() - 3 * 3_600_000;
    away.setAwayLedger({ lastTouch: then, base: {}, counts: {} });
    screen.setScreen(false);
    // PageLife shows the page for a moment while nobody looks: a stray event then is no presence.
    docListeners.get('pointerdown')?.();
    expect(away.awayLedger().lastTouch).toBe(then);
    screen.setScreen(true);
    expect(away.awayLedger().lastTouch).toBeGreaterThan(then);
  });
});

describe('where it stands', () => {
  const src = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  it('on home over the list, with the rule the desktop uses', () => {
    // 2.35: over Now (its name, then the panel of what waits and what works) and the list.
    expect(src('../mobile/src/screens/Home.tsx')).toMatch(/<AwaySlot \/>[\s\S]{0,1400}<LiveNow/);
    const card = src('../mobile/src/screens/Away.tsx');
    expect(card).toMatch(/from '@shared\/away'/);
    expect(card).toMatch(/While you were away/);
    expect(src('../mobile/src/lib/away.ts')).not.toMatch(/conn\.call/);
  });
});
