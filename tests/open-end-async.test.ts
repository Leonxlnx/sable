import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { SessionMeta, SessionSnapshot, TimelineItem } from '../shared/protocol';
import { App } from '../server/app';
import { COUNT_FROM, ENDS, SessionFiles } from '../server/core/session-file';
import { resultForWindow, snapshotEnd } from '../server/core/trim';
import { DemoProvider } from '../server/providers/demo';

// A big chat's end read off the main thread (`SessionFiles.readEndAsync`): long autonomous turns whose end page
// is far beyond the synchronous reader's 2 MiB window, pictures and long output (the large-row projection), a
// chat of few rows but many bytes, a tail with an override inside the end page. What it serves must be what the
// authoritative read then gives for the same rows.

const meta: SessionMeta = { id: 'a', title: 'Synthetic', provider: 'demo', model: 'm', status: 'idle', cwd: 'C:/w',
  titleSource: 'user', mode: 'default', createdAt: 1, updatedAt: 2, usage: { inputTokens: 0, outputTokens: 0, turns: 0 } };
const b64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const image = (n: number) => 'data:image/png;base64,' + b64.repeat(Math.ceil(n / b64.length)).slice(0, n);
const output = (n: number) => ('line → ok ✓ ' + 'x'.repeat(60) + '\n').repeat(Math.ceil(n / 75)).slice(0, n);

/** `turns` turns of `steps` steps: every fourth a picture, every fourth long output, some under a sub-agent. */
function chat(turns: number, steps: number, scale = 1) {
  const items: TimelineItem[] = [];
  for (let t = 0; t < turns; t++) {
    items.push({ type: 'user', id: `u${t}`, ts: t, text: `Part ${t}` } as TimelineItem);
    const agent = `g${t}`;
    items.push({ type: 'tool', id: agent, kind: 'agent', name: 'Task', title: 'Look', status: 'done', ts: t, detail: {}, input: { prompt: 'look' }, result: { text: 'found' } } as TimelineItem);
    for (let s = 0; s < steps; s++) {
      const id = `s${t}-${s}`, parentId = s % 5 === 1 ? agent : undefined;
      const result = s % 4 === 0 ? { text: 'Read image', images: [image(60_000 * scale)] } : s % 4 === 1 ? { text: output(40_000 * scale), exitCode: 0 } : { text: output(900) };
      items.push({ type: 'tool', id, kind: s % 4 === 1 ? 'bash' : 'read', name: 'Read', title: 'Step', status: 'done', ts: t, detail: { command: 'pnpm test' },
        input: { command: 'pnpm test' }, result, endedAt: t + 1, ...(parentId && { parentId }) } as TimelineItem);
    }
    items.push({ type: 'text', id: `a${t}`, ts: t, text: `Finished part ${t}.`, streaming: false } as TimelineItem,
      { type: 'turn', id: `e${t}`, ts: t, durationMs: 10 } as TimelineItem);
  }
  return items;
}

const homes: string[] = [];
afterEach(() => { for (const h of homes.splice(0)) rmSync(h, { recursive: true, force: true }); });
function home() {
  const dir = mkdtempSync(path.join(tmpdir(), 'sable-end-async-'));
  homes.push(dir);
  mkdirSync(path.join(dir, 'sessions'));
  writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ sessions: [{ ...meta, cwd: dir }] }));
  return dir;
}
const filesOf = (dir: string) => new SessionFiles(id => path.join(dir, 'sessions', id + '.json'));
async function saved(items: TimelineItem[]) {
  const dir = home();
  await filesOf(dir).save('a', () => ({ items, todos: [], dirty: 'all' }));
  return dir;
}
const ids = (s: SessionSnapshot) => s.items.map(i => i.id);

async function compare(dir: string) {
  const app = new App({ home: dir, providers: [ctx => new DemoProvider(ctx)], quiet: true });
  try {
    const first = await app.call('session.snapshot', { sessionId: 'a', page: 'end' });
    const opened = (await app.call('diag.opens', {})).opens[0];
    const preview = resultForWindow(first);
    const real = resultForWindow(await app.call('session.snapshot', { sessionId: 'a', page: 'real', keepFrom: first.items[0]?.id }));
    const whole = resultForWindow(await app.call('session.snapshot', { sessionId: 'a' }));
    return { first, opened, preview, real, whole };
  } finally { await app.dispose(); }
}

