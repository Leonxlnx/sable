/**
 * `browser_open` is answered by the document it asked for (src/features/rail/page-nav.ts, browser-agent.ts,
 * browser-store.ts `askPage`):
 *  1. while the tab is still loading another page, never with that page (old or half-loaded) and never
 *     with "did not open" because the earlier load stopped;
 *  2. two chats that open a page in the same moment each get their own page, never the other's, and
 *     neither is lost (they shared one slot for the wanted address before).
 * The sequences of events are the engine's, measured off screen in Electron (2 Dec 2026).
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { BrowserAnswer, SessionMeta } from '@shared/protocol';
import { SessionRuntime } from '../server/core/runtime';
import { runBrowserTool } from '../server/providers/browser-tool';
import { useStore } from '@/state/store';
import { activeTab, askPage, closeTab, dropAsk, getPage, openTab, setPage, takeAsks } from '@/features/rail/browser-store';
import { historyStep, navAsked, navBegan, navCommitted, navFailed, navInPage, navLeft, navStopped, openStep, sameDocument, type NavPage, type PageNav } from '@/features/rail/page-nav';
import type { PageController } from '@/features/rail/browser-agent';
import { fakeView } from './browser-view-fake';

const actions = vi.hoisted(() => ({ respondBrowser: vi.fn(), reportBrowserPage: vi.fn(), listSignIns: vi.fn() }));
vi.mock('@/state/actions', () => actions);
const backstage = vi.hoisted(() => ({ ensureBackstage: vi.fn(async () => {}), inBackstage: vi.fn(() => true), touchBackstage: vi.fn() }));
vi.mock('@/features/rail/browser-backstage', () => backstage);

const A = 'http://localhost:4599/a';
const B = 'http://localhost:4599/b';

/* ── the transitions alone ── */

type Ev = ['start'] | ['commit', string] | ['ready'] | ['stop'] | ['inPage', string] | ['fail', string] | ['startLoading'] | ['left'];
/** Replays a view's events on a page that was told to load `url` as ask 7, and says where the open stands after each. */
function replay(before: Partial<NavPage>, url: string, events: Ev[]): string[] {
  let p: NavPage = { url: '', loading: false, phase: 1, viewDoc: 0, ...before };
  p = { ...p, url, loading: true, phase: 1, nav: navAsked(url, 7) };
  const out = [openStep(p, 7) as string];
  for (const e of events) {
    let nav: PageNav | undefined = p.nav;
    switch (e[0]) {
      case 'startLoading': p = { ...p, loading: true, phase: 1 }; break;
      case 'start': nav = navBegan(p); break;
      case 'commit': nav = navCommitted(p, e[1], (p.viewDoc ?? 0) + 1); p = { ...p, viewDoc: (p.viewDoc ?? 0) + 1, url: e[1], phase: 2 }; break;
      case 'ready': if (p.loading) p = { ...p, phase: 3 }; break;
      case 'stop': nav = navStopped(p); p = { ...p, loading: false }; break;
      case 'inPage': nav = navInPage(p, e[1]); p = { ...p, url: e[1] }; break;
      case 'fail': nav = navFailed(p, e[1]); p = { ...p, loading: false }; break;
      case 'left': nav = navLeft(p); break;
    }
    p = { ...p, nav };
    out.push(openStep(p, 7));
  }
  return out;
}

