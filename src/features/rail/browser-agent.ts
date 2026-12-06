import type { BrowserAnswer, BrowserDialog, BrowserRequest } from '@shared/protocol';
import { isOwnAddress } from '@shared/own-address';
import { listSignIns, reportBrowserPage, respondBrowser } from '@/state/actions';
import { useStore } from '@/state/store';
import { activeTab, askPage, dropAsk, getLog, getPage, getTabs, isTabOpen, onPages, openTab, setPage, type AgentWork } from './browser-store';
import { historyStep, openStep } from './page-nav';
import { ensureBackstage, inBackstage, touchBackstage } from './browser-backstage';
import { clickScript, evalCheckScript, evalScript, focusedScript, locateScript, pickCancelScript, keyProbeRead, keyProbeScript, pressScript, requestsScript, scrollScript, signInProbeScript, snapshotScript, typeScript, userIdleScript, waitScript } from './browser-scripts';
import { askSignIn, type SignInChoice } from './sign-in';

/**
 * The window's side of the agent's browser tools (server/providers/browser-tool.ts): the bridge asks
 * with a `browser.request` event, the live Browser tab of that session does the work on the
 * <webview> of the page in front (its active tab), and the answer goes back with `browser.respond`. Only text, a picture, the page's
 * console problems and its failed requests ever leave the page: never cookies, storage or headers.
 */

/** What a live page offers the agent; registered while its <webview> exists. */
export interface PageController {
  sessionId: string;
  /** The page's tab (browser-store); the agent works on the session's active tab. */
  tabId: string;
  /** The address the view is on. */
  url(): string;
  /** The page's view is attached and its document started: scripts can run in it. Absent: always. */
  ready?(): boolean;
  /** The page's readable text (or of `selector`), cut at `max` characters. `hint`: what is close to a selector that matched nothing. */
  read(selector: string | undefined, max: number): Promise<{ title: string; text: string; length: number; missing?: boolean; badSelector?: boolean; hint?: string }>;
  /** A picture of the page, sized for the agent: also of a page that is not on show (its panel closed, another pane in front). */
  capture(): Promise<string>;
  /**
   * Runs one of Sable's page scripts (browser-scripts.ts) and gives its plain result. `gesture`: as
   * a person's own input, so what a page allows only after one (a new window, a history entry that
   * Back stops at, the clipboard) works for a click or a key of the agent as it does for a person's.
   */
  run(script: string, gesture?: boolean): Promise<unknown>;
  /** The desktop app: the page's requests that have not ended (for browser_wait). */
  pending?(): Promise<{ count: number; quietMs: number; urls: string[] }>;
  /** The page's viewport in CSS pixels, when the view knows it. */
  size?(): { w: number; h: number } | undefined;
  /** A real key press through the shell; false when it could not be sent. */
  key(combo: string): Promise<boolean>;
  /** Back, forward or reload (a page that hangs or crashed starts over in a fresh view); false when there is nowhere to go. */
  history(action: 'back' | 'forward' | 'reload'): boolean;
  /**
   * The agent's pointer (agent-pointer.ts): travels to the centre of `rect` (the page's CSS pixels,
   * `vw` its viewport width), and presses there. Absent where the tab draws none.
   */
  point?(rect: { x: number; y: number; w: number; h: number }, vw: number): Promise<void>;
  press?(): Promise<void>;
  /** The desktop app: the page view's webContents id (Electron main fills sign-ins into it). */
  guestId?(): number;
}

const TEXT_MAX = 20_000;
const LOAD_LOG_MS = 750;
const SNAPSHOT_MAX = 12_000;
const EVAL_MAX = 8_000;
const EVAL_MS = 5_000;
const LINES_MAX = 60;
const controllers = new Map<string, PageController>();

const desktop = (window as { sableDesktop?: { browser?: unknown } }).sableDesktop;
const native = !!desktop?.browser;
/**
 * The dev build's frames: a local page that answers Sable's messages (dev-frame.ts, the Demo's test
 * page) can be worked there too, so the pointer and the sign-in card can be filmed without the desktop app.
 */
const devFrames = !native && import.meta.env.DEV;

/** How many views each tab has had: a new one is a page loaded from nothing (what was in it is gone). */
const born = new Map<string, number>();
/** The view of each tab the agent last worked in. */
const worked = new Map<string, number>();

/** A tab of `c.sessionId` has a live page: the agent can look at it while it is in front. */
export function registerPage(c: PageController): () => void {
  controllers.set(c.tabId, c);
  born.set(c.tabId, (born.get(c.tabId) ?? 0) + 1);
  schedulePageReport();
  return () => {
    if (controllers.get(c.tabId) === c) controllers.delete(c.tabId);
    schedulePageReport();
  };
}

/* ── what a page did by itself, for the agent's next answer ── */

type Happened = { at: number; note?: string; dialog?: BrowserDialog };
const journal = new Map<string, Happened[]>();
const JOURNAL_MAX = 8;
const JOURNAL_MS = 120_000;

/**
 * Something happened in a tab's page that a tool's own answer would not show: a dialog Sable answered,
 * a download the tab did not take, a new window loaded in the same tab. The agent hears it with the
 * answer of the step it belongs to, or of its next step.
 */
export function pageHappened(tabId: string, e: { note?: string; dialog?: BrowserDialog }) {
  const list = journal.get(tabId) ?? [];
  list.push({ at: Date.now(), ...e });
  while (list.length > JOURNAL_MAX) list.shift();
  journal.set(tabId, list);
}

/** Takes what happened in the tab (recently) out of its journal. */
function takeHappened(tabId: string): { notes: string[]; dialogs: BrowserDialog[] } {
  const list = journal.get(tabId) ?? [];
  journal.delete(tabId);
  const fresh = list.filter((h) => Date.now() - h.at < JOURNAL_MS);
  return { notes: fresh.flatMap((h) => (h.note ? [h.note] : [])), dialogs: fresh.flatMap((h) => (h.dialog ? [h.dialog] : [])) };
}

/** The answer with what happened beside it. */
function withHappened(tabId: string, a: BrowserAnswer, notes: string[] = []): BrowserAnswer {
  const h = takeHappened(tabId);
  const all = [...notes, ...(a.notes ?? []), ...h.notes];
  const dialogs = [...(a.dialogs ?? []), ...h.dialogs];
  return { ...a, ...(all.length ? { notes: all.slice(0, 6) } : {}), ...(dialogs.length ? { dialogs: dialogs.slice(0, 6) } : {}) };
}

/* ── what the tab shows, for the line the agent gets with the next message ── */

const reported = new Map<string, string>();
let reportTimer: ReturnType<typeof setTimeout> | undefined;

