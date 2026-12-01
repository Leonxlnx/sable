/**
 * The shell answers a page's alert, confirm or prompt by itself while an agent's tool works that page
 * (electron/main.ts `agentHands`). The window says when a tool starts and ends (browser-agent.ts
 * `hands`): also for a page view that attached after the tool began (the open that made the view, a
 * page brought back behind the window), and never "ended" while another tool still works the page.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { BrowserAnswer, SessionMeta } from '@shared/protocol';
import { SessionRuntime } from '../server/core/runtime';
import { runBrowserTool } from '../server/providers/browser-tool';
import { useStore } from '@/state/store';
import { activeTab, setPage } from '@/features/rail/browser-store';
import type { PageController } from '@/features/rail/browser-agent';

const actions = vi.hoisted(() => ({ respondBrowser: vi.fn(), reportBrowserPage: vi.fn(), listSignIns: vi.fn() }));
vi.mock('@/state/actions', () => actions);

const told = vi.fn();
let agent: typeof import('@/features/rail/browser-agent');
const offs: (() => void)[] = [];

beforeAll(async () => {
  vi.stubGlobal('window', { sableDesktop: { browser: { agent: told } } });
  agent = await import('@/features/rail/browser-agent');
  vi.unstubAllGlobals();
});
afterEach(() => {
  for (const off of offs.splice(0)) off();
  vi.unstubAllGlobals();
  told.mockClear();
});

let seq = 0;
function chat() {
  const id = `hands-${++seq}`;
  const meta: SessionMeta = { id, provider: 'demo', cwd: '/x', title: '', titleSource: 'auto', model: '', mode: 'default', status: 'idle', createdAt: 0, updatedAt: 0, usage: { inputTokens: 0, outputTokens: 0, turns: 0 } };
  const rt = new SessionRuntime(meta, (e) => {
    if (e.type === 'browser.request') void agent.handleBrowserRequest(e.request);
  }, () => {});
  actions.respondBrowser.mockImplementation((_s: string, request: string, answer: BrowserAnswer) => rt.answerBrowser(request, answer));
  useStore.getState().setUi({ activeSessionId: id });
  return { id, rt };
}

/** A page whose reads wait for the test, and whose view is known to the shell only once `view.id` is set. */
function page(id: string) {
  const view = { id: 0 };
  const gates: (() => void)[] = [];
  const c: PageController = {
    sessionId: id, tabId: activeTab(id), url: () => 'http://localhost:4599/a', guestId: () => view.id,
    read: vi.fn(() => new Promise<{ title: string; text: string; length: number }>((r) => gates.push(() => r({ title: 'A page', text: 'Text.', length: 5 })))),
    capture: vi.fn(async () => ''), run: vi.fn(async () => null), key: vi.fn(async () => false), history: vi.fn(() => false),
  };
  setPage(c.tabId, { url: c.url(), title: 'A page', loading: false, viewDoc: 1, logDoc: 1, loadedLog: 1 });
  offs.push(agent.registerPage(c));
  return { c, view, gates };
}
const settle = async (pred: () => boolean) => {
  for (let i = 0; i < 400 && !pred(); i++) await new Promise((r) => setTimeout(r, 5));
  expect(pred()).toBe(true);
};

describe('the shell knows a tool works the page', () => {
  it('also for a view that attached after the tool began', async () => {
    vi.stubGlobal('location', new URL('http://localhost:4598/'));
    const { id, rt } = chat();
    const { c, view, gates } = page(id);
    const reading = runBrowserTool(rt, 'read', {});
    await settle(() => gates.length === 1);
    // The view was not attached when the tool began: nothing could be said yet.
    expect(told).not.toHaveBeenCalled();
    view.id = 7;
    agent.pageAttached(c.tabId);
    expect(told.mock.calls).toEqual([[7, true]]);
    gates[0]();
    expect((await reading).ok).toBe(true);
    expect(told.mock.calls).toEqual([[7, true], [7, false]]);
    // With no tool at work an attaching view says nothing.
    told.mockClear();
    agent.pageAttached(c.tabId);
    expect(told).not.toHaveBeenCalled();
  });

  it('until the last of two tools on one page has ended', async () => {
    vi.stubGlobal('location', new URL('http://localhost:4598/'));
    const { id, rt } = chat();
    const { view, gates } = page(id);
    view.id = 9;
    const first = runBrowserTool(rt, 'read', {});
    const second = runBrowserTool(rt, 'read', {});
    await settle(() => gates.length === 2);
    gates[0]();
    await first;
    expect(told.mock.calls.some(([, on]) => on === false)).toBe(false);
    gates[1]();
    await second;
    expect(told.mock.calls.at(-1)).toEqual([9, false]);
    expect(told.mock.calls.filter(([, on]) => on === false)).toHaveLength(1);
  });
});