describe('which document answers an open (the engine\'s sequences)', () => {
  const loadingA: Partial<NavPage> = { url: A, loading: true, phase: 1, viewDoc: 0 };
  const table: { name: string; before: Partial<NavPage>; url: string; events: Ev[]; steps: string[] }[] = [
    { name: 'a tab at rest', before: { url: A, viewDoc: 1 }, url: B,
      events: [['startLoading'], ['start'], ['commit', B], ['ready'], ['stop']], steps: ['wait', 'wait', 'wait', 'wait', 'rest', 'done'] },
    { name: 'asked before the first page committed: the first is dropped without a word', before: loadingA, url: B,
      events: [['start'], ['commit', B], ['ready'], ['stop']], steps: ['wait', 'wait', 'wait', 'rest', 'done'] },
    { name: 'the first page commits in the moment of the ask, before ours began: it is not ours', before: loadingA, url: B,
      events: [['commit', A], ['ready'], ['start'], ['commit', B], ['ready'], ['stop']], steps: ['wait', 'wait', 'wait', 'wait', 'wait', 'rest', 'done'] },
    { name: 'the first page fails in the moment of the ask: not ours either', before: loadingA, url: B,
      events: [['fail', A], ['startLoading'], ['start'], ['commit', B], ['stop']], steps: ['wait', 'wait', 'wait', 'wait', 'wait', 'done'] },
    { name: 'the first page had committed and its body still arrives', before: { url: A, loading: true, phase: 2, viewDoc: 1 }, url: B,
      events: [['start'], ['commit', B], ['ready'], ['stop']], steps: ['wait', 'wait', 'wait', 'rest', 'done'] },
    { name: 'the first page is ready, a picture of it still loads: its being ready is not ours', before: { url: A, loading: true, phase: 3, viewDoc: 1 }, url: B,
      events: [['start'], ['commit', B], ['ready'], ['stop']], steps: ['wait', 'wait', 'wait', 'rest', 'done'] },
    { name: 'the same address again while it loads', before: loadingA, url: A,
      events: [['start'], ['commit', A], ['ready'], ['stop']], steps: ['wait', 'wait', 'wait', 'rest', 'done'] },
    { name: 'an address that redirects: the document it lands on is ours', before: { url: A, viewDoc: 1 }, url: B,
      events: [['startLoading'], ['start'], ['commit', 'http://localhost:4599/landed'], ['ready'], ['stop']], steps: ['wait', 'wait', 'wait', 'wait', 'rest', 'done'] },
    { name: 'a place in the page it already shows', before: { url: A, viewDoc: 1 }, url: A + '#there',
      events: [['startLoading'], ['inPage', A + '#there'], ['stop']], steps: ['wait', 'wait', 'wait', 'done'] },
    { name: 'a download: a navigation that stops with no document', before: { url: A, viewDoc: 1 }, url: B,
      events: [['startLoading'], ['start'], ['stop']], steps: ['wait', 'wait', 'wait', 'nothing'] },
    { name: 'a download while the first page loads: the stop is ours only once ours began', before: loadingA, url: B,
      events: [['stop'], ['startLoading'], ['start'], ['stop']], steps: ['wait', 'wait', 'wait', 'wait', 'nothing'] },
    { name: 'a server that hangs up', before: loadingA, url: B,
      events: [['start'], ['fail', B], ['ready'], ['stop']], steps: ['wait', 'wait', 'failed', 'failed', 'failed'] },
    { name: 'the person sends the tab elsewhere meanwhile', before: { url: A, viewDoc: 1 }, url: B,
      events: [['startLoading'], ['start'], ['left'], ['start'], ['commit', 'http://localhost:4599/c'], ['stop']], steps: ['wait', 'wait', 'wait', 'nothing', 'nothing', 'nothing', 'nothing'] },
    { name: 'the page goes on by itself once ours is there: the open waits for where it lands', before: { url: A, viewDoc: 1 }, url: B,
      events: [['startLoading'], ['start'], ['commit', B], ['ready'], ['stop'], ['startLoading'], ['commit', 'http://localhost:4599/next'], ['ready'], ['stop']],
      steps: ['wait', 'wait', 'wait', 'wait', 'rest', 'done', 'wait', 'wait', 'done', 'done'] },
  ];
  for (const t of table) it(t.name, () => expect(replay(t.before, t.url, t.events)).toEqual(t.steps));

  it('an older ask waits, a later one replaced it; addresses compare without their place in the page', () => {
    const p: NavPage = { url: B, loading: true, phase: 1, nav: navAsked(B, 7) };
    expect(openStep(p, 8)).toBe('wait');
    expect(openStep(p, 6)).toBe('replaced');
    expect(openStep({ url: '', loading: false, phase: 1 }, 1)).toBe('wait');
    // A closed tab's page is forgotten (no nav): the tab's being gone ends the open, whatever the page says.
    expect(openStep({ url: '', loading: false, phase: 1 }, 1, false)).toBe('closed');
    expect(openStep(p, 7, false)).toBe('closed');
    expect(sameDocument('http://localhost:4599', 'http://localhost:4599/#x')).toBe(true);
    expect(sameDocument(A, B)).toBe(false);
  });
});

