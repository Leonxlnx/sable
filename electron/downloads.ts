import path from 'node:path';
import { freeName } from '../shared/local-files';

/**
 * Downloads from the Browser tab (wired in main.ts `will-download`). Pure: what happens to one.
 *
 * - The person's own click saves the file to their Downloads folder under its own name, with a number
 *   added when the name is taken (and while another download of the same name is still on its way).
 *   No dialog, and nothing is opened once it is saved: "Show in folder" is the person's to press.
 * - While an agent's tool works the page (`agentHands` in main.ts), nothing is saved: the agent's
 *   browser tools never download without the person's click; the agent is told.
 */
export type DownloadPlan = { save: string } | { refuse: 'agent' };

export function planDownload(o: { name: string; dir: string; agentActing: boolean; exists: (file: string) => boolean; pending: ReadonlySet<string> }): DownloadPlan {
  if (o.agentActing) return { refuse: 'agent' };
  const name = freeName(o.name, (n) => {
    const file = path.join(o.dir, n);
    return o.exists(file) || o.pending.has(file.toLowerCase());
  });
  return { save: path.join(o.dir, name) };
}

/** Progress is said for a download this big or bigger, at most every `PROGRESS_MS`. */
export const BIG_DOWNLOAD = 8 * 1024 * 1024;
export const PROGRESS_MS = 400;
