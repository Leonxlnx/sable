import { useStore } from '@/state/store';
import { downloadToast, type DownloadEvent } from './download-words';

/**
 * The toasts of the Browser tab's downloads, for every chat (a download goes on when its chat leaves
 * the screen, and a page held behind the window belongs to no visible tab). One toast per download,
 * changed in place by its key: "Downloading" with Cancel, its progress (not read out per tick), then
 * "Saved" with Show in folder, an error, or nothing when cancelled. A progress toast the person
 * dismissed is not brought back before the download ends.
 */
export interface DownloadApi {
  cancelDownload?(token: string): void;
  revealDownload?(token: string): void;
}

type Store = Pick<ReturnType<typeof useStore.getState>, 'toast' | 'dismissToast' | 'toasts'>;

export function downloadToasts(api: DownloadApi, store: () => Store = () => useStore.getState()) {
  /** Downloads whose toast was shown, and those whose progress toast is gone before their end (dismissed). */
  const shown = new Set<string>();
  const dropped = new Set<string>();
  return (e: DownloadEvent & { text?: string }) => {
    const said = downloadToast(e);
    const token = e.text;
    if (!token) {
      if (said) store().toast(said.text, said.level);
      return;
    }
    const key = `download:${token}`;
    const s = store();
    const here = s.toasts.find((t) => t.key === key);
    const ending = e.kind === 'done' || e.kind === 'failed' || e.kind === 'cancelled';
    if (!ending) {
      if (shown.has(key) && !here) dropped.add(key);
      if (dropped.has(key)) return;
    } else {
      shown.delete(key);
      dropped.delete(key);
    }
    if (!said) {
      if (here) s.dismissToast(here.id);
      return;
    }
    if (!ending) shown.add(key);
    const action =
      said.act === 'cancel' && api.cancelDownload
        ? { label: 'Cancel', run: () => api.cancelDownload!(token) }
        : said.act === 'reveal' && api.revealDownload
          ? { label: 'Show in folder', run: () => api.revealDownload!(token) }
          : undefined;
    s.toast(said.text, said.level, { key, stay: said.stay, quiet: said.quiet, action });
  };
}

let watching = false;

/** Listens once for the shell's download events (a no-op outside the desktop app). */
export function watchDownloads() {
  if (watching || typeof window === 'undefined') return;
  const browser = (window as { sableDesktop?: { browser?: DownloadApi & { onEvent?(cb: (e: DownloadEvent & { type: string; text?: string }) => void): () => void } } }).sableDesktop?.browser;
  if (!browser?.onEvent) return;
  watching = true;
  const show = downloadToasts(browser);
  browser.onEvent((e) => {
    if (e.type === 'download') show(e);
  });
}