/* ── the asks: each chat's own ── */

describe('the asks of browser_open', () => {
  it('two chats asking in the same moment keep one ask each, and a tab takes only its chat\'s', () => {
    const a = askPage('ask-a', 'ask-a', A);
    const b = askPage('ask-b', 'ask-b', B);
    expect(b).toBeGreaterThan(a);
    expect(takeAsks('ask-b')).toEqual([{ seq: b, sessionId: 'ask-b', tab: 'ask-b', url: B }]);
    expect(takeAsks('ask-b')).toEqual([]);
    expect(takeAsks('ask-a')).toEqual([{ seq: a, sessionId: 'ask-a', tab: 'ask-a', url: A }]);
  });
  it('a later ask for the same tab replaces the earlier one; two tabs of one chat keep theirs; an ask given up is withdrawn', () => {
    const first = askPage('ask-c', 'ask-c', A);
    const second = askPage('ask-c', 'ask-c', B);
    const other = askPage('ask-c', 'ask-c~9', A);
    expect(dropAsk('ask-c', first)).toBe(false);
    expect(takeAsks('ask-c').map((x) => [x.seq, x.tab, x.url])).toEqual([[second, 'ask-c', B], [other, 'ask-c~9', A]]);
    const late = askPage('ask-c', 'ask-c', A);
    expect(dropAsk('ask-c', late)).toBe(true);
    expect(takeAsks('ask-c')).toEqual([]);
  });
});

/* ── the tool, end to end in the window's handler ── */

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
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

let n = 0;
function chat(name: string) {
  vi.stubGlobal('location', new URL('http://localhost:4598/'));
  actions.respondBrowser.mockImplementation((session: string, request: string, answer: BrowserAnswer) => runtimes.get(session)?.answerBrowser(request, answer));
  const id = `${name}-${++n}`;
  const meta: SessionMeta = { id, provider: 'demo', cwd: '/x', title: '', titleSource: 'auto', model: '', mode: 'default', status: 'idle', createdAt: 0, updatedAt: 0, usage: { inputTokens: 0, outputTokens: 0, turns: 0 } };
  const rt = new SessionRuntime(meta, (e) => {
    if (e.type === 'browser.request') void agent.handleBrowserRequest(e.request);
  }, () => {});
  runtimes.set(id, rt);
  const view = fakeView(id);
  offs.push(view.off);
  /** The live page of a tab: what the view's own `getURL` says is the address of the last document committed. */
  const page = (tab = activeTab(id)) => {
    const c: PageController = {
      sessionId: id, tabId: tab, url: () => getPage(tab).url,
      read: vi.fn(async () => ({ title: getPage(tab).title, text: 'Text.', length: 5 })),
      capture: vi.fn(async () => ''), run: vi.fn(async () => null), key: vi.fn(async () => false), history: vi.fn(() => false),
    };
    offs.push(agent.registerPage(c));
    return c;
  };
  return { id, rt, view, page, tab: activeTab(id) };
}