function schedulePageReport() {
  clearTimeout(reportTimer);
  reportTimer = setTimeout(reportPages, 300);
}

function reportPages() {
  const seen = new Set<string>();
  for (const c of controllers.values()) {
    const { sessionId } = c;
    // The page in front is the one the agent hears about.
    if (seen.has(sessionId) || activeTab(sessionId) !== c.tabId) continue;
    seen.add(sessionId);
    const p = getPage(c.tabId);
    // Settled pages only: a load in flight reports once it is done.
    if (p.loading) continue;
    const url = c.url() || p.url;
    const page = url && !p.error && /^https?:/.test(url) ? { url, title: p.title } : null;
    const key = page ? `${page.url}\n${page.title}` : '';
    if (reported.get(sessionId) === key) continue;
    reported.set(sessionId, key);
    void reportBrowserPage(sessionId, page);
  }
  for (const sessionId of [...reported.keys()]) {
    if (seen.has(sessionId)) continue;
    reported.delete(sessionId);
    void reportBrowserPage(sessionId, null);
  }
}

onPages(() => {
  if (controllers.size || reported.size) schedulePageReport();
});

/* ── requests from the bridge ── */

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Waits for `test` to hold on the tab's page (checked on every change), or gives up. */
function waitFor(tabId: string, test: () => boolean, ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    if (test()) return resolve(true);
    let off = () => {};
    const timer = setTimeout(() => {
      off();
      clearInterval(poll);
      resolve(test());
    }, ms);
    // Page changes and controllers registering both count; a slow poll covers the latter.
    const check = () => {
      if (!test()) return;
      clearTimeout(timer);
      clearInterval(poll);
      off();
      resolve(true);
    };
    off = onPages(check);
    const poll = setInterval(check, 150);
    void tabId;
  });
}

const originOf = (url: string) => {
  try {
    return new URL(url).origin;
  } catch {
    return '';
  }
};

/** How long the bar names the agent's work at least, so a quick step can be seen. */
export const MARK_MS = 700;
/** How long the mark stays after its step answered. */
export const MARK_LINGER_MS = 320;
const marks = new Map<string, number>();

/**
 * Shows the agent's work in the bar for its moment (at least long enough to be seen). The answer never
 * waits for that: the mark outlives a quick step by itself, and the next step's mark takes its place.
 */
async function marked<T>(tabId: string, op: AgentWork, fn: () => Promise<T>): Promise<T> {
  const started = Date.now();
  const mine = (marks.get(tabId) ?? 0) + 1;
  marks.set(tabId, mine);
  setPage(tabId, { agent: op, ...(DRIVES.has(op) ? { driving: true } : {}) });
  hands(tabId, true);
  try {
    return await fn();
  } finally {
    hands(tabId, false);
    const clear = () => {
      if (marks.get(tabId) !== mine) return;
      marks.delete(tabId);
      setPage(tabId, { agent: undefined });
    };
    // And a moment past the answer: the next step of a quick run takes the mark over, so the word does not blink between two steps.
    setTimeout(clear, Math.max(MARK_LINGER_MS, MARK_MS - (Date.now() - started)));
  }
}

/**
 * Tells the shell that a tool works this tab's page now (or stopped): a dialog the page raises
 * meanwhile is answered at once and reported, and a page that is not on show runs at full speed.
 */
function hands(tabId: string, on: boolean) {
  const n = Math.max(0, (handsOn.get(tabId) ?? 0) + (on ? 1 : -1));
  if (n) handsOn.set(tabId, n);
  else handsOn.delete(tabId);
  // Another tool still works this page: its dialogs stay answered.
  if (!on && n) return;
  tellHands(tabId, on);
}

/** Per tab, how many tools work its page right now. */
const handsOn = new Map<string, number>();

function tellHands(tabId: string, on: boolean) {
  const wc = controllers.get(tabId)?.guestId?.();
  const fn = (desktop as { browser?: { agent?: (id: number, on: boolean) => void } } | undefined)?.browser?.agent;
  if (wc && fn) fn(wc, on);
}

/**
 * A tab's page view is known to the shell now (BrowserTab.tsx, when its webview attached): a tool that
 * already works the tab (the open that made the view, a page brought back behind the window) is said
 * for this view too. Without it the shell took the first page's alert for the person's and showed the
 * system dialog, which nobody answers for a chat that is not on screen.
 */
export function pageAttached(tabId: string) {
  if (handsOn.has(tabId)) tellHands(tabId, true);
}

/** The tools that use the page as a person would: while one runs in a turn, the tab says the agent is driving. */
const DRIVES: ReadonlySet<AgentWork> = new Set<AgentWork>(['click', 'type', 'press', 'scroll', 'navigate', 'signIn']);

/** How long the agent keeps its hands off after the person used the page, and how long it waits for them at most. */
export const YIELD_QUIET_MS = 900;
export const YIELD_MAX_MS = 12_000;

/**
 * The person's pointer always wins: when they moved, clicked, scrolled or typed in the page a moment
 * ago, the agent's next action waits until they have been still for `YIELD_QUIET_MS` (at most `YIELD_MAX_MS`).
 */
async function yieldToPerson(c: PageController) {
  const tab = c.tabId;
  const until = Date.now() + YIELD_MAX_MS;
  try {
    for (;;) {
      const idle = Number(await within(c.run(userIdleScript), 3_000).catch(() => -1));
      if (!(idle >= 0 && idle < YIELD_QUIET_MS) || Date.now() > until) return;
      setPage(tab, { yielding: true });
      await sleep(YIELD_QUIET_MS - idle + 60);
    }
  } finally {
    if (getPage(tab).yielding) setPage(tab, { yielding: undefined });
  }
}

/** The pointer travels to an element and presses on it; a page or view without a pointer does nothing. */
async function pointAt(c: PageController, q: { ref?: string; selector?: string; text?: string }): Promise<{ error?: string }> {
  if (!c.point) return {};
  const loc = (await within(c.run(locateScript(q)), 4_000).catch(() => null)) as { error?: string; none?: boolean; rect?: { x: number; y: number; w: number; h: number }; vw?: number } | null;
  if (!loc || loc.none) return {};
  if (loc.error) return { error: String(loc.error).slice(0, 400) };
  if (!loc.rect || !(Number(loc.vw) > 0)) return {};
  await c.point(loc.rect, Number(loc.vw));
  await c.press?.();
  return {};
}

/**
 * The page is held for a sign-in: armed when the sign-in begins (before any card or fill) and ended
 * only by Electron main (electron/sign-in.ts), when a new document replaced the filled one or the
 * sign-in ended before anything was filled. Nothing the page does releases it.
 */
const held = (tab: string) => !!getPage(tab).filled;

