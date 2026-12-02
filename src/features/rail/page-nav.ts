/**
 * Which document answers which `browser_open` (pure; BrowserTab.tsx feeds it the page view's events,
 * browser-agent.ts reads it).
 *
 * Before, an open watched the tab's `loading` flag and its count of documents. A tab that was still
 * loading when the agent asked for another address gave the open the wrong page: the load in flight
 * stopped (the engine drops it for the new one) and the open took that stop for its own, answering
 * "did not open as a page" or, when the old document arrived in that moment, with the old page's
 * address and title; and two chats that asked in the same moment shared one slot for the wanted
 * address (`ui.browserUrl`), so one chat's page was never opened.
 *
 * Now every open is an ask with a number of its own (`browser-store.ts` `askPage`, one per tab), the
 * tab says when it has told its view to load that ask (`navAsked`), and each event of the view moves
 * that ask's navigation on. The open is answered by the document its own navigation brought.
 *
 * The order of the events is the engine's, measured off screen in Electron's own page view and in the
 * `<webview>` tag (2 Dec 2026): `tests/browser-open-nav.test.ts` replays the sequences. What holds in
 * all of them: a navigation is started (`did-start-navigation`) before it commits; a load dropped for a
 * new one reports no stop and no failure before the commit (only the engine's own "aborted", after the
 * new one began, which the tab does not pass on); a download and an address that brings no page stop
 * with neither a commit nor a failure; a place in the page already shown reports `did-navigate-in-page`.
 */

export interface PageNav {
  /** The ask this tab's view was last told to load. */
  ask: number;
  /** The address asked for. */
  url: string;
  /**
   * `asked`: the view was told. `begun`: the engine started a navigation to that address.
   * `committed`: its document is the one in the view (`doc`). `failed`: it brought no document
   * (refused, no answer, a bad address). `stopped`: it ended with no document and no failure (a download).
   */
  state: 'asked' | 'begun' | 'committed' | 'failed' | 'stopped';
  /** The view's document count (`PageState.viewDoc`) at this navigation's commit. */
  doc?: number;
}

/** What the transitions read of a page. */
export interface NavPage {
  url: string;
  loading: boolean;
  phase: 1 | 2 | 3;
  viewDoc?: number;
  nav?: PageNav;
}

/** Two addresses that name the same document (a place in the page aside). */
export const sameDocument = (a: string, b: string): boolean => bare(a) === bare(b);
function bare(url: string): string {
  const cut = url.split('#')[0];
  try {
    return new URL(cut).href;
  } catch {
    return cut;
  }
}

const open = (n: PageNav | undefined): n is PageNav => !!n && (n.state === 'asked' || n.state === 'begun');

/** The tab told its view to load `url` for ask `ask`. */
export function navAsked(url: string, ask: number): PageNav {
  return { ask, url, state: 'asked' };
}

/** The person (or the app) sent the tab elsewhere while an ask's navigation was still open: nothing came of that ask. */
export function navLeft(p: NavPage): PageNav | undefined {
  const n = p.nav;
  return open(n) ? { ask: n.ask, url: n.url, state: 'stopped' } : n;
}

/** The engine started a main-frame navigation to another document (`did-start-navigation`, not in place). */
export function navBegan(p: NavPage): PageNav | undefined {
  const n = p.nav;
  // The first navigation the view starts after it was told is the one it was told: the engine begins it at once.
  if (!n || n.state !== 'asked') return n;
  return { ...n, state: 'begun' };
}

/** A document committed in the view (`did-navigate`); `doc`: the view's count with it. */
export function navCommitted(p: NavPage, url: string, doc: number): PageNav | undefined {
  const n = p.nav;
  if (!open(n)) return n;
  // The engine starts a navigation before it commits it, always. A document that arrives before ours
  // began is the one a load in flight brought in the moment we asked: ours is still on its way.
  if (n.state === 'asked' && !sameDocument(url, n.url)) return n;
  return { ask: n.ask, url: n.url, state: 'committed', doc };
}

/** The view went to a place in the document it already shows (`did-navigate-in-page`): an ask for that same document is answered by it. */
export function navInPage(p: NavPage, url: string): PageNav | undefined {
  const n = p.nav;
  if (!open(n) || !sameDocument(url, n.url)) return n;
  return { ask: n.ask, url: n.url, state: 'committed', doc: p.viewDoc ?? 0 };
}

/** A main-frame load failed for a reason of its own (`did-fail-load`, never the engine's "dropped for another"). */
export function navFailed(p: NavPage, url: string): PageNav | undefined {
  const n = p.nav;
  if (!open(n)) return n;
  // Before ours began, a failure is the earlier load's unless it names our address.
  if (n.state === 'asked' && !sameDocument(url, n.url)) return n;
  return { ask: n.ask, url: n.url, state: 'failed' };
}

/** The view stopped loading (`did-stop-loading`). A navigation that had begun and brought neither a document nor a failure brought none (a download). */
export function navStopped(p: NavPage): PageNav | undefined {
  const n = p.nav;
  if (!n || n.state !== 'begun') return n;
  return { ask: n.ask, url: n.url, state: 'stopped' };
}

/**
 * Where a back, forward or reload stands, asked while the view showed document `docBefore` at `urlBefore`
 * (`moved`: the view is another one since, a page started over). A page that was still loading when it
 * was asked keeps `loading` and its old `phase` until the new document commits, so "ready" counts only
 * for another document than the one it was asked on: before, the old page's readiness answered the
 * step after the rest time, with the old page. A step inside the document (a place on the page) shows
 * by its address alone.
 */
export function historyStep(p: NavPage, docBefore: number, urlBefore: string, urlNow: string, moved = false): 'wait' | 'rest' | 'done' {
  if (!p.loading) return 'done';
  if (moved || (p.viewDoc ?? 0) !== docBefore) return p.phase === 3 ? 'rest' : 'wait';
  return urlNow !== urlBefore ? 'done' : 'wait';
}

/**
 * Where an open stands. `wait`: its navigation has not brought its document yet (or the tab has not
 * taken the ask). `rest`: the document is ready and the rest of the page still loads. `done`: the
 * document is there. `failed`, `nothing` (no document came of it), `replaced` (a later ask took the tab),
 * `closed` (the tab is gone: `tabOpen` false; a closed tab's page is forgotten, so without it the open
 * read `wait` and sat out its whole time limit before it said the tab was closed).
 */
export type OpenStep = 'wait' | 'rest' | 'done' | 'failed' | 'nothing' | 'replaced' | 'closed';

export function openStep(p: NavPage, ask: number, tabOpen = true): OpenStep {
  if (!tabOpen) return 'closed';
  const n = p.nav;
  if (!n || n.ask < ask) return 'wait';
  if (n.ask > ask) return 'replaced';
  switch (n.state) {
    case 'asked':
    case 'begun':
      return 'wait';
    case 'failed':
      return 'failed';
    case 'stopped':
      return 'nothing';
    case 'committed':
      // The view has gone on from our document by itself (a redirect by script): what it shows now came of ours.
      if ((p.viewDoc ?? 0) !== (n.doc ?? 0)) return p.loading && p.phase !== 3 ? 'wait' : 'done';
      if (!p.loading) return 'done';
      return p.phase === 3 ? 'rest' : 'wait';
  }
}
