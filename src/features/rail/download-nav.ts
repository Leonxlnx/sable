/**
 * What a tab does when the shell says a download began or was refused on its page (pure).
 *
 * Only a download that is the tab's own pending navigation changes the tab: the address the tab
 * was last asked for (the person's or an agent's) turned out to be a file, so no document came of
 * it. Then a tab that shows nothing goes, and a tab that shows a page names that page again.
 * Any other download (a link clicked in a page that has long loaded, a page that downloads from its
 * own address) leaves the tab as it is: it used to close a loaded page with no way back.
 */
export interface DownloadNavEvent {
  kind?: string;
  /** Where the download ended up, and the address its request began at (before any redirect). */
  url?: string;
  from?: string;
}

export interface DownloadNavView {
  /** The address the tab was asked for and has not committed yet. */
  pending?: string;
  /** What the page's view shows now ('' or about:blank: nothing). */
  shown: string;
  canGoBack: boolean;
  /** The address the tab's bar names. */
  named: string;
}

const same = (a: string | undefined, b: string | undefined) => {
  if (!a || !b) return false;
  try {
    return new URL(a).href === new URL(b).href;
  } catch {
    return a === b;
  }
};

export function downloadNav(e: DownloadNavEvent, v: DownloadNavView): 'close' | 'restore' | null {
  if (e.kind !== 'started' && e.kind !== 'refused') return null;
  if (!same(v.pending, e.from ?? e.url)) return null;
  const blank = !v.shown || v.shown === 'about:blank';
  if (blank) return v.canGoBack ? null : 'close';
  return v.named !== v.shown ? 'restore' : null;
}