/** Main said there are no tokens (sign-ins are off, for as long as the app runs): no later call waits to ask. */
let noTokens = false;

/** A token from Electron main for this request, for the page that serves it (none in the dev build, or with sign-ins off). */
async function attestFor(guestId: number | undefined): Promise<string | undefined> {
  const fn = (desktop as { browser?: { attest?: (id: number) => Promise<string | null> } } | undefined)?.browser?.attest;
  if (!fn || !guestId || noTokens) return undefined;
  try {
    const token = await fn(guestId);
    // Null is main's answer with sign-ins off (a page it will not vouch for is refused, not null):
    // the wait before the work is then for nothing, and in it the tab in front can change.
    if (token === null) noTokens = true;
    return token ?? undefined;
  } catch {
    return undefined;
  }
}

export async function handleBrowserRequest(req: BrowserRequest) {
  touchBackstage(req.sessionId);
  // Asked of main before the work starts, for the page that will serve it: the bridge believes main's
  // word about this token (which page, whether it is or became held), never the answer's own.
  const attest = await attestFor(controllers.get(activeTab(req.sessionId))?.guestId?.());
  let answer: BrowserAnswer;
  try {
    answer = await serve(req, attest);
  } catch (err) {
    answer = { ok: false, error: plainError(err) };
  }
  if (attest) answer = { ...answer, attest };
  void respondBrowser(req.sessionId, req.id, answer);
}

/** An error in words for the agent: never the shell's own wrapping ("Error invoking remote method …"). */
function plainError(err: unknown): string {
  const m = String((err as Error)?.message || '').replace(/^Error invoking remote method '[^']*':\s*(?:Error:\s*)?/, '');
  if (/WebFrame was removed|frame was destroyed|Render frame was disposed/i.test(m)) return 'The page went to another document while that ran. Look at where it is now, then try again.';
  if (/Script failed to execute/i.test(m)) return 'The page could not run that.';
  return m.slice(0, 300) || 'The Browser tab could not do that.';
}

/** How long a tool waits for a load in flight before it works with the page as it is. */
export const LOAD_WAIT_MS = 5_000;
/** How long a page may take to answer at all before a tool says that its scripts are busy. */
export const PING_MS = 4_000;
/** After the document is there, how long `browser_open` still gives the rest of the page (pictures, late scripts) to finish loading. */
export const OPEN_REST_MS = 1_200;

/** The tab each chat's agent last worked in: a call that finds another one in front says so. */
const lastTab = new Map<string, string>();

/**
 * When each tab's document settled (its load ended), by document: a read waits for the shell's word
 * that the load's log is complete only for a document that settled a moment ago. A page that keeps a
 * request open for ever (a stream) never gets that word, and every read of it waited and said the log
 * was still arriving.
 */
const settled = new Map<string, { doc: number; at: number }>();
export const LOG_FRESH_MS = 3_000;
onPages(() => {
  for (const tab of controllers.keys()) {
    const p = getPage(tab);
    if (p.loading || p.viewDoc === undefined) continue;
    if (settled.get(tab)?.doc !== p.viewDoc) settled.set(tab, { doc: p.viewDoc, at: Date.now() });
  }
});
/** The document's load ended long enough ago that whatever of its log was coming has come. */
const logSettled = (tab: string, doc: number | undefined) => {
  const s = settled.get(tab);
  return !!s && s.doc === doc && Date.now() - s.at > LOG_FRESH_MS;
};

/** The view's size each chat's agent was last told (said again only when it changed). */
const sizeTold = new Map<string, string>();

/** A load counts as arrived once its document is ready, whatever still loads in it (a slow picture, a stream). */
const docThere = (tab: string) => {
  const p = getPage(tab);
  return !p.loading || p.phase === 3;
};

const here = (sessionId: string) => useStore.getState().ui.activeSessionId === sessionId;