describe('the end of a big chat read off the main thread', () => {
  it('serves long turns whose end page is far beyond the synchronous window, equal to the authoritative rows', async () => {
    const items = chat(64, 34);
    const dir = await saved(items);
    expect(filesOf(dir).readEndWhy('a').why).toBe('window');
    const { first, opened, preview, real, whole } = await compare(dir);
    expect(first.page?.kind).toBe('provisional');
    expect(opened).toMatchObject({ why: 'provisional', count: items.length });
    expect(opened.base).toBeGreaterThan(16 << 20);
    expect(real.page?.kind).toBe('end');
    expect(preview.items.length).toBeGreaterThan(250);
    expect(preview.items.filter(i => i.type === 'tool' && i.more && !i.result?.images).length).toBeGreaterThan(50);
    expect(preview.items).toEqual(real.items);
    expect(preview.page).toEqual({ ...real.page, kind: 'provisional' });
    expect(preview.items).toEqual(whole.items.slice(-preview.items.length));
    expect(ids(preview)[0]).toBe(items[snapshotEnd(items).start].id);
  });

  it('serves a chat of few rows but many bytes, which the writer now counts', async () => {
    const items = chat(14, 40, 3);
    expect(items.length).toBeLessThan(2048);
    const dir = await saved(items);
    const foot = readFileSync(path.join(dir, 'sessions', 'a.json'), 'utf8').slice(-300);
    expect(foot).toContain(`"itemCount":${items.length}`);
    expect(filesOf(dir).readEndWhy('a').why).toBe('few');
    const { first, preview, real } = await compare(dir);
    expect(first.page?.kind).toBe('provisional');
    // The real answer of a chat under the threshold is whole: the preview is its end, row for row.
    expect(real.page).toBeUndefined();
    expect(preview.items).toEqual(real.items.slice(-preview.items.length));
    expect(first.page!.before).toBe(items.length - preview.items.length);
  });

  it('applies a tail over 2 MiB and an override inside the end page', async () => {
    const items = chat(64, 34);
    const dir = await saved(items);
    const files = filesOf(dir);
    const loaded = files.load('a');
    const rows = loaded.items.slice();
    // A late change to a settled row of the end page, and a new turn with pictures after it.
    const at = rows.length - 30;
    rows[at] = { ...rows[at], title: 'Changed late' } as TimelineItem;
    rows.push({ type: 'user', id: 'late', ts: 9, text: 'One more' } as TimelineItem,
      ...[0, 1, 2, 3, 4].map(k => ({ type: 'tool', id: `pic${k}`, kind: 'read', name: 'Read', title: 'Shot', status: 'done', ts: 9, detail: {}, result: { text: 'Read image', images: [image(600_000)] } } as TimelineItem)),
      { type: 'turn', id: 'lateturn', ts: 9, durationMs: 1 } as TimelineItem);
    await files.save('a', () => ({ items: rows, todos: [], dirty: new Set([rows[at].id, 'late', 'pic0', 'pic1', 'pic2', 'pic3', 'pic4', 'lateturn']) }));
    const tail = JSON.parse(readFileSync(path.join(dir, 'sessions', 'a.tail.json'), 'utf8'));
    expect(readFileSync(path.join(dir, 'sessions', 'a.tail.json')).length).toBeGreaterThan(2 << 20);
    expect(tail.over?.map((i: TimelineItem) => i.id)).toEqual([rows[at].id]);
    const end = await filesOf(dir).readEndAsync('a');
    expect(end.why).toBe('provisional');
    expect(end.end!.items.find(i => i.id === rows[at].id)).toMatchObject({ title: 'Changed late' });
    const { first, preview, real } = await compare(dir);
    expect(first.page?.kind).toBe('provisional');
    expect(preview.items).toEqual(real.items);
    expect(ids(preview).at(-1)).toBe('lateturn');
  });

  it('refuses what it cannot prove: an uncounted base, an override before the page, a damaged row, its budget', async () => {
    const items = chat(64, 34);
    const dir = await saved(items);
    const file = path.join(dir, 'sessions', 'a.json');
    const document = readFileSync(file, 'utf8');
    const files = filesOf(dir);
    expect((await files.readEndAsync('a')).why).toBe('provisional');
    const bytes = ENDS.bytes;
    try {
      ENDS.bytes = 1 << 20;
      expect((await files.readEndAsync('a')).why).toBe('budget');
    } finally { ENDS.bytes = bytes; }
    writeFileSync(file, document.replace(/,"endId":[^}]*,"todos"/, ',"todos"'));
    expect((await files.readEndAsync('a')).why).toBe('uncounted');
    writeFileSync(file, document.replace(`"id":"s63-30"`, '"id":broken'));
    expect((await files.readEndAsync('a')).why).toBe('error');
    writeFileSync(file, document);
    const gen = /^\{"gen":(\d+)/.exec(document)![1];
    const endId = /"endId":"([^"]+)"/.exec(document.slice(-300))![1];
    writeFileSync(path.join(dir, 'sessions', 'a.tail.json'), JSON.stringify({ baseGen: Number(gen), from: items.length, endId, items: [], over: [{ ...items[5], title: 'old' }], todos: [] }));
    expect((await files.readEndAsync('a')).why).toBe('over');
    expect(readFileSync(file, 'utf8')).toBe(document);
  });

  it('names the end page in the footer from COUNT_FROM rows on, only where there is one', async () => {
    const foot = async (items: TimelineItem[]) => {
      const dir = await saved(items);
      return readFileSync(path.join(dir, 'sessions', 'a.json'), 'utf8').slice(-200);
    };
    const short = (turns: number, steps: number) => chat(turns, steps).map(i => i.type === 'tool' ? { ...i, result: { text: 'ok' } } as TimelineItem : i);
    expect(await foot(short(12, 20))).toContain('"endId":"u4"');
    expect(await foot(short(3, 100))).not.toContain('endId');
    expect(short(9, 20).length).toBeLessThanOrEqual(COUNT_FROM);
    expect(await foot(short(9, 20))).not.toContain('endId');
  });
});