describe('browser_open while the tab is still loading another page', () => {
  it('answers with the page it asked for when the earlier page arrives first, in the moment of the ask', async () => {
    vi.useFakeTimers();
    const a = chat('late');
    useStore.getState().setUi({ activeSessionId: a.id });
    // The tab is on its way to A (the person, or an earlier step, sent it there) and nothing has come back.
    setPage(a.tab, { url: A, loading: true, phase: 1, viewDoc: 0 });
    a.page();
    const opened = runBrowserTool(a.rt, 'open', { url: B });
    await vi.advanceTimersByTimeAsync(0);
    expect(a.view.told).toMatchObject([{ tab: a.tab, url: B }]);
    // A's document gets in after all, and is ready: before, this counted as the open's own page after a moment.
    a.view.commit(a.tab, A, 'Page A');
    a.view.ready(a.tab);
    await vi.advanceTimersByTimeAsync(3_000);
    let answered = false;
    void opened.then(() => (answered = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(answered).toBe(false);
    // Then the view starts B, and B is the document.
    a.view.start(a.tab);
    a.view.commit(a.tab, B, 'Page B');
    a.view.ready(a.tab);
    a.view.stop(a.tab);
    await vi.advanceTimersByTimeAsync(1_000);
    const r = await opened;
    expect(r.ok).toBe(true);
    expect(r.text).toMatch(/^Opened http:\/\/localhost:4599\/b in the Browser tab\. Title: Page B/);
  });

  it('does not take the earlier load\'s end for its own: no "did not open as a page" while its own page is on the way', async () => {
    vi.useFakeTimers();
    const a = chat('stop');
    useStore.getState().setUi({ activeSessionId: a.id });
    setPage(a.tab, { url: A, title: 'Page A', loading: true, phase: 3, viewDoc: 1 });
    a.page();
    const opened = runBrowserTool(a.rt, 'open', { url: B });
    await vi.advanceTimersByTimeAsync(0);
    // The earlier page's last picture arrives: the view stops loading before it starts B.
    a.view.stop(a.tab);
    let answered = false;
    void opened.then(() => (answered = true));
    await vi.advanceTimersByTimeAsync(2_000);
    expect(answered).toBe(false);
    a.view.load(a.tab, B, 'Page B');
    await vi.advanceTimersByTimeAsync(1_000);
    expect((await opened).text).toMatch(/^Opened http:\/\/localhost:4599\/b in the Browser tab\. Title: Page B/);
  });

  it('waits for the document, then gives the rest of the page a moment and says what still loads', async () => {
    vi.useFakeTimers();
    const a = chat('half');
    useStore.getState().setUi({ activeSessionId: a.id });
    a.page();
    const opened = runBrowserTool(a.rt, 'open', { url: B });
    await vi.advanceTimersByTimeAsync(0);
    let answered = false;
    void opened.then(() => (answered = true));
    a.view.startLoading(a.tab);
    a.view.start(a.tab);
    // Committed, its body still arriving: half a page is no answer.
    a.view.commit(a.tab, B, 'Page B');
    await vi.advanceTimersByTimeAsync(5_000);
    expect(answered).toBe(false);
    a.view.ready(a.tab);
    await vi.advanceTimersByTimeAsync(1_500);
    const r = await opened;
    expect(r.ok).toBe(true);
    expect(r.text).toContain('Some of the page is still loading');
  });

  it('a download says so, a refused connection says why, an ask nobody took is withdrawn', async () => {
    vi.useFakeTimers();
    const a = chat('ends');
    useStore.getState().setUi({ activeSessionId: a.id });
    setPage(a.tab, { url: A, title: 'Page A', loading: false, phase: 3, viewDoc: 1 });
    a.page();
    const file = runBrowserTool(a.rt, 'open', { url: 'http://localhost:4599/file.zip' });
    await vi.advanceTimersByTimeAsync(0);
    a.view.startLoading(a.tab);
    a.view.start(a.tab);
    a.view.stop(a.tab);
    // The view still shows A: the fake's address is the page's, which the tab set to the asked address.
    setPage(a.tab, { url: A });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await file).toMatchObject({ ok: false, text: expect.stringMatching(/^That address did not open as a page\. The tab still shows http:\/\/localhost:4599\/a/) });

    const refused = runBrowserTool(a.rt, 'open', { url: 'http://localhost:4600/' });
    await vi.advanceTimersByTimeAsync(0);
    a.view.startLoading(a.tab);
    a.view.start(a.tab);
    a.view.fail(a.tab, 'http://localhost:4600/');
    await vi.advanceTimersByTimeAsync(500);
    expect((await refused).text).toMatch(/^The page did not load: .*ERR_CONNECTION_REFUSED/);

    // No Browser tab takes the ask (its view is not there): the open gives up and the ask is gone.
    a.view.off();
    const nobody = runBrowserTool(a.rt, 'open', { url: B });
    await vi.advanceTimersByTimeAsync(36_000);
    expect(await nobody).toMatchObject({ ok: false, text: 'The Browser tab did not open the page.' });
    expect(takeAsks(a.id)).toEqual([]);
  });

  it('a second open of the same tab before the first page is there: the first is told, the second gets its page', async () => {
    vi.useFakeTimers();
    const a = chat('twice');
    useStore.getState().setUi({ activeSessionId: a.id });
    a.page();
    const first = runBrowserTool(a.rt, 'open', { url: A });
    await vi.advanceTimersByTimeAsync(0);
    a.view.startLoading(a.tab);
    a.view.start(a.tab);
    const second = runBrowserTool(a.rt, 'open', { url: B });
    await vi.advanceTimersByTimeAsync(0);
    a.view.start(a.tab);
    a.view.commit(a.tab, B, 'Page B');
    a.view.ready(a.tab);
    a.view.stop(a.tab);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await first).toMatchObject({ ok: false, text: expect.stringMatching(/^A later browser_open took this tab before http:\/\/localhost:4599\/a had loaded\. The tab is on http:\/\/localhost:4599\/b/) });
    expect((await second).text).toMatch(/^Opened http:\/\/localhost:4599\/b/);
  });
});

