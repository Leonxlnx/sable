import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { TimelineItem } from '../shared/protocol';
import { ShareIndex, sharesOf } from '../src/features/rail/shared-files';

// Brief M: the Files tab in a paired browser, the window's half: which rows it lists and how a download
// is checked before the browser gets it.

const calls = vi.hoisted(() => ({ handler: (_m: string, _p: unknown): Promise<unknown> => Promise.reject(new Error('unset')), log: [] as string[] }));
vi.mock('@/lib/bridge', () => ({ bridge: { call: (m: string, p: unknown) => { calls.log.push(m); return calls.handler(m, p); } } }));

const share = (id: string, status: string, names: string[], ts = 1): TimelineItem =>
  ({ id, ts, type: 'tool', name: 'SendUserFile', kind: 'share', title: 'Shared', status, detail: { files: names.map((n) => ({ path: 'D:/w/' + n, name: n, size: 3 })) } }) as unknown as TimelineItem;

describe('the shared files a chat lists', () => {
  it('only finished shares, by name, newest first; a step that is no share lists nothing', () => {
    expect(sharesOf(share('a', 'pending', ['x.txt']))).toEqual([]);
    expect(sharesOf(share('a', 'error', ['x.txt']))).toEqual([]);
    expect(sharesOf({ id: 'b', ts: 1, type: 'tool', kind: 'exec', status: 'done', detail: { files: [{ path: 'p', name: 'n' }] } } as unknown as TimelineItem)).toEqual([]);
    const rows = sharesOf(share('a', 'done', ['x.txt', 'y.png']));
    expect(rows.map((r) => [r.key, r.name, r.index])).toEqual([['a:0', 'x.txt', 0], ['a:1', 'y.png', 1]]);
    expect(JSON.stringify(rows)).not.toContain('D:/w');
  });

  it('follows the chat write by write and keeps its list while no share changed', () => {
    const items: Record<string, TimelineItem> = { a: share('a', 'done', ['old.txt'], 1), t: { id: 't', ts: 2, type: 'text', text: 'hi' } as TimelineItem };
    const idx = new ShareIndex();
    const first = idx.read({ items, rev: 1 });
    expect(first.map((r) => r.name)).toEqual(['old.txt']);
    // A streamed word: one item read, the same list.
    items.t = { ...items.t, text: 'hi there' } as TimelineItem;
    expect(idx.read({ items, rev: 2, changed: { since: 1, ids: ['t'] } })).toBe(first);
    // A share that finishes: listed first.
    items.b = share('b', 'pending', ['new.csv'], 5);
    expect(idx.read({ items, rev: 3, changed: { since: 2, ids: ['b'] } })).toBe(first);
    items.b = share('b', 'done', ['new.csv'], 5);
    expect(idx.read({ items, rev: 4, changed: { since: 3, ids: ['b'] } }).map((r) => r.name)).toEqual(['new.csv', 'old.txt']);
    // A new timeline (unknown changes): read again whole.
    delete items.a;
    expect(idx.read({ items, rev: 9 }).map((r) => r.name)).toEqual(['new.csv']);
  });
});

describe('a download in the browser', () => {
  const body = Buffer.from('the shared bytes, three parts long');
  const digest = createHash('sha256').update(body).digest('hex');
  const serve = (bytes: Buffer, sha = digest, size = bytes.length) => {
    calls.log.length = 0;
    calls.handler = async (m, p) => {
      const q = p as { offset: number; length: number };
      if (m === 'phone.fileStart') return { transfer: 't1', name: 'notes.txt', size, sha256: sha, chunk: 12 };
      if (m === 'phone.fileChunk') return { data: bytes.subarray(q.offset, q.offset + q.length).toString('base64') };
      if (m === 'phone.fileEnd') return { ok: true };
      throw new Error('not this one');
    };
  };

  it('brings every part over the bridge, checks the whole against the share\'s digest, and ends the transfer', async () => {
    const { fetchShared } = await import('../src/features/rail/shared-download');
    serve(body);
    const seen: number[] = [];
    const got = await fetchShared('s', 'i', 0, (b) => seen.push(b));
    expect(Buffer.from(got.bytes).equals(body)).toBe(true);
    expect(got.name).toBe('notes.txt');
    expect(seen.at(-1)).toBe(body.length);
    expect(calls.log).toEqual(['phone.fileStart', 'phone.fileChunk', 'phone.fileChunk', 'phone.fileChunk', 'phone.fileEnd']);
  });

  it('bytes that do not match the digest are never handed on', async () => {
    const { fetchShared } = await import('../src/features/rail/shared-download');
    const other = Buffer.from(body);
    other[3] ^= 1;
    serve(other);
    await expect(fetchShared('s', 'i', 0)).rejects.toThrow('The file did not arrive whole. Try again.');
    expect(calls.log.at(-1)).toBe('phone.fileEnd');
  });

  it('a file too big for the page is refused before any part is asked', async () => {
    const { fetchShared, BROWSER_MAX } = await import('../src/features/rail/shared-download');
    serve(body, digest, BROWSER_MAX + 1);
    await expect(fetchShared('s', 'i', 0)).rejects.toThrow('That file is too big to download in the browser.');
    expect(calls.log).toEqual(['phone.fileStart', 'phone.fileEnd']);
  });

  it('a busy desktop is asked again after the time it names', async () => {
    const { fetchShared } = await import('../src/features/rail/shared-download');
    serve(body);
    const real = calls.handler;
    let refused = 0;
    calls.handler = (m, p) => (m === 'phone.fileStart' && refused++ === 0 ? Promise.reject(Object.assign(new Error('Another download is starting.'), { retryAfterMs: 60 })) : real(m, p));
    const got = await fetchShared('s', 'i', 0);
    expect(Buffer.from(got.bytes).equals(body)).toBe(true);
    expect(refused).toBe(2);
  });
});
