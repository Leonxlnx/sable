/**
 * What the window says of a download from the Browser tab (the shell saves it: electron/downloads.ts).
 * Pure. Progress only for a big file; "Saved <name>" with "Show in folder" once it is whole; nothing
 * for one the person cancelled. A download the agent's tool started is refused by the shell and only
 * the agent is told (`downloadNote`).
 */
export interface DownloadEvent {
  kind?: string;
  name?: string;
  /** Bytes received. */
  count?: number;
  /** Bytes in all (0 when the server did not say). */
  status?: number;
}

/** A file this big or bigger shows its progress (the shell's `BIG_DOWNLOAD`). */
export const BIG = 8 * 1024 * 1024;

export type DownloadToast = { text: string; level: 'info' | 'success' | 'error'; stay?: boolean; reveal?: boolean };

export function downloadToast(e: DownloadEvent): DownloadToast | null {
  const name = (e.name ?? '').slice(0, 80) || 'the file';
  const total = e.status ?? 0;
  switch (e.kind) {
    case 'started':
      return total >= BIG ? { text: `Downloading ${name}`, level: 'info', stay: true } : null;
    case 'progress': {
      if (total < BIG) return null;
      const pct = Math.min(99, Math.floor(((e.count ?? 0) / total) * 100));
      return { text: `Downloading ${name} · ${pct}%`, level: 'info', stay: true };
    }
    case 'done':
      return { text: `Saved ${name}`, level: 'success', reveal: true };
    case 'failed':
      return { text: `Could not download ${name}`, level: 'error' };
    default:
      return null;
  }
}

/** What the agent hears of a download on its page, with its next answer about that page. */
export function downloadNote(e: DownloadEvent): string | undefined {
  const name = e.name ? ` (${e.name.slice(0, 80)})` : '';
  if (e.kind === 'refused') return `A download started${name} while your tool worked the page: the Browser tab saves files only on the person's own click, so nothing was downloaded.`;
  if (e.kind === 'done') return `The person downloaded a file${name} to their Downloads folder.`;
  return undefined;
}