async function serve(req: BrowserRequest, attest?: string): Promise<BrowserAnswer> {
  if (!native && !devFrames) return { ok: false, weak: true, error: 'The Browser tab is only available in the desktop app.' };
  // The dev build's frames live only in the panel of the chat on screen.
  if (!native && !here(req.sessionId)) {
    return { ok: false, weak: true, error: 'The Browser tab shows another session right now. It works while the user has this session open.' };
  }
  const { sessionId } = req;

  if (req.op === 'open') {
    const url = req.url ?? '';
    if (!/^https?:\/\//i.test(url)) return { ok: false, error: 'Only http and https addresses open in the Browser tab.' };
    // Sable's own port on any loopback spelling is Sable itself (localhost for 127.0.0.1, [::1], a trailing dot).
    if (isOwnAddress(url, location.origin)) return { ok: false, error: 'Sable itself does not open in the Browser tab.' };
    // A new tab when the agent asks for one and the tab in front already shows a page; else the tab in front.
    const tab = req.newTab && getPage(activeTab(sessionId)).url ? (openTab(sessionId) ?? activeTab(sessionId)) : activeTab(sessionId);
    return marked(tab, 'open', async () => {
      takeHappened(tab);
      // The page view may not exist yet (panel closed, or another pane in front): open the panel on it.
      // The page is this chat's: a person who went to another chat meanwhile keeps that chat's panel
      // as it is, and this chat's page opens behind the window (browser-backstage.ts), where the
      // tools work it all the same; it is in the chat's own Browser tab when the person comes back.
      const st = useStore.getState();
      const onScreen = st.ui.activeSessionId === sessionId;
      // The size the agent asked for, before the page loads: it is laid out at that size from its first frame.
      if (req.device && getPage(tab).device !== req.device) setPage(tab, { device: req.device });
      if (!onScreen && native) await ensureBackstage(sessionId);
      // The ask is this chat's and this tab's own, with a number: the open is answered by the document
      // that number's navigation brings (page-nav.ts), never by a load that was in flight before it or
      // by another chat's page asked for in the same moment.
      const ask = askPage(sessionId, tab, url);
      if (onScreen) st.setUi({ railOpen: true, railTab: 'browser' });
      let readyAt = 0;
      const settled = await waitFor(
        tab,
        () => {
          const step = openStep(getPage(tab), ask, isTabOpen(tab));
          if (step === 'wait') {
            readyAt = 0;
            return false;
          }
          if (step === 'replaced' || step === 'failed' || step === 'nothing' || step === 'closed') return true;
          if (!(devFrames || !!controllers.get(tab))) return false;
          if (step === 'done') return true;
          // The document is there: what still loads in it gets a moment, not the whole time limit.
          readyAt ||= Date.now();
          return Date.now() - readyAt >= OPEN_REST_MS;
        },
        35_000,
      );
      const step = openStep(getPage(tab), ask, isTabOpen(tab));
      // A dev frame registers once its page answered (dev-frame.ts); a page that never does is not worked.
      if (devFrames && settled && step !== 'closed') await waitFor(tab, () => !!controllers.get(tab), 1_500);
      const p = getPage(tab);
      if (step === 'closed' || !getTabs(sessionId).ids.includes(tab)) return { ok: false, error: 'The user closed the tab before the page loaded.' };
      // Another browser_open took this tab before this one's page was there: its journal is that open's to tell.
      if (step === 'replaced') return { ok: false, error: `A later browser_open took this tab before ${url} had loaded. The tab is on ${getPage(tab).nav?.url || p.url || 'that other address'}.` };
      const happened = takeHappened(tab);
      if (!settled) {
        // An ask no tab took never loads later, behind an answer that said it did not open.
        if (dropAsk(tab, ask)) return { ok: false, error: 'The Browser tab did not open the page.' };
        return p.nav?.ask === ask && p.nav.state !== 'committed'
          ? { ok: false, url, error: `Nothing came back from ${url} in 35 seconds: the server accepted the connection and has not answered. Is it still starting?` }
          : { ok: false, url: p.url, error: `The page at ${p.url || url} had not finished arriving after 35 seconds. browser_read shows what is there.` };
      }
      if (step === 'failed' || p.error) return { ok: false, url: p.error ? p.url : url, error: p.error ? `The page did not load: ${loadFailure(p.errorCode, p.url)} (${p.error}).` : `The page did not load: nothing came back from ${url}.` };
      // No document came of it: a download, or an address the tab refused. The tab shows what it showed.
      if (step === 'nothing') {
        const shows = controllers.get(tab)?.url() || '';
        // Why, when the shell says: a download is reported a moment after the load gave up.
        await sleep(350);
        const why = [...happened.notes, ...takeHappened(tab).notes].find((n) => /download/i.test(n));
        return { ok: false, url: shows, error: `${why ?? 'That address did not open as a page.'} The tab still shows ${shows || 'what it showed before'}.` };
      }
      // The title often arrives just after the load.
      if (!p.title) await waitFor(tab, () => !!getPage(tab).title, 800);
      const now = getPage(tab);
      worked.set(tab, born.get(tab) ?? 0);
      lastTab.set(sessionId, tab);
      const c = controllers.get(tab);
      const size = c?.size?.();
      const notes = [...happened.notes];
      if (now.loading) notes.push('Some of the page is still loading (a picture, a script or a stream); the document itself is there.');
      // The size of the view, when it is not the one this chat's agent was last told.
      const sized = size ? `${size.w} x ${size.h}` : '';
      if (size && sizeTold.get(sessionId) !== sized) {
        sizeTold.set(sessionId, sized);
        notes.push(`The view is ${sized} CSS pixels${size.w < 700 && now.device === 'desktop' ? ', as narrow as the side panel: a page that adapts shows its narrow layout (browser_open with \`view\` "laptop" lays it out 1280 wide)' : ''}.`);
      }
      return { ok: true, url: c?.url() || now.url, title: now.title, ...(now.status && now.status >= 400 ? { status: now.status } : {}), ...(notes.length ? { notes } : {}), ...(happened.dialogs.length ? { dialogs: happened.dialogs } : {}) };
    });
  }

  // Every tool works on the tab in front when the call comes, and stays on that tab until it is done.
  const tab = activeTab(sessionId);
  let c = controllers.get(tab);
  let p = getPage(tab);
  // Address and title only: known without the page's view.
  if (req.op === 'state') return p.url || c ? { ok: true, url: c?.url() || p.url, title: p.title } : { ok: false, error: 'No page is open in the Browser tab. Use browser_open to open one.' };
  if (!c) {
    if (!p.url) return { ok: false, error: 'No page is open in the Browser tab. Use browser_open to open one.' };
    if (!native) return { ok: false, error: `The Browser tab is closed. Use browser_open to open ${p.url} again.` };
    // The chat's Browser tab is not there (the chat is not on screen, or its panel was never opened on
    // it): the page is loaded behind the window, where every tool works it as it would in the panel.
    await ensureBackstage(sessionId);
    await waitFor(tab, () => !!controllers.get(tab), 6_000);
    c = controllers.get(tab);
    if (!c) return { ok: false, error: `The page could not be brought back. Use browser_open to open ${p.url} again.` };
  }
  // A view that only just started: its document must be there before anything can run in it.
  if (c.ready && !c.ready()) await waitFor(tab, () => controllers.get(tab) !== c || !!c!.ready?.() || !!getPage(tab).error || !!getPage(tab).crashed, 10_000);
  if (controllers.get(tab) !== c) return { ok: false, error: 'The page was replaced while it was starting. Try again.' };
  p = getPage(tab);
  const url = c.url() || p.url;
  // While a sign-in is under way on this page, the agent gets nothing of it.
  if (p.signing && req.op !== 'signIn') return { ok: false, url, error: 'A sign-in is under way on this page. Wait for it to finish.' };
  if (!/^https?:/i.test(url)) return { ok: false, error: 'Sable reads only web pages (http or https).' };
  if (req.expectOrigin && originOf(url) !== req.expectOrigin) return { ok: false, error: 'The page changed while it was being checked. Try again.' };
  // A page that crashed or hangs is started again by a reload: that one tool goes through.
  const restart = req.op === 'navigate' && req.action === 'reload';
  if (!restart) {
    if (p.crashed) return { ok: false, url, error: 'The page stopped working (its process ended). browser_navigate with action "reload" starts it again.' };
    if (p.hung) return { ok: false, url, error: 'The page is not responding: a script in it is busy, perhaps in a loop. browser_navigate with action "reload" starts it again.' };
    if (p.error) return { ok: false, url, error: `The page did not load: ${loadFailure(p.errorCode, url)} (${p.error}). browser_open opens an address; browser_navigate with action "reload" tries this one again.` };
  }

  // The page is another one than the agent last worked in: said once, with this answer.
  const notes: string[] = [];
  const view = born.get(tab) ?? 0;
  const was = lastTab.get(sessionId);
  lastTab.set(sessionId, tab);
  if (was && was !== tab) notes.push(`${isTabOpen(was) ? 'Another tab is in front than the one you last worked in (the user went to it)' : 'The tab you last worked in was closed by the user'}: this is the tab in front now, on ${url}.`);
  else if (worked.has(tab) && worked.get(tab) !== view) notes.push('This page was loaded again since your last step (its tab was closed and opened again, it was restarted, or Sable let it go to save memory while other chats used theirs): what was typed or opened in it is gone, and references from an earlier outline no longer work.');
  worked.set(tab, view);
  const done = (a: BrowserAnswer) => withHappened(tab, a, notes);

  // A load in flight: wait a little for its document, then work with the page as it is.
  if (!restart && !docThere(tab)) {
    await waitFor(tab, () => docThere(tab), LOAD_WAIT_MS);
    if (!docThere(tab)) notes.push(`The tab is still loading ${getPage(tab).url || 'a page'} and nothing has come back yet; this is the page as it is now.`);
  }

  if (req.op === 'signIn') return marked(tab, 'signIn', () => signIn(req, c!, url, attest ?? ''));

  // A reload of a page that answers nothing: such a page cannot reload itself either, so it starts over in a fresh view.
  if (restart && !p.crashed && !p.hung && !p.error) {
    const alive = await within(c.run('1'), 1_500).then(
      () => true,
      () => false,
    );
    if (!alive && controllers.get(tab) === c) setPage(tab, { hung: true });
  }

  // A page whose scripts are busy answers nothing: said after a few seconds, not after the whole time limit.
  if (!restart && req.op !== 'logs' && req.op !== 'screenshot') {
    const alive = await within(c.run('1'), PING_MS).then(
      () => true,
      () => false,
    );
    if (controllers.get(tab) !== c) return { ok: false, error: 'The page was replaced meanwhile. Try again.' };
    if (!alive) return done({ ok: false, url, error: `The page did not answer in ${PING_MS / 1000} seconds: a script in it is busy (a long task, or a loop). Try again in a moment; browser_navigate with action "reload" starts the page again, browser_screenshot still shows it.` });
  }

  if (req.op === 'read') {
    return marked(tab, 'read', async () => {
      const doc = getPage(tab).viewDoc;
      const changed = () => {
        const page = getPage(tab);
        return controllers.get(tab) !== c || page.viewDoc !== doc || (doc !== undefined && (page.logDoc ?? 0) > doc);
      };
      // The DOM answer and the shell's batches arrive on separate channels, even for a reload
      // of the same URL. A ready marker follows this document's entries through the window store.
      const [r] = await Promise.all([
        c!.read(req.selector, TEXT_MAX),
        native && !logSettled(tab, doc) && waitFor(tab, () => changed() || (!!doc && getPage(tab).loadedLog === doc), LOAD_LOG_MS),
      ]);
      if (r.badSelector) return { ok: false, url, error: `"${req.selector}" is not a valid CSS selector.` };
      if (r.missing) return done({ ok: false, url, error: `Nothing on the page matches "${req.selector}".${r.hint ? ` Close to it: ${r.hint}.` : ' browser_snapshot lists what is there; without a selector the whole page is read.'}` });
      const page = getPage(tab);
      const nowUrl = c!.url() || url;
      if (changed() || (req.expectOrigin && originOf(nowUrl) !== req.expectOrigin)) {
        return { ok: false, error: 'The page went to another document during the read. Read it again.' };
      }
      const answer: BrowserAnswer = {
        ok: true,
        url: nowUrl,
        title: r.title || page.title,
        text: r.text.slice(0, TEXT_MAX),
        truncated: r.length > TEXT_MAX,
        total: r.length,
        timedOut: native && (!doc || page.loadedLog !== doc) && !logSettled(tab, doc),
        ...(page.status && page.status >= 400 ? { status: page.status } : {}),
      };
      if (native && (!doc || page.logDoc !== doc)) return done(answer);
      const log = getLog(tab);
      return done({
        ...answer,
        console: log.console.slice(-30),
        failed: log.failed.slice(-30),
        more: { console: log.more.console + Math.max(0, log.console.length - 30), failed: log.more.failed + Math.max(0, log.failed.length - 30) },
      });
    });
  }

  // While the page is held for a sign-in: no scripts, pictures or logs for the agent, until a new document replaces it.
  if ((req.op === 'eval' || req.op === 'screenshot' || req.op === 'logs') && held(tab)) {
    return { ok: false, url, error: 'This page holds a sign-in. Scripts, screenshots and logs are refused until it loads another page (browser_navigate reload works); browser_snapshot and browser_read work.' };
  }

  if (req.op !== 'screenshot') {
    return marked(tab, req.op, async () => {
      const a = await work(req, c!, url).catch((err): BrowserAnswer => ({ ok: false, url, error: plainError(err) }));
      // The person closed the tab while the tool worked in it: that, not whatever the page's end looked like from inside.
      if (!isTabOpen(tab)) {
        const front = getPage(activeTab(sessionId)).url;
        return { ok: false, error: `The user closed the tab while this ran. ${front ? `The tab in front now shows ${front}.` : 'No page is open now: browser_open opens one.'}` };
      }
      return done(a);
    });
  }

  return marked(tab, 'screenshot', async () => {
    if (!native) return { ok: false, url, error: 'Screenshots need the desktop app.' };
    let image: string;
    try {
      image = await c!.capture();
    } catch (err) {
      // A view that could not be pictured where it is hidden: on the chat's own screen it is brought to the front, once.
      if (!here(sessionId) || inBackstage(sessionId)) return done({ ok: false, url, error: `No picture of the page could be taken (${plainError(err)}). browser_read and browser_snapshot still work.` });
      useStore.getState().setUi({ railOpen: true, railTab: 'browser' });
      await sleep(450);
      try {
        image = await c!.capture();
      } catch (again) {
        return done({ ok: false, url, error: `No picture of the page could be taken (${plainError(again)}). browser_read and browser_snapshot still work.` });
      }
    }
    const size = await imageSize(image);
    const css = c!.size?.();
    return done({ ok: true, url: c!.url() || url, title: getPage(tab).title, image, ...size, ...(css ? { notes: [`It shows the part of the page in view, ${css.w} x ${css.h} CSS pixels; browser_scroll brings another part into view.`] } : {}) });
  });
}

/** A page script's answer, or a plain failure when the page does not give one in time (it went away, or hangs). */
function within<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([p, new Promise<T>((_, no) => setTimeout(() => no(new Error('The page did not answer in time.')), ms))]);
}

