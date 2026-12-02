/**
 * The Browser tab belongs to the chat: a page opened in chat A never shows in chat B's Browser tab,
 * and B's `browser_*` tools never act on A's page. Tabs and pages are keyed by the chat's id
 * (browser-store.ts), the window answers a chat's tools only while that chat is on screen and only
 * with that chat's own tab (browser-agent.ts), and a page asked for one chat waits for that chat's
 * own Browser tab (`browserFor`, `wantedHere`).
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { BrowserAnswer, SessionMeta } from '@shared/protocol';
import { SessionRuntime } from '../server/core/runtime';
import { runBrowserTool } from '../server/providers/browser-tool';
import { useStore } from '@/state/store';
import { activeTab, getTabs, setPage, takeAsks, wantedHere } from '@/features/rail/browser-store';
import type { PageController } from '@/features/rail/browser-agent';

const actions = vi.hoisted(() => ({ respondBrowser: vi.fn(), reportBrowserPage: vi.fn(), listSignIns: vi.fn() }));
vi.mock('@/state/actions', () => actions);

let agent: typeof import('@/features/rail/browser-agent');
const offs: (() => void)[] = [];

beforeAll(async () => {
  vi.stubGlobal('window', { sableDesktop: { browser: {} } });
  agent = await import('@/features/rail/browser-agent');
  vi.unstubAllGlobals();
});

afterEach(() => {
  for (const off of offs.splice(0)) off();
  vi.unstubAllGlobals();
});

let seq = 0;
/** A chat whose runtime's browser requests are served by the real window handler, answers delivered in memory. */
function chat(name: string) {
  const id = `${name}-${++seq}`;
  const meta: SessionMeta = { id, provider: 'demo', cwd: '/x', title: '', titleSource: 'auto', model: '', mode: 'default', status: 'idle', createdAt: 0, updatedAt: 0, usage: { inputTokens: 0, outputTokens: 0, turns: 0 } };
  const rt = new SessionRuntime(meta, (e) => {
    if (e.type === 'browser.request') void agent.handleBrowserRequest(e.request);
  }, () => {});
  return { id, rt };
}

const runtimes = new Map<string, SessionRuntime>();
function answerInMemory() {
  actions.respondBrowser.mockImplementation((session: string, request: string, answer: BrowserAnswer) => runtimes.get(session)?.answerBrowser(request, answer));
}

/** A live page in chat `id`'s own tab, with spies on everything the agent can do to it. */
function pageIn(id: string, url: string) {
  const c: PageController = {
    sessionId: id, tabId: activeTab(id), url: () => url,
    read: vi.fn(async () => ({ title: 'A page', text: 'Text of A.', length: 10 })),
    capture: vi.fn(async () => ''), run: vi.fn(async () => null), key: vi.fn(async () => false), history: vi.fn(() => false),
  };
  setPage(c.tabId, { url, title: 'A page', loading: false, viewDoc: 1, logDoc: 1, loadedLog: 1 });
  offs.push(agent.registerPage(c));
  return c;
}

describe('the Browser tab per chat', () => {
  it('each chat has its own tabs: A\'s first tab is A\'s id, never B\'s', () => {
    const a = chat('a');
    const b = chat('b');
    expect(activeTab(a.id)).toBe(a.id);
    expect(activeTab(b.id)).toBe(b.id);
    expect(getTabs(b.id).ids).not.toContain(a.id);
  });

  it("B's tools never act on A's page, whichever chat is on screen", async () => {
    vi.stubGlobal('location', new URL('http://localhost:4598/'));
    answerInMemory();
    const a = chat('a');
    const b = chat('b');
    runtimes.set(a.id, a.rt);
    runtimes.set(b.id, b.rt);
    const pageA = pageIn(a.id, 'http://localhost:4599/a');

    // B on screen, A's page live: B's read finds no page of its own.
    useStore.getState().setUi({ activeSessionId: b.id });
    const fromB = await runBrowserTool(b.rt, 'read', {});
    expect(fromB.ok).toBe(false);
    expect(pageA.read).not.toHaveBeenCalled();

    // A on screen: B is told the tab shows another chat, and nothing touches A's page.
    useStore.getState().setUi({ activeSessionId: a.id });
    for (const op of ['read', 'screenshot', 'snapshot'] as const) {
      const r = await runBrowserTool(b.rt, op, {});
      expect(r.ok).toBe(false);
    }
    expect(pageA.read).not.toHaveBeenCalled();
    expect(pageA.capture).not.toHaveBeenCalled();
    expect(pageA.run).not.toHaveBeenCalled();

    // A's own read does reach A's page.
    const fromA = await runBrowserTool(a.rt, 'read', {});
    expect(fromA.ok).toBe(true);
    expect(pageA.read).toHaveBeenCalledOnce();
  });

  it("a page asked for chat A is not taken by chat B's Browser tab", () => {
    expect(wantedHere('http://localhost:3000/', 'A', 'A')).toBe(true);
    expect(wantedHere('http://localhost:3000/', 'A', 'B')).toBe(false);
    // Asked with no chat in view: the next Browser tab's.
    expect(wantedHere('http://localhost:3000/', null, 'B')).toBe(true);
    expect(wantedHere(undefined, 'B', 'B')).toBe(false);
  });

  it("an agent's browser_open in A while the person is in B keeps B's panel as it is and leaves the page for A", async () => {
    vi.useFakeTimers();
    vi.stubGlobal('location', new URL('http://localhost:4598/'));
    answerInMemory();
    const a = chat('a');
    const b = chat('b');
    runtimes.set(a.id, a.rt);
    runtimes.set(b.id, b.rt);
    useStore.getState().setUi({ activeSessionId: a.id, railOpen: false });
    const opened = runBrowserTool(a.rt, 'open', { url: 'http://localhost:4599/x' });
    await vi.advanceTimersByTimeAsync(0);
    // A's panel opened on its Browser tab for the page; then the person goes to B.
    expect(useStore.getState().ui).toMatchObject({ railOpen: true, railTab: 'browser' });
    useStore.getState().setUi({ activeSessionId: b.id });
    expect(useStore.getState().ui.railOpen).toBe(false);
    // The page is asked of A's own tab (browser-store.ts `askPage`): B's Browser tab finds nothing to take,
    // and the window's one slot for a wanted address (the person's links) is not used.
    expect(takeAsks(b.id)).toEqual([]);
    expect(useStore.getState().ui.browserUrl).toBeUndefined();
    await vi.advanceTimersByTimeAsync(40_000);
    const r = await opened;
    expect(r.ok).toBe(false);
    // Given up, the ask is withdrawn: it does not load later behind the answer.
    expect(takeAsks(a.id)).toEqual([]);
    vi.useRealTimers();
  });
});
