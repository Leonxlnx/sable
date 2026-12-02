import { getPage, onPages, setPage, takeAsks } from '@/features/rail/browser-store';
import { navAsked, navBegan, navCommitted, navFailed, navInPage, navStopped } from '@/features/rail/page-nav';

/**
 * A chat's Browser tab without its component: it takes the chat's asks as `BrowserTab.tsx` does and
 * lets a test play the page view's events (the same store writes, through the same transitions of
 * `page-nav.ts`). The order a test plays them in is the engine's, as measured (page-nav.ts).
 */
export function fakeView(sessionId: string) {
  /** Every address this chat's tab was told to load, in order, with the tab. */
  const told: { tab: string; url: string; ask: number }[] = [];
  const take = () => {
    for (const a of takeAsks(sessionId)) {
      told.push({ tab: a.tab, url: a.url, ask: a.seq });
      setPage(a.tab, { url: a.url, title: '', error: undefined, errorCode: undefined, loading: true, phase: 1, nav: navAsked(a.url, a.seq) });
    }
  };
  const off = onPages(take);
  take();
  const view = {
    told,
    off,
    /** `did-start-loading` */
    startLoading: (tab: string) => setPage(tab, { loading: true, phase: 1 }),
    /** `did-start-navigation`, main frame, to another document */
    start: (tab: string) => setPage(tab, { nav: navBegan(getPage(tab)) }),
    /** `did-navigate` */
    commit: (tab: string, url: string, title = '') => {
      const p = getPage(tab);
      setPage(tab, { viewDoc: (p.viewDoc ?? 0) + 1, nav: navCommitted(p, url, (p.viewDoc ?? 0) + 1), url, title, phase: 2 });
    },
    /** `dom-ready` */
    ready: (tab: string) => setPage(tab, getPage(tab).loading ? { phase: 3 } : {}),
    /** `did-stop-loading` */
    stop: (tab: string) => setPage(tab, { loading: false, nav: navStopped(getPage(tab)) }),
    /** `did-navigate-in-page`, main frame */
    inPage: (tab: string, url: string) => setPage(tab, { url, nav: navInPage(getPage(tab), url) }),
    /** `did-fail-load`, main frame, never the engine's "aborted" */
    fail: (tab: string, url: string, error = 'ERR_CONNECTION_REFUSED', errorCode = -102) => setPage(tab, { loading: false, error, errorCode, url, nav: navFailed(getPage(tab), url) }),
    /** A whole plain load of `url`: started, committed, ready, stopped. */
    load: (tab: string, url: string, title = '') => {
      view.startLoading(tab);
      view.start(tab);
      view.commit(tab, url, title);
      view.ready(tab);
      view.stop(tab);
    },
  };
  return view;
}