const isLocal = (url: string) => {
  try {
    const h = new URL(url).hostname.toLowerCase();
    return h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h === '::1' || h.endsWith('.localhost');
  } catch {
    return false;
  }
};

type Done = { error?: string; target?: string; text?: string; title?: string; count?: number; truncated?: boolean; length?: number; timedOut?: boolean; secret?: boolean; several?: string; over?: string; holds?: string; left?: number; syntax?: string };
const plain = (v: unknown): Done => (v && typeof v === 'object' ? (v as Done) : {});
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : undefined);

/** The tools that work the page: outline, click, type, press, scroll, script, logs, wait, history. */
async function work(req: BrowserRequest, c: PageController, url: string): Promise<BrowserAnswer> {
  // The tab the call started on, even if another one comes to the front meanwhile.
  const tab = c.tabId;
  const before = c.url() || url;
  const q = { ref: req.ref, selector: req.selector };
  const docBefore = getPage(tab).viewDoc ?? 0;
  /**
   * After an action: a load it started is waited for (until its document is there, not until the last
   * picture in it), then where the page is. `settle`: how long the page gets to start one.
   */
  const after = async (extra: Partial<BrowserAnswer> = {}, settle = 250): Promise<BrowserAnswer> => {
    await sleep(settle);
    const notes = [...(extra.notes ?? [])];
    if (getPage(tab).loading) {
      // A load that brings a new document counts once that document is ready; one inside the page (a frame) once it ends.
      await waitFor(tab, () => !getPage(tab).loading || (getPage(tab).phase === 3 && (getPage(tab).viewDoc ?? 0) !== docBefore), 10_000);
      const p = getPage(tab);
      if (p.loading && (p.viewDoc ?? 0) === docBefore) notes.push(`The page started loading ${p.url && p.url !== before ? p.url : 'another address'} and nothing has come back after 10 seconds; it still shows the page from before. browser_wait waits longer.`);
    }
    const p = getPage(tab);
    const now = controllers.get(tab)?.url() || p.url;
    if (p.error) notes.push(`The page it went to did not load: ${loadFailure(p.errorCode, p.url)} (${p.error}).`);
    const moved = now.split('#')[0] !== before.split('#')[0] || (p.viewDoc ?? 0) !== docBefore;
    return { ok: true, url: now, title: p.title, navigated: moved || undefined, ...(moved && p.status && p.status >= 400 ? { status: p.status } : {}), ...extra, ...(notes.length ? { notes } : {}) };
  };
  /**
   * A page script's answer within `ms`, or a failure the moment the page goes to another document:
   * the shell does not say that a script's document is gone, its answer just never comes.
   */
  const inDoc = <T,>(run: Promise<T>, ms: number): Promise<T> => {
    let off = () => {};
    const gone = new Promise<T>((_, no) => {
      off = onPages(() => {
        if ((getPage(tab).viewDoc ?? 0) !== docBefore || controllers.get(tab) !== c) no(new Error('WebFrame was removed'));
      });
    });
    return Promise.race([within(run, ms), gone]).finally(off);
  };
  /** What a click, a field or a scroll says beside its target. */
  const beside = (r: Done): string[] => [
    ...(r.several ? [r.several] : []),
    ...(r.over ? [`At its centre ${text(r.over, 160)} lies over it: a person's click would land on that instead.`] : []),
    ...(typeof r.holds === 'string' ? [`The field now holds "${text(r.holds, 80)}": the page changed or refused what was typed.`] : []),
  ];

  // The person's pick mode swallows clicks and keys in the page: an action of the agent ends it first.
  if (req.op === 'click' || req.op === 'type' || req.op === 'press') await within(c.run(pickCancelScript), 3_000).catch(() => {});
  if (req.op === 'click' || req.op === 'type' || req.op === 'press' || req.op === 'scroll') await yieldToPerson(c);

  switch (req.op) {
    case 'snapshot': {
      const values = !held(c.tabId);
      const r = plain(await within(c.run(snapshotScript(SNAPSHOT_MAX, values, req.selector)), 8_000));
      if (r.error) return { ok: false, url: before, error: String(r.error).slice(0, 400) };
      return { ok: true, url: before, title: text(r.title, 300) || getPage(tab).title, text: text(r.text, SNAPSHOT_MAX) ?? '', count: Number(r.count) || 0, truncated: r.truncated === true, total: Number(r.left) || 0 };
    }
    case 'click': {
      // The pointer travels there and presses; only then the click.
      const pointed = await pointAt(c, { ...q, text: req.find });
      if (pointed.error) return { ok: false, url: before, error: pointed.error };
      const r = plain(await within(c.run(clickScript({ ...q, text: req.find }), true), 8_000));
      if (r.error) return { ok: false, url: before, error: String(r.error).slice(0, 600) };
      return after({ target: text(r.target, 200), notes: beside(r) });
    }
    case 'type': {
      // Shows where it types: the pointer goes to the field and presses into it.
      if (q.ref || q.selector) {
        const pointed = await pointAt(c, q);
        if (pointed.error) return { ok: false, url: before, error: pointed.error };
      }
      const r = plain(await within(c.run(typeScript(q, (req.text ?? '').slice(0, 2_000), req.submit === true), true), 8_000));
      if (r.error) return { ok: false, url: before, error: String(r.error).slice(0, 600) };
      // Typing alone starts no load: only a submit is given the time to start one.
      return after({ target: text(r.target, 200), notes: beside(r) }, req.submit === true ? 250 : 60);
    }
    case 'press': {
      const key = req.key ?? '';
      const focus = plain(await within(c.run(focusedScript), 5_000));
      // Characters into a password field would be typing it, one key at a time.
      if (focus.secret && /(^|\+)[\x21-\x7e]$/.test(key)) return { ok: false, url: before, error: 'Sable does not type into password or payment fields. Ask the user to fill this one in the Browser tab.' };
      await within(c.run(keyProbeScript), 5_000);
      const sent = await c.key(key).catch(() => false);
      await sleep(90);
      const moved = getPage(tab).loading || (c.url() || '') !== before;
      const arrived = moved || (sent && (await within(c.run(keyProbeRead), 5_000).catch(() => true)) === true);
      // The shell's key did not reach the page (no focus in it): the same press as events on the focused element.
      if (!arrived) await within(c.run(pressScript(key), true), 5_000);
      const a = await after();
      // What has focus now: a Tab moved it, an Escape may have closed what held it.
      const now = a.navigated ? {} : plain(await within(c.run(focusedScript), 3_000).catch(() => ({})));
      return { ...a, target: text(now.target, 200) };
    }
    case 'scroll': {
      // The page glides while the pointer rests where it is.
      const r = plain(await within(c.run(scrollScript(q, req.to, req.by, !!c.point)), 5_000));
      if (r.error) return { ok: false, url: before, error: String(r.error).slice(0, 600) };
      return { ok: true, url: before, title: getPage(tab).title, target: text(r.target, 200), text: text(r.text, 200) };
    }
    case 'eval': {
      let r: Done;
      // A script that does not parse never starts, and the shell then says only that something failed: the page's own parser is asked first.
      const check = plain(await within(c.run(evalCheckScript(req.script ?? '', !isLocal(before))), 3_000).catch(() => ({})));
      if (check.syntax) return { ok: false, url: before, error: `The script does not parse: ${text(check.syntax, 300)}. It is the body of an async function (use \`return\`, \`await\` is allowed).` };
      try {
        r = plain(await inDoc(c.run(evalScript(req.script ?? '', EVAL_MAX, EVAL_MS, !isLocal(before)), true), EVAL_MS + 3_000));
      } catch (err) {
        const gone = controllers.get(tab) !== c || (getPage(tab).viewDoc ?? 0) !== docBefore || /WebFrame was removed|destroyed/i.test(String((err as Error)?.message));
        if (gone) return after({ text: 'undefined', notes: ['The page went to another document while the script ran, so it has no result.'] });
        return { ok: false, url: before, error: `The script did not run (${plainError(err)}). It is the body of an async function: check its syntax.` };
      }
      if (r.error) return { ok: false, url: before, error: String(r.error).slice(0, 500) };
      return after({ text: text(r.text, EVAL_MAX) ?? 'undefined', truncated: (Number(r.length) || 0) > EVAL_MAX });
    }
    case 'logs': {
      const log = getLog(tab);
      if (req.kind === 'network') {
        const got = (await within(c.run(requestsScript(LINES_MAX)), 5_000)) as { total?: number; requests?: { url?: unknown; kind?: unknown; status?: unknown; ms?: unknown }[] } | null;
        const requests = (Array.isArray(got?.requests) ? got.requests : []).slice(-LINES_MAX).map((e) => ({ url: String(e.url ?? '').slice(0, 300), kind: String(e.kind ?? '').slice(0, 20), status: Number(e.status) || undefined, ms: Number(e.ms) || 0 }));
        // Requests that failed outright have no timing entry: the shell saw them.
        const known = new Set(requests.filter((r) => (r.status ?? 0) >= 400).map((r) => r.url));
        const failed = log.failed.filter((f) => !known.has(f.url)).slice(-20).map((f) => ({ url: f.url, method: f.method, status: f.status, error: f.status ? undefined : f.error || 'failed' }));
        return { ok: true, url: before, title: getPage(tab).title, requests: [...requests, ...failed], more: { failed: Math.max(0, (Number(got?.total) || 0) - requests.length) } };
      }
      return { ok: true, url: before, title: getPage(tab).title, lines: log.lines.slice(-LINES_MAX), more: { console: log.moreLines + Math.max(0, log.lines.length - LINES_MAX) } };
    }
    case 'wait': {
      const ms = Math.max(100, Math.min(30_000, req.timeoutMs ?? 5_000));
      const started = Date.now();
      const left = () => ms - (Date.now() - started);
      // The network, where the shell can say which requests are still out: the page's own list only has those that ended.
      if (!req.selector && c.pending) {
        let still: string[] = [];
        for (;;) {
          const live = controllers.get(tab) ?? c;
          const n = await within(live.pending?.() ?? Promise.resolve({ count: 0, quietMs: 1e9, urls: [] }), 3_000).catch(() => ({ count: 0, quietMs: 1e9, urls: [] as string[] }));
          still = n.urls;
          if (!getPage(tab).loading && n.count === 0 && n.quietMs >= 500) break;
          if (left() <= 0) {
            const p = getPage(tab);
            return { ok: true, url: live.url() || p.url, title: p.title, count: Date.now() - started, timedOut: true, text: still.length ? `Still out: ${still.join(', ')}${n.count > still.length ? ` and ${n.count - still.length} more` : ''}.` : p.loading ? 'The page is still loading.' : '' };
          }
          await sleep(Math.min(120, Math.max(20, left())));
        }
        const p = getPage(tab);
        return { ok: true, url: (controllers.get(tab) ?? c).url() || p.url, title: p.title, count: Date.now() - started };
      }
      // A selector outlives a navigation: the wait goes on in the document the page went to. Asked in
      // short turns, so a turn whose document went away costs a moment and not the rest of the time.
      let moved = false;
      for (;;) {
        if (!isTabOpen(tab)) return { ok: false, error: 'The user closed the tab.' };
        const live = controllers.get(tab) ?? c;
        const turn = Math.max(100, Math.min(1_000, left()));
        let r: Done;
        try {
          r = plain(await within(live.run(waitScript(req.selector, turn)), turn + 1_500));
        } catch {
          moved = true;
          if (left() > 0) await sleep(150);
          r = { timedOut: true, text: '' };
        }
        if (r.error) return { ok: false, url: before, error: String(r.error).slice(0, 400) };
        if (r.timedOut && left() > 0) continue;
        const now = live.url() || before;
        const why = r.timedOut ? [text(r.text, 400), moved || now.split('#')[0] !== before.split('#')[0] ? `The page went to another document meanwhile (${now}).` : ''].filter(Boolean).join(' ') : undefined;
        return { ok: true, url: now, title: text(r.title, 300) || getPage(tab).title, count: Date.now() - started, timedOut: r.timedOut === true || undefined, text: why };
      }
    }
    case 'navigate': {
      const action = req.action ?? 'reload';
      const viewBefore = born.get(tab) ?? 0;
      let sawLoad = false;
      if (!c.history(action)) return { ok: false, url: before, error: action === 'reload' ? 'The page could not be reloaded.' : `There is no page to go ${action} to.` };
      // A step inside one document (a hash, pushState) never loads: a short wait tells the two apart.
      await waitFor(tab, () => (sawLoad ||= getPage(tab).loading), 1_200);
      let readyAt = 0;
      // The page may still have been loading when this was asked: only another document than that one
      // (or another place in it) is this step's answer, never the old page being ready (page-nav.ts).
      const where = () => historyStep(getPage(tab), docBefore, before, controllers.get(tab)?.url() || getPage(tab).url, (born.get(tab) ?? 0) !== viewBefore);
      if (sawLoad) {
        await waitFor(
          tab,
          () => {
            const step = where();
            if (step === 'done') return true;
            if (step === 'wait') {
              readyAt = 0;
              return false;
            }
            readyAt ||= Date.now();
            return Date.now() - readyAt >= OPEN_REST_MS;
          },
          30_000,
        );
      }
      const p = getPage(tab);
      if (p.error) return { ok: false, url: p.url, error: `The page did not load: ${loadFailure(p.errorCode, p.url)} (${p.error}).` };
      if (sawLoad && where() === 'wait') return { ok: false, url: p.url, error: `Nothing came back from ${p.url} in 30 seconds.` };
      // The title often arrives just after the load.
      if (sawLoad && !p.title) await waitFor(tab, () => !!getPage(tab).title, 800);
      // A page that hung or crashed started over in a new view.
      worked.set(tab, born.get(tab) ?? 0);
      const now = getPage(tab);
      return { ok: true, url: controllers.get(tab)?.url() || now.url, title: now.title, ...(now.status && now.status >= 400 ? { status: now.status } : {}) };
    }
    default:
      return { ok: false, error: 'The Browser tab does not know that request.' };
  }
}

