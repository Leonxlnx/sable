/**
 * The window's side of the agent's browser tools (src/features/rail/browser-agent.ts) with a made-up
 * page view: how quickly a tool answers, what it does when the chat's Browser tab is not there, when a
 * page does not answer, when a load is in flight, and what it passes on of what the page did by itself.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { BrowserAnswer, BrowserRequest, SessionMeta } from '@shared/protocol';
import { SessionRuntime } from '../server/core/runtime';
import { runBrowserTool } from '../server/providers/browser-tool';
import { useStore } from '@/state/store';
import { activeTab, closeTab, getPage, openTab, setPage } from '@/features/rail/browser-store';
import type { PageController } from '@/features/rail/browser-agent';
import { fakeView } from './browser-view-fake';

const actions = vi.hoisted(() => ({ respondBrowser: vi.fn(), reportBrowserPage: vi.fn(), listSignIns: vi.fn() }));
vi.mock('@/state/actions', () => actions);

/** Behind the window: what a test lets happen when a chat's pages are asked for there. */
const backstage = vi.hoisted(() => ({
  staged: new Set<string>(),
  onEnsure: undefined as undefined | ((id: string) => void),
  ensureBackstage: vi.fn(),
  inBackstage: vi.fn(),
  touchBackstage: vi.fn(),
}));
vi.mock('@/features/rail/browser-backstage', () => backstage);

let agent: typeof import('@/features/rail/browser-agent');
const offs: (() => void)[] = [];
const runtimes = new Map<string, SessionRuntime>();

beforeAll(async () => {
  vi.stubGlobal('window', { sableDesktop: { browser: {} } });
  agent = await import('@/features/rail/browser-agent');
  vi.unstubAllGlobals();
});

