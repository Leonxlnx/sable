/**
 * What the window says of a download from the Browser tab (the shell decides and saves:
 * electron/downloads.ts). Pure. A saved download is said from its start to its end whatever its size
 * and whatever chat is on screen: "Downloading <name>" with Cancel, its progress, then "Saved <name>"
 * with Show in folder. A refused one says why, in words that stay the same (a page that tries many
 * times is one toast).
 */
export interface DownloadEvent {
  kind?: string;
  name?: string;
  /** Bytes received. */
  count?: number;
  /** Bytes in all (0 when the server did not say). */
  status?: number;
  /** Why it was refused or failed. */
  error?: string;
}

export type DownloadToast = { text: string; level: 'info' | 'success' | 'error'; stay?: boolean; act?: 'cancel' | 'reveal'; quiet?: boolean };

const mb = (n: number) => (n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(1)} GB` : `${Math.max(1, Math.round(n / 1024 ** 2))} MB`);

export function downloadToast(e: DownloadEvent): DownloadToast | null {
  const name = (e.name ?? '').slice(0, 80) || 'the file';
  const total = e.status ?? 0;
  switch (e.kind) {
    case 'started':
      return { text: `Downloading ${name}`, level: 'info', stay: true, act: 'cancel' };
    case 'progress': {
      const got = e.count ?? 0;
      const part = total > 0 ? `${Math.min(99, Math.floor((got / total) * 100))}%` : mb(got);
      return { text: `Downloading ${name} · ${part}`, level: 'info', stay: true, act: 'cancel', quiet: true };
    }
    case 'done':
      return { text: `Saved ${name}`, level: 'success', act: 'reveal' };
    case 'failed':
      // A transfer that brought nothing for a minute is ended calmly: nothing went wrong on this side.
      if (e.error === 'stalled') return { text: `Stopped ${name}: nothing arrived for a minute`, level: 'info' };
      return { text: e.error === 'too-big' ? `Stopped ${name}: it is over 4 GB` : `Could not download ${name}`, level: 'error' };
    case 'refused':
      return e.error === 'agent'
        ? { text: 'Not downloaded: an agent is using this page. Click it again when it is done.', level: 'info' }
        : { text: 'A page tried to download a file by itself. Only your click downloads.', level: 'info' };
    default:
      return null;
  }
}

/** What the agent hears of a download on its page, with its next answer about that page. */
export function downloadNote(e: DownloadEvent): string | undefined {
  const name = e.name ? ` (${e.name.slice(0, 80)})` : '';
  if (e.kind === 'refused' && e.error === 'agent') return `A download started${name} while your tool worked the page: the Browser tab saves files only on the person's own click, so nothing was downloaded.`;
  if (e.kind === 'refused') return `The page tried to start a download${name} without the person's click: nothing was downloaded.`;
  if (e.kind === 'done') return `The person downloaded a file${name} to their Downloads folder.`;
  return undefined;
}