/** The origin a sign-in may be filled on: https anywhere, http on this machine only. */
export function signInAllowed(url: string): string | undefined {
  try {
    const u = new URL(url);
    if (u.protocol === 'https:' || (u.protocol === 'http:' && isLocal(url))) return u.origin;
  } catch {
    /* not an address */
  }
  return undefined;
}

/** The desktop shell's sign-in calls (electron/preload.ts): main fills, the window never holds a saved password. */
type SignInShell = {
  begin(webContentsId: number, origin: string, token: string): Promise<{ ticket: string; hold: string; canSave: boolean; address: string; action: string }>;
  fill(webContentsId: number, ticket: string, cred: { kind: 'typed'; username: string; password: string; save: boolean } | { kind: 'saved'; id: string; username: string }, token: string): Promise<{ ok: boolean; code: string; user?: string }>;
  cancel(webContentsId: number, ticket: string, token: string, why: 'cancelled' | 'not-looking'): Promise<void>;
  finish(webContentsId: number, hold: string, how: 'continue' | 'close'): Promise<boolean>;
};
const shell = () => (desktop as { browser?: { signIn?: SignInShell } } | undefined)?.browser?.signIn;

/** After a fill, the person ends the hold from the tab's own line (BrowserAgentUi.tsx): Continue or Close. */
export async function finishSignIn(tabId: string, how: 'continue' | 'close') {
  const c = controllers.get(tabId);
  const hold = getPage(tabId).hold;
  const wc = c?.guestId?.();
  if (!hold || !wc) return;
  await shell()?.finish(wc, hold, how).catch(() => false);
}