afterEach(() => {
  for (const off of offs.splice(0)) off();
  backstage.staged.clear();
  backstage.onEnsure = undefined;
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

let seq = 0;
function chat(name: string) {
  vi.stubGlobal('location', new URL('http://localhost:4598/'));
  backstage.ensureBackstage.mockImplementation(async (id: string) => {
    backstage.staged.add(id);
    backstage.onEnsure?.(id);
  });
  backstage.inBackstage.mockImplementation((id: string) => backstage.staged.has(id));
  actions.respondBrowser.mockImplementation((session: string, request: string, answer: BrowserAnswer) => runtimes.get(session)?.answerBrowser(request, answer));
  const id = `${name}-${++seq}`;
  const meta: SessionMeta = { id, provider: 'demo', cwd: '/x', title: '', titleSource: 'auto', model: '', mode: 'default', status: 'idle', createdAt: 0, updatedAt: 0, usage: { inputTokens: 0, outputTokens: 0, turns: 0 } };
  const seen: BrowserRequest[] = [];
  const rt = new SessionRuntime(
    meta,
    (e) => {
      if (e.type !== 'browser.request') return;
      seen.push(e.request);
      void agent.handleBrowserRequest(e.request);
    },
    () => {},
  );
  runtimes.set(id, rt);
  return { id, rt, seen };
}

/** A live page in the chat's tab. `run` answers Sable's page scripts (the first argument is the script). */
function pageIn(id: string, url: string, over: Partial<PageController> = {}) {
  const c: PageController = {
    sessionId: id,
    tabId: activeTab(id),
    url: () => url,
    read: vi.fn(async () => ({ title: 'A page', text: 'Text of the page.', length: 17 })),
    capture: vi.fn(async () => 'data:image/jpeg;base64,AAAA'),
    run: vi.fn(async () => ({ target: 'button "Save"', text: '', count: 0 })),
    key: vi.fn(async () => false),
    history: vi.fn(() => false),
    ...over,
  };
  setPage(c.tabId, { url, title: 'A page', loading: false, phase: 3, viewDoc: 1, logDoc: 1, loadedLog: 1, error: undefined, crashed: undefined, hung: undefined });
  offs.push(agent.registerPage(c));
  return c;
}

const URL_A = 'http://localhost:4599/a';

/** The window measures a picture by loading it: here it has no size to give. */
function stubImage() {
  vi.stubGlobal(
    'Image',
    class {
      onerror?: () => void;
      set src(_v: string) {
        queueMicrotask(() => this.onerror?.());
      }
    },
  );
}

describe('a tool answers when its work is done', () => {
  it('a read does not wait for the mark in the tab\'s bar, which stays its moment by itself', async () => {
    const a = chat('quick');
    useStore.getState().setUi({ activeSessionId: a.id });
    const c = pageIn(a.id, URL_A);
    const t0 = Date.now();
    const r = await runBrowserTool(a.rt, 'snapshot', {});
    expect(r.ok).toBe(true);
    expect(Date.now() - t0).toBeLessThan(agent.MARK_MS - 200);
    // The bar still names the step, and lets go of it by itself.
    expect(getPage(c.tabId).agent).toBe('snapshot');
    await new Promise((done) => setTimeout(done, agent.MARK_MS + 60));
    expect(getPage(c.tabId).agent).toBeUndefined();
  });

  it('the mark of a quick step never ends the mark of the step after it', async () => {
    vi.useFakeTimers();
    const a = chat('marks');
    useStore.getState().setUi({ activeSessionId: a.id });
    const c = pageIn(a.id, URL_A);
    const first = runBrowserTool(a.rt, 'snapshot', {});
    await vi.advanceTimersByTimeAsync(50);
    await first;
    await vi.advanceTimersByTimeAsync(agent.MARK_MS - 100);
    const second = runBrowserTool(a.rt, 'snapshot', {});
    await vi.advanceTimersByTimeAsync(50);
    await second;
    // The first step's moment is over now; the second step's mark stands.
    await vi.advanceTimersByTimeAsync(200);
    expect(getPage(c.tabId).agent).toBe('snapshot');
    await vi.advanceTimersByTimeAsync(agent.MARK_MS);
    expect(getPage(c.tabId).agent).toBeUndefined();
  });
});

describe('a chat whose Browser tab is not there', () => {
  it('has its page brought up behind the window and worked there, and the agent is told the page is a fresh one', async () => {
    const a = chat('away');
    const b = chat('here');
    useStore.getState().setUi({ activeSessionId: a.id });
    const first = pageIn(a.id, URL_A);
    expect((await runBrowserTool(a.rt, 'read', {})).ok).toBe(true);

    // The person goes to another chat: A's panel, and its page view, are gone.
    useStore.getState().setUi({ activeSessionId: b.id });
    offs.splice(0).forEach((off) => off());
    let second: PageController | undefined;
    backstage.onEnsure = (id) => {
      expect(id).toBe(a.id);
      second = pageIn(a.id, URL_A);
    };
    const r = await runBrowserTool(a.rt, 'read', {});
    expect(backstage.ensureBackstage).toHaveBeenCalledWith(a.id);
    expect(r.ok).toBe(true);
    expect(second!.read).toHaveBeenCalledOnce();
    expect(first.read).toHaveBeenCalledOnce();
    expect(r.text).toMatch(/^Page: http:\/\/localhost:4599\/a\nSable: This page was loaded again since your last step/);
    // Said once: the next step has nothing to add.
    expect((await runBrowserTool(a.rt, 'read', {})).text).not.toContain('loaded again');
    // The chat on screen keeps its own panel as it is.
    expect(useStore.getState().ui.activeSessionId).toBe(b.id);
  });

  it('is told plainly when the page cannot be brought back', async () => {
    vi.useFakeTimers();
    const a = chat('lost');
    const b = chat('other');
    useStore.getState().setUi({ activeSessionId: b.id });
    setPage(activeTab(a.id), { url: URL_A, title: 'A page', loading: false });
    const r = runBrowserTool(a.rt, 'snapshot', {});
    await vi.advanceTimersByTimeAsync(7_000);
    expect(await r).toMatchObject({ ok: false, text: `The page could not be brought back. Use browser_open to open ${URL_A} again.` });
  });

  it("refuses Sable's own port on another loopback spelling with a calm word, and opens nothing", async () => {
    const a = chat('itself');
    vi.stubGlobal('location', new URL('http://127.0.0.1:4598/'));
    useStore.getState().setUi({ activeSessionId: a.id });
    const view = fakeView(a.id);
    offs.push(view.off);
    // (Spellings the tool takes as local without asking; tests/own-address.test.ts has every other one.)
    for (const url of ['http://localhost:4598/', 'localhost:4598', 'http://[::1]:4598/x', 'http://sable.localhost:4598/']) {
      const r = await runBrowserTool(a.rt, 'open', { url });
      expect(r, url).toMatchObject({ ok: false, text: 'Sable itself does not open in the Browser tab.' });
    }
    expect(view.told).toEqual([]);
    expect(backstage.ensureBackstage).not.toHaveBeenCalledWith(a.id);
  });

  it('opens an address behind the window while the person looks at another chat, and leaves their panel alone', async () => {
    vi.useFakeTimers();
    const a = chat('opens');
    const b = chat('watching');
    useStore.getState().setUi({ activeSessionId: b.id, railOpen: false });
    const opened = runBrowserTool(a.rt, 'open', { url: 'localhost:4599/x' });
    await vi.advanceTimersByTimeAsync(0);
    expect(backstage.ensureBackstage).toHaveBeenCalledWith(a.id);
    expect(useStore.getState().ui).toMatchObject({ railOpen: false });
    // The tab behind the window takes the address, which was asked of this chat's own tab, and loads it.
    const tab = activeTab(a.id);
    const view = fakeView(a.id);
    offs.push(view.off);
    expect(view.told).toMatchObject([{ tab, url: 'http://localhost:4599/x' }]);
    pageIn(a.id, 'http://localhost:4599/x');
    view.startLoading(tab);
    view.start(tab);
    view.commit(tab, 'http://localhost:4599/x', 'X');
    await vi.advanceTimersByTimeAsync(200);
    view.ready(tab);
    view.stop(tab);
    await vi.advanceTimersByTimeAsync(1_000);
    const r = await opened;
    expect(r).toMatchObject({ ok: true });
    expect(r.text).toMatch(/^Opened http:\/\/localhost:4599\/x in the Browser tab\. Title: X/);
    expect(useStore.getState().ui.railOpen).toBe(false);
  });
});

describe('a page that does not answer, or is still loading', () => {
  it('a page whose scripts are busy is said after a few seconds, with what still works', async () => {
    vi.useFakeTimers();
    const a = chat('busy');
    useStore.getState().setUi({ activeSessionId: a.id });
    const c = pageIn(a.id, URL_A, { run: vi.fn(() => new Promise(() => {})) });
    const r = runBrowserTool(a.rt, 'click', { selector: '#go' });
    await vi.advanceTimersByTimeAsync(agent.PING_MS + 100);
    const got = await r;
    expect(got.ok).toBe(false);
    expect(got.text).toMatch(/^The page did not answer in 4 seconds: a script in it is busy/);
    expect(got.text).toContain('browser_navigate with action "reload" starts the page again');
    // Only the probe ran: nothing was clicked.
    expect(c.run).toHaveBeenCalledTimes(1);
    // A picture needs no script: it still comes.
    stubImage();
    const shot = runBrowserTool(a.rt, 'screenshot', {});
    await vi.advanceTimersByTimeAsync(100);
    expect((await shot).ok).toBe(true);
  });

  it('a reload goes through to a page that hangs or crashed, and such a page says how to start it again', async () => {
    const a = chat('hung');
    useStore.getState().setUi({ activeSessionId: a.id });
    const c = pageIn(a.id, URL_A, { history: vi.fn(() => true) });
    setPage(c.tabId, { hung: true });
    const read = await runBrowserTool(a.rt, 'read', {});
    expect(read).toMatchObject({ ok: false });
    expect(read.text).toContain('browser_navigate with action "reload" starts it again');
    const reload = await runBrowserTool(a.rt, 'navigate', { action: 'reload' });
    expect(c.history).toHaveBeenCalledWith('reload');
    expect(reload.ok).toBe(true);
  });

  it('a load with no answer is waited for a few seconds, then the page is worked as it is, and the answer says so', async () => {
    vi.useFakeTimers();
    const a = chat('loading');
    useStore.getState().setUi({ activeSessionId: a.id });
    const c = pageIn(a.id, URL_A);
    // A navigation started and the server has not answered: the old document is still there.
    setPage(c.tabId, { loading: true, phase: 1 });
    const r = runBrowserTool(a.rt, 'read', {});
    await vi.advanceTimersByTimeAsync(agent.LOAD_WAIT_MS + 1_000);
    const got = await r;
    expect(got.ok).toBe(true);
    expect(got.text).toContain('Sable: The tab is still loading http://localhost:4599/a and nothing has come back yet; this is the page as it is now.');
    expect(c.read).toHaveBeenCalledOnce();
  });

  it('a document that is there is not waited for, whatever still loads in it', async () => {
    const a = chat('picture');
    useStore.getState().setUi({ activeSessionId: a.id });
    const c = pageIn(a.id, URL_A);
    // The document is ready; a slow picture keeps the tab loading.
    setPage(c.tabId, { loading: true, phase: 3 });
    const t0 = Date.now();
    const r = await runBrowserTool(a.rt, 'snapshot', {});
    expect(r.ok).toBe(true);
    expect(Date.now() - t0).toBeLessThan(500);
    expect(r.text).not.toContain('still loading');
  });
});

describe('what a page did by itself reaches the agent with its next answer, once', () => {
  it('a dialog Sable answered, a download the tab did not take, a window the page asked for', async () => {
    const a = chat('events');
    useStore.getState().setUi({ activeSessionId: a.id });
    const c = pageIn(a.id, URL_A);
    agent.pageHappened(c.tabId, { dialog: { kind: 'confirm', text: 'Delete the item?', answer: 'accepted' } });
    agent.pageHappened(c.tabId, { note: 'A download started (report.csv): the Browser tab does not save files, so nothing was downloaded.' });
    const r = await runBrowserTool(a.rt, 'snapshot', {});
    expect(r.text).toContain('A download started (report.csv)');
    expect(r.text).toContain('Dialog: the page showed a confirm saying "Delete the item?"; Sable accepted it.');
    const again = await runBrowserTool(a.rt, 'snapshot', {});
    expect(again.text).not.toContain('download');
    expect(again.text).not.toContain('Dialog:');
  });

  it('a click passes on that several elements matched and that something lies over the element', async () => {
    const a = chat('click');
    useStore.getState().setUi({ activeSessionId: a.id });
    pageIn(a.id, URL_A, {
      run: vi.fn(async (script: string) => (script === '1' ? 1 : { target: 'button "Save"', several: '2 elements match; this is the first one that shows. Pass a `ref` from browser_snapshot for another.', over: 'div#cover' })),
    });
    const r = await runBrowserTool(a.rt, 'click', { selector: '.save' });
    expect(r.ok).toBe(true);
    expect(r.text).toContain('2 elements match; this is the first one that shows.');
    expect(r.text).toContain("At its centre div#cover lies over it: a person's click would land on that instead.");
  });
});

describe('a picture of a page that is not on show', () => {
  it('when it cannot be taken where the page is, the chat\'s own Browser tab comes to the front once and it is taken there', async () => {
    vi.useFakeTimers();
    const a = chat('shot');
    useStore.getState().setUi({ activeSessionId: a.id, railOpen: false });
    let calls = 0;
    pageIn(a.id, URL_A, {
      capture: vi.fn(async () => {
        if (++calls === 1) throw new Error("Error invoking remote method 'sable:browser-capture': Error: The page did not answer in time");
        return 'data:image/jpeg;base64,AAAA';
      }),
    });
    stubImage();
    const r = runBrowserTool(a.rt, 'screenshot', {});
    await vi.advanceTimersByTimeAsync(1_000);
    expect((await r).ok).toBe(true);
    expect(useStore.getState().ui).toMatchObject({ railOpen: true, railTab: 'browser' });
    expect(calls).toBe(2);
  });

  it('a failure is said in plain words, never the shell\'s own', async () => {
    const a = chat('noshot');
    const b = chat('front');
    useStore.getState().setUi({ activeSessionId: b.id });
    backstage.staged.add(a.id);
    pageIn(a.id, URL_A, {
      capture: vi.fn(async () => {
        throw new Error("Error invoking remote method 'sable:browser-capture': Error: The page did not answer in time");
      }),
    });
    const r = await runBrowserTool(a.rt, 'screenshot', {});
    expect(r).toMatchObject({ ok: false, text: 'No picture of the page could be taken (The page did not answer in time). browser_read and browser_snapshot still work.' });
  });
});

describe('a page that keeps a request open for ever', () => {
  it('is read without waiting for a log that will never be called complete, once its load is a few seconds old', async () => {
    vi.useFakeTimers();
    const a = chat('stream');
    useStore.getState().setUi({ activeSessionId: a.id });
    const c = pageIn(a.id, URL_A);
    // The shell never says this document's log is complete: a stream is still open.
    setPage(c.tabId, { loadedLog: undefined });
    const first = runBrowserTool(a.rt, 'read', {});
    await vi.advanceTimersByTimeAsync(800);
    expect((await first).text).toContain('Sable: the page log is still arriving.');
    await vi.advanceTimersByTimeAsync(agent.LOG_FRESH_MS);
    const later = runBrowserTool(a.rt, 'read', {});
    await vi.advanceTimersByTimeAsync(50);
    const got = await later;
    expect(got.ok).toBe(true);
    expect(got.text).not.toContain('still arriving');
    expect(got.text).toContain('Console since the page loaded: no errors or warnings.');
  });
});

describe('the tab the agent worked in', () => {
  it('when the user closed it, the next answer says so and names the page it is on now', async () => {
    const a = chat('tabs');
    useStore.getState().setUi({ activeSessionId: a.id });
    pageIn(a.id, URL_A);
    const second = openTab(a.id, 'http://localhost:4599/b')!;
    pageIn(a.id, 'http://localhost:4599/b');
    expect(activeTab(a.id)).toBe(second);
    expect((await runBrowserTool(a.rt, 'snapshot', {})).text).not.toContain('tab');
    closeTab(a.id, second);
    const r = await runBrowserTool(a.rt, 'snapshot', {});
    expect(r.ok).toBe(true);
    expect(r.text).toContain('The tab you last worked in was closed by the user: this is the tab in front now, on http://localhost:4599/a.');
    expect((await runBrowserTool(a.rt, 'snapshot', {})).text).not.toContain('closed by the user');
  });
});