describe('two chats calling browser_open in the same millisecond', () => {
  it('each tab is told its own address and each tool answers with its own page, whichever loads first', async () => {
    vi.useFakeTimers();
    const a = chat('one');
    const b = chat('two');
    // The person looks at a third chat: both pages open behind the window.
    useStore.getState().setUi({ activeSessionId: 'elsewhere', railOpen: false });
    a.page();
    b.page();
    const fromA = runBrowserTool(a.rt, 'open', { url: A });
    const fromB = runBrowserTool(b.rt, 'open', { url: B });
    await vi.advanceTimersByTimeAsync(0);
    // Before: one slot for the wanted address, so only the last ask was left for a tab to take.
    expect(a.view.told).toMatchObject([{ tab: a.tab, url: A }]);
    expect(b.view.told).toMatchObject([{ tab: b.tab, url: B }]);
    expect(useStore.getState().ui.browserUrl).toBeUndefined();
    // B's page arrives first.
    b.view.load(b.tab, B, 'Page B');
    await vi.advanceTimersByTimeAsync(900);
    const rb = await fromB;
    expect(rb.text).toMatch(/^Opened http:\/\/localhost:4599\/b in the Browser tab\. Title: Page B/);
    let answeredA = false;
    void fromA.then(() => (answeredA = true));
    await vi.advanceTimersByTimeAsync(2_000);
    expect(answeredA).toBe(false);
    a.view.load(a.tab, A, 'Page A');
    await vi.advanceTimersByTimeAsync(900);
    const ra = await fromA;
    expect(ra.text).toMatch(/^Opened http:\/\/localhost:4599\/a in the Browser tab\. Title: Page A/);
    expect(ra.text).not.toContain('/b');
    expect(rb.text).not.toContain('/a ');
    // Each chat's own tab shows its own page, and the person's panel was left alone.
    expect(getPage(a.tab).url).toBe(A);
    expect(getPage(b.tab).url).toBe(B);
    expect(useStore.getState().ui.railOpen).toBe(false);
  });

  it('one chat\'s failure is not the other\'s: A is refused, B opens', async () => {
    vi.useFakeTimers();
    const a = chat('bad');
    const b = chat('good');
    useStore.getState().setUi({ activeSessionId: b.id });
    a.page();
    b.page();
    const fromA = runBrowserTool(a.rt, 'open', { url: 'http://localhost:4600/' });
    const fromB = runBrowserTool(b.rt, 'open', { url: B });
    await vi.advanceTimersByTimeAsync(0);
    a.view.startLoading(a.tab);
    a.view.start(a.tab);
    a.view.fail(a.tab, 'http://localhost:4600/');
    b.view.load(b.tab, B, 'Page B');
    await vi.advanceTimersByTimeAsync(900);
    expect((await fromA).ok).toBe(false);
    expect((await fromA).text).toMatch(/ERR_CONNECTION_REFUSED/);
    expect((await fromB).text).toMatch(/^Opened http:\/\/localhost:4599\/b/);
  });

  it('two new tabs of one chat asked together each load their own address', async () => {
    vi.useFakeTimers();
    const a = chat('tabs');
    useStore.getState().setUi({ activeSessionId: a.id });
    setPage(a.tab, { url: 'http://localhost:4599/start', title: 'Start', loading: false, phase: 3, viewDoc: 1 });
    a.page();
    const first = runBrowserTool(a.rt, 'open', { url: A, new_tab: true });
    const second = runBrowserTool(a.rt, 'open', { url: B, new_tab: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(a.view.told.map((t) => t.url)).toEqual([A, B]);
    const [tabA, tabB] = a.view.told.map((t) => t.tab);
    expect(tabA).not.toBe(tabB);
    expect(tabA).not.toBe(a.tab);
    a.page(tabA);
    a.page(tabB);
    a.view.load(tabB, B, 'Page B');
    a.view.load(tabA, A, 'Page A');
    await vi.advanceTimersByTimeAsync(900);
    expect((await first).text).toMatch(/^Opened http:\/\/localhost:4599\/a/);
    expect((await second).text).toMatch(/^Opened http:\/\/localhost:4599\/b/);
    void openTab;
  });
});

describe('browser_navigate while the page is still loading', () => {
  it('the step is answered by another document, or another place in the one it shows: never by the old page being ready', () => {
    const table: [string, NavPage, string, string][] = [
      ['the old page, ready, a picture of it loading', { url: A, loading: true, phase: 3, viewDoc: 1 }, A, 'wait'],
      ['the old page, nothing back yet', { url: A, loading: true, phase: 1, viewDoc: 1 }, A, 'wait'],
      ['the new document committed, its body arriving', { url: B, loading: true, phase: 2, viewDoc: 2 }, B, 'wait'],
      ['the new document ready, the rest loading', { url: B, loading: true, phase: 3, viewDoc: 2 }, B, 'rest'],
      ['the new document loaded', { url: B, loading: false, phase: 3, viewDoc: 2 }, B, 'done'],
      ['a place in the same document, the page still loading its pictures', { url: A + '#top', loading: true, phase: 3, viewDoc: 1 }, A + '#top', 'done'],
      ['nothing loads any more', { url: A, loading: false, phase: 3, viewDoc: 1 }, A, 'done'],
    ];
    for (const [name, p, now, step] of table) expect(historyStep(p, 1, A, now), name).toBe(step);
    // A page started over in a new view counts its documents from nothing: the view itself moved.
    expect(historyStep({ url: A, loading: true, phase: 3, viewDoc: 1 }, 1, A, A, true)).toBe('rest');
  });

  it('a reload asked while a picture of the page still loads waits for the reloaded document', async () => {
    vi.useFakeTimers();
    const a = chat('again');
    useStore.getState().setUi({ activeSessionId: a.id });
    setPage(a.tab, { url: A, title: 'Old title', loading: true, phase: 3, viewDoc: 1 });
    const c = a.page();
    (c.history as ReturnType<typeof vi.fn>).mockReturnValue(true);
    const reloaded = runBrowserTool(a.rt, 'navigate', { action: 'reload' });
    let answered = false;
    void reloaded.then(() => (answered = true));
    // The server takes its time: before, the old page's "ready" answered after the rest time, with the old title.
    await vi.advanceTimersByTimeAsync(6_000);
    expect(c.history).toHaveBeenCalledWith('reload');
    expect(answered).toBe(false);
    a.view.commit(a.tab, A, 'New title');
    await vi.advanceTimersByTimeAsync(2_000);
    expect(answered).toBe(false);
    a.view.ready(a.tab);
    a.view.stop(a.tab);
    await vi.advanceTimersByTimeAsync(1_000);
    const r = await reloaded;
    expect(r.ok).toBe(true);
    expect(r.text).toContain('New title');
    expect(r.text).not.toContain('Old title');
  });

  it('an open whose tab is closed meanwhile says so at once, not after the 35 s limit', async () => {
    vi.useFakeTimers();
    const a = chat('closed');
    useStore.getState().setUi({ activeSessionId: a.id });
    a.page();
    const opened = runBrowserTool(a.rt, 'open', { url: B });
    await vi.advanceTimersByTimeAsync(0);
    expect(a.view.told).toMatchObject([{ tab: a.tab, url: B }]);
    a.view.start(a.tab);
    let answered = false;
    void opened.then(() => (answered = true));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(answered).toBe(false);
    closeTab(a.id, a.tab);
    await vi.advanceTimersByTimeAsync(400);
    expect(answered).toBe(true);
    const r = await opened;
    expect(r.ok).toBe(false);
    expect(r.text ?? r.error ?? JSON.stringify(r)).toMatch(/closed the tab/);
  });
});