/**
 * browser_sign_in on the tab's page. The agent named the fields; the person (or a sign-in they saved
 * for exactly this origin) supplies the values; Electron main fills and submits (electron/sign-in-core.ts).
 * Every outcome the agent hears is main's, as a fixed code bound to this request's token: what this
 * function answers itself is never passed on. Only in the desktop app: the dev build's frame cannot sign in.
 */
async function signIn(req: BrowserRequest, c: PageController, url: string, token: string): Promise<BrowserAnswer> {
  const tab = c.tabId;
  const sh = shell();
  const wc = c.guestId?.() ?? 0;
  const no: BrowserAnswer = { ok: false, url };
  if (!native || !sh || !wc || !token) return no;
  const origin = signInAllowed(url);
  if (!origin || req.expectOrigin !== origin) return no;
  const refs = { userRef: req.userRef ?? '', passRef: req.passRef ?? '', ...(req.submitRef ? { submitRef: req.submitRef } : {}) };
  if (!/^e\d{1,6}$/.test(refs.userRef) || !/^e\d{1,6}$/.test(refs.passRef)) return no;
  // Where the fields stand, for the pointer only, read before main replaces the page (no value is read or written).
  const probe = (await within(c.run(signInProbeScript(refs, false)), 5_000).catch(() => null)) as { error?: string; origin?: string; user?: Rect; pass?: Rect; submit?: Rect | null; vw?: number } | null;

  // The card is only for a person who is looking: this window focused and its Browser tab on screen.
  // Only in this chat's own panel (each chat has its own): never opened in the chat now on screen.
  if (useStore.getState().ui.activeSessionId === c.sessionId) useStore.getState().setUi({ railOpen: true, railTab: 'browser' });
  const looking = () => document.visibilityState === 'visible' && document.hasFocus() && activeTab(c.sessionId) === tab && useStore.getState().ui.activeSessionId === c.sessionId;
  if (!looking()) {
    void sh.cancel(wc, '', token, 'not-looking').catch(() => {});
    return no;
  }
  // Main arms the hold, loads the page again and finds its form before any card shows.
  let begun: { ticket: string; hold: string; canSave: boolean; address: string; action: string };
  try {
    begun = await sh.begin(wc, origin, token);
  } catch {
    return no;
  }
  setPage(tab, { filled: true, signing: true, hold: begun.hold });
  let filling = false;
  try {
    const saved = await listSignIns(origin).catch(() => []);
    const here = () => signInAllowed(c.url() || getPage(tab).url) === origin && controllers.get(tab) === c;
    const alive = { cancelled: () => !here() || document.visibilityState !== 'visible' || activeTab(c.sessionId) !== tab };
    // Always asked: the person chooses on the visible card every time (nothing picks an entry by itself).
    const choice: SignInChoice = await askSignIn({ tabId: tab, origin, address: begun.address, action: begun.action, saved, canSave: begun.canSave }, alive);
    if (choice.kind === 'cancel') return no;

    // Watch it: the pointer goes to each field and the submit control; main then fills and sends.
    if (c.point && probe?.vw && !probe.error) {
      for (const r of [probe.user, probe.pass, probe.submit]) {
        if (!r) continue;
        await c.point(r, probe.vw);
        await c.press?.();
      }
    }
    filling = true;
    const cred = choice.kind === 'saved' ? { kind: 'saved' as const, id: choice.id, username: choice.username } : { kind: 'typed' as const, username: choice.username, password: choice.password, save: choice.save };
    const r = await sh.fill(wc, begun.ticket, cred, token).catch(() => ({ ok: false, code: 'failed' }) as { ok: boolean; code: string; user?: string });
    if (!r.ok || r.code !== 'signed-in') return no;
    setPage(tab, { signedInAs: String(r.user ?? '').slice(0, 200) });
    return { ok: true, url };
  } finally {
    setPage(tab, { signing: undefined });
    // Nothing was handed to main: the ticket ends here, and with it the hold (main says when).
    if (!filling) void sh.cancel(wc, begun.ticket, token, 'cancelled').catch(() => {});
  }
}

type Rect = { x: number; y: number; w: number; h: number };

function imageSize(src: string): Promise<{ width?: number; height?: number }> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => resolve({});
    img.src = src;
  });
}

/** A failed load in plain words (the same words the tab shows). */
function loadFailure(code: number | undefined, url: string): string {
  let host = url;
  try {
    host = new URL(url).host;
  } catch {
    /* keep the address */
  }
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(:|$)|\.localhost(:|$)/.test(host);
  const c = code ?? 0;
  if (c === -102 || c === -101 || c === -100 || c === -109) return local ? `Nothing is running at ${host}` : `${host} refused to connect`;
  if (c === -105 || c === -137) return `Could not find ${host}`;
  if (c === -106) return 'You are offline';
  if (c === -7 || c === -118) return `${host} took too long to answer`;
  return `${host} did not load`;
}

export { readScript } from './browser-scripts';
