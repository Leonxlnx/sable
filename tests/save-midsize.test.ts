/**
 * A mid-size chat (a few megabytes, far under the sizes read light) does not write its whole base on
 * every save of a turn. A long turn (the Demo's `marathon`: hundreds of steps, a save about every second
 * and a half) used to rewrite the 3 MB base each time; the tail carries the turn now, within the existing
 * bounds (`SMALL_BASE`, `TAIL_MAX`), and the chat reads back the same.
 */
import { closeSync, mkdirSync, mkdtempSync, openSync, readSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { TimelineItem } from '../shared/protocol';
import { END_TAIL_MAX, SMALL_BASE, tailFoldAt } from '../server/core/session-file';
import { Store } from '../server/core/store';

const dirs: string[] = [];
const stores: Store[] = [];
afterEach(async () => {
  for (const s of stores.splice(0)) await s.seal().catch(() => {});
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true, maxRetries: 3 });
});

const said = 'A line of what was said in this part of the conversation. '.repeat(40);
function chat(turns: number): TimelineItem[] {
  const rows: TimelineItem[] = [];
  let s = 0;
  for (let t = 0; t < turns; t++) {
    rows.push({ type: 'user', id: 'u' + t, ts: t, text: 'Do part ' + t, state: 'sent' } as TimelineItem);
    for (let k = 0; k < 4; k++) rows.push({ type: 'tool', id: 's' + s++, ts: t, kind: 'bash', name: 'Bash', title: 'Run', status: 'done', detail: { command: 'pnpm test' }, result: { text: said, exitCode: 0 } } as TimelineItem);
    rows.push({ type: 'text', id: 'a' + t, ts: t, text: 'Done ' + t, streaming: false } as TimelineItem);
    rows.push({ type: 'turn', id: 't' + t, ts: t, durationMs: 1 } as TimelineItem);
  }
  return rows;
}

/** The base's generation, from its first bytes: a new one is a whole base written. */
function gen(file: string): string {
  const fd = openSync(file, 'r');
  try {
    const b = Buffer.alloc(64);
    const n = readSync(fd, b, 0, 64, 0);
    return /"gen":(\d+)/.exec(b.subarray(0, n).toString())?.[1] ?? '?';
  } finally {
    closeSync(fd);
  }
}

describe('a mid-size chat in a long turn', () => {
  it('writes the tail, not the whole base, on the saves of a 300-step turn', async () => {
    const home = mkdtempSync(path.join(tmpdir(), 'sable-midsize-'));
    dirs.push(home);
    mkdirSync(path.join(home, 'sessions'));
    writeFileSync(path.join(home, 'state.json'), JSON.stringify({ sessions: [], projects: [], accounts: [] }));
    const live = chat(330);
    const byId = new Map<string, TimelineItem>();
    const store = new Store(home, (_s, id) => byId.get(id));
    stores.push(store);
    const save = async (dirty: Set<string> | 'all') => {
      byId.clear();
      for (const row of live) byId.set(row.id, row);
      store.saveSession('c', () => ({ items: live, todos: [], queue: [], dirty }));
      await store.persistInput('c');
    };
    const base = path.join(home, 'sessions', 'c.json');
    await save('all');
    const size = statSync(base).size;
    // A few megabytes: a mid-size chat, under the sizes the base is ever read light, and under the old
    // 4 MiB below which every save wrote the whole base.
    expect(size).toBeGreaterThan(Math.max(SMALL_BASE, 2.5 * 1024 * 1024));
    expect(size).toBeLessThan(4 * 1024 * 1024);

    // One long turn: the message, then a step at a time (each a save), the answer, the turn's end.
    const gens = new Set([gen(base)]);
    const t0 = performance.now();
    let wrote = 0;
    live.push({ type: 'user', id: 'um', ts: 9e6, text: 'The marathon', state: 'sent' } as TimelineItem);
    await save(new Set(['um']));
    for (let i = 0; i < 300; i++) {
      const id = 'm' + i;
      live.push({ type: 'tool', id, ts: 9e6 + i, kind: 'read', name: 'Read', title: 'Read a file', status: 'running', detail: { path: `src/f${i}.ts` } } as TimelineItem);
      await save(new Set([id]));
      live[live.length - 1] = { ...live[live.length - 1], status: 'done', result: { text: 'x'.repeat(600) } } as TimelineItem;
      await save(new Set([id]));
      const g = gen(base);
      if (!gens.has(g)) {
        gens.add(g);
        wrote++;
      }
    }
    live.push({ type: 'text', id: 'am', ts: 9e6 + 400, text: 'Done.', streaming: false } as TimelineItem, { type: 'turn', id: 'tm', ts: 9e6 + 401, durationMs: 1 } as TimelineItem);
    await save(new Set(['am', 'tm']));
    const ms = performance.now() - t0;
    if (process.env.SABLE_MEASURE) writeFileSync(process.env.SABLE_MEASURE, `base ${(size / 1048576).toFixed(2)} MB: ${wrote} whole-base writes in 600 saves of the turn, ${(ms / 1000).toFixed(1)} s
`, { flag: 'a' });
    // Before: every save of the turn wrote the whole base (600 writes of 3 MB). Now the tail carries the turn.
    expect(wrote).toBeLessThanOrEqual(2);

    // And the chat reads back as it stands.
    const fresh = new Store(home);
    stores.push(fresh);
    const read = fresh.loadSession('c');
    expect(read.unreadable).toBeFalsy();
    expect(read.items).toEqual(live);
  }, 120_000);

  it('keeps the tail of a mid-size chat within what the quick open at its end reads', async () => {
    expect(tailFoldAt(3 * 1024 * 1024)).toBeLessThanOrEqual(END_TAIL_MAX);
    expect(tailFoldAt(1.5 * 1024 * 1024)).toBe(1.5 * 1024 * 1024);
    const home = mkdtempSync(path.join(tmpdir(), 'sable-midsize-'));
    dirs.push(home);
    mkdirSync(path.join(home, 'sessions'));
    writeFileSync(path.join(home, 'state.json'), JSON.stringify({ sessions: [], projects: [], accounts: [] }));
    const live = chat(330);
    const byId = new Map<string, TimelineItem>();
    const store = new Store(home, (_s, id) => byId.get(id));
    stores.push(store);
    const save = async (dirty: Set<string> | 'all') => {
      byId.clear();
      for (const row of live) byId.set(row.id, row);
      store.saveSession('c', () => ({ items: live, todos: [], queue: [], dirty }));
      await store.persistInput('c');
    };
    await save('all');
    const tail = path.join(home, 'sessions', 'c.tail.json');
    // A turn that adds more than the quick open's limit: 300 steps of 10 kB.
    let biggest = 0;
    for (let i = 0; i < 300; i++) {
      live.push({ type: 'tool', id: 'b' + i, ts: 9e6 + i, kind: 'bash', name: 'Bash', title: 'Run', status: 'done', detail: { command: 'pnpm test' }, result: { text: 'y'.repeat(10_000) } } as TimelineItem);
      if (i % 4 === 3) live.push({ type: 'turn', id: 'bt' + i, ts: 9e6 + i, durationMs: 1 } as TimelineItem);
      await save(new Set(['b' + i, 'bt' + i]));
      try {
        biggest = Math.max(biggest, statSync(tail).size);
      } catch {
        /* folded into the base */
      }
    }
    expect(biggest).toBeGreaterThan(0);
    expect(biggest).toBeLessThanOrEqual(END_TAIL_MAX + 64 * 1024);
  }, 120_000);
});
