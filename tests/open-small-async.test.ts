import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import type { TimelineItem } from '../shared/protocol';

/**
 * A chat under the worker's size is read off the bridge's loop and parsed in one task, as before: the open
 * of a file Windows Defender scans and the read held the loop 70 to 150 ms for 15 MB (brief J, 1 Dec).
 */

const sync = vi.hoisted(() => ({ reads: [] as string[] }));
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>();
  const readFileSync = ((file: unknown, ...rest: unknown[]) => {
    if (typeof file === 'string') sync.reads.push(path.basename(file));
    return (fs.readFileSync as (...a: unknown[]) => unknown)(file, ...rest);
  }) as typeof fs.readFileSync;
  return { ...fs, default: { ...fs, readFileSync }, readFileSync };
});

const { ASYNC_READ_FROM, SessionFiles } = await import('../server/core/session-file');

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); sync.reads.length = 0; });

function chat(rows: number, size: number) {
  const dir = mkdtempSync(path.join(tmpdir(), 'sable-small-'));
  dirs.push(dir);
  mkdirSync(path.join(dir, 'sessions'));
  const items: TimelineItem[] = Array.from({ length: rows }, (_, i) => ({ id: 'i' + i, type: 'text', ts: i, text: 'x'.repeat(Math.ceil(size / rows)), streaming: false }) as TimelineItem);
  writeFileSync(path.join(dir, 'sessions', 'a.json'), `{"gen":5,"items":[\n${items.map((i) => JSON.stringify(i)).join(',\n')}\n],"todos":[]}`);
  return { dir, items, files: new SessionFiles((id) => path.join(dir, 'sessions', id + '.json')) };
}

it('reads the base of a small chat asynchronously and gives the same rows', async () => {
  const { files, items } = chat(40, ASYNC_READ_FROM * 4);
  const read = await files.loadAsync('a');
  expect(read.unreadable).toBeFalsy();
  expect(read.items.map((i) => i.id)).toEqual(items.map((i) => i.id));
  expect(read.items[3]).toEqual(items[3]);
  expect(sync.reads).not.toContain('a.json');
});

it('a base that changes while it is read is read again in one task', async () => {
  const { files, dir } = chat(40, ASYNC_READ_FROM * 4);
  const pending = files.loadAsync('a');
  writeFileSync(path.join(dir, 'sessions', 'a.json'), `{"gen":6,"items":[\n${JSON.stringify({ id: 'only', type: 'text', ts: 1, text: 'new', streaming: false })}\n],"todos":[]}`);
  const read = await pending;
  expect(read.items.map((i) => i.id)).toEqual(['only']);
});

it('a damaged small base is unreadable, as before', async () => {
  const { files, dir } = chat(40, ASYNC_READ_FROM * 4);
  writeFileSync(path.join(dir, 'sessions', 'a.json'), '{"gen":5,"items":[' + 'x'.repeat(ASYNC_READ_FROM * 2));
  const read = await files.loadAsync('a');
  expect(read.unreadable || read.damaged).toBeTruthy();
});
