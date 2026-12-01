import { useSyncExternalStore } from 'react';
import type { PhoneFileStart } from '@shared/protocol';
import { bridge } from '@/lib/bridge';

/**
 * A shared file downloaded in a paired browser (the Files tab, `RemoteCaps.files === 'shared'`), over the
 * sealed channel only: `phone.fileStart` opens the very file the share step handed over (the bridge checks
 * it against the SHA-256 the share recorded), `phone.fileChunk` brings its bytes in order, the page checks
 * the whole against that digest and only then hands the bytes to the browser's own Save, as a page-local
 * `blob:` address that is revoked right after. No address of the computer is ever made or followed.
 */

/** Held in the page's memory until it is checked: a bigger file is downloaded on the desktop or the phone. */
export const BROWSER_MAX = 256 * 1024 * 1024;
/** How long a start or a part waits on a busy desktop (its own `retryAfterMs` each time) before it fails. */
const BUSY_BUDGET_MS = 60_000;

export type DownloadView = { state: 'running'; bytes: number; total: number } | { state: 'done' } | { state: 'failed'; error: string };

const views = new Map<string, DownloadView>();
const listeners = new Set<() => void>();
const set = (key: string, v: DownloadView | undefined) => {
  if (v) views.set(key, v);
  else views.delete(key);
  for (const l of listeners) l();
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

/** A row's download as it stands (undefined: none under way or just done). */
export const useDownload = (key: string): DownloadView | undefined => useSyncExternalStore(subscribe, () => views.get(key));

type Call = (method: string, params: unknown, timeoutMs?: number) => Promise<unknown>;
/** The phone's file methods are not desktop methods: the browser's transport carries them as the bridge's table allows. */
const call: Call = (m, p, t) => (bridge.call as unknown as Call)(m, p, t);

const nap = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A call the desktop may refuse for now (`retryAfterMs`: other transfers under way): asked again after that, within the budget. */
async function patient<T>(m: string, p: unknown): Promise<T> {
  const until = Date.now() + BUSY_BUDGET_MS;
  for (;;) {
    try {
      return (await call(m, p, 30_000)) as T;
    } catch (err) {
      const wait = (err as { retryAfterMs?: unknown })?.retryAfterMs;
      if (typeof wait !== 'number' || Date.now() + wait > until) throw err;
      await nap(Math.min(5000, Math.max(50, wait)));
    }
  }
}

function bytesOf(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const hex = (buf: ArrayBuffer) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');

/** The bytes of one shared file, checked whole against the share's digest. Exported for the tests. */
export async function fetchShared(sessionId: string, itemId: string, index: number, progress?: (bytes: number, total: number) => void): Promise<{ name: string; bytes: Uint8Array }> {
  const start = await patient<PhoneFileStart>('phone.fileStart', { sessionId, itemId, index });
  const end = () => call('phone.fileEnd', { transfer: start.transfer }).catch(() => {});
  try {
    if (!Number.isSafeInteger(start.size) || start.size < 0) throw new Error('That file could not be read.');
    if (start.size > BROWSER_MAX) throw new Error('That file is too big to download in the browser.');
    const buf = new Uint8Array(start.size);
    let offset = 0;
    progress?.(0, start.size);
    while (offset < start.size) {
      const length = Math.min(start.chunk, start.size - offset);
      const { data } = await patient<{ data: string }>('phone.fileChunk', { transfer: start.transfer, offset, length });
      const part = bytesOf(data);
      if (!part.length || offset + part.length > start.size) throw new Error('The file did not arrive whole. Try again.');
      buf.set(part, offset);
      offset += part.length;
      progress?.(offset, start.size);
    }
    const digest = hex(await crypto.subtle.digest('SHA-256', buf));
    if (digest !== start.sha256) throw new Error('The file did not arrive whole. Try again.');
    return { name: start.name, bytes: buf };
  } finally {
    void end();
  }
}

/** Downloads one shared file and hands it to the browser's Save. Errors land on the row in the bridge's words, and are answered. */
export async function downloadShared(sessionId: string, itemId: string, index: number): Promise<string | undefined> {
  const key = `${itemId}:${index}`;
  if (views.get(key)?.state === 'running') return;
  set(key, { state: 'running', bytes: 0, total: 0 });
  try {
    const { name, bytes } = await fetchShared(sessionId, itemId, index, (b, total) => set(key, { state: 'running', bytes: b, total }));
    const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/octet-stream' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.rel = 'noopener';
    a.style.display = 'none';
    document.body.append(a);
    a.click();
    a.remove();
    // Page-local, and gone once the browser has taken it.
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    set(key, { state: 'done' });
    setTimeout(() => views.get(key)?.state === 'done' && set(key, undefined), 1600);
  } catch (err) {
    const error = (err as Error)?.message || 'That file could not be downloaded.';
    set(key, { state: 'failed', error });
    return error;
  }
}
