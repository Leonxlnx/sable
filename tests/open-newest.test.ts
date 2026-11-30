import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { SessionMeta, SessionSnapshot, TimelineItem } from '../shared/protocol';
import { App } from '../server/app';
import { SessionFiles } from '../server/core/session-file';
import { resultForWindow, snapshotPage } from '../server/core/trim';
import { DemoProvider } from '../server/providers/demo';

const meta: SessionMeta = { id: 'a', title: 'Synthetic', provider: 'demo', model: 'm', status: 'idle', cwd: 'C:/w',
  titleSource: 'user', mode: 'default', createdAt: 1, updatedAt: 2, usage: { inputTokens: 0, outputTokens: 0, turns: 0 } };

function history() {
  const items: TimelineItem[] = [];
  for (let i = 0; i < 620; i++) {
    const ts = i;
    items.push({ type: 'user', ts, id: 'u' + i, text: 'Part ' + i },
      { type: 'tool', id: 's' + i, kind: 'bash', name: 'Bash', title: 'Run', status: 'done', ts, detail: {}, output: 'abc'.repeat(1400) },
      { type: 'text', id: 'c' + i, parentId: 's' + i, text: 'child', streaming: false, ts },
      { type: 'text', id: 'a' + i, text: 'Finished this part.', streaming: false, ts },
      { type: 'turn', id: 'e' + i, durationMs: 10, ts });
  }
  return items;
}
const snapshot = (items: TimelineItem[]): SessionSnapshot => ({ session: meta, items, todos: [], permissions: [], questions: [], queue: [] });

describe('the newest turns over the desktop snapshot RPC', () => {
  it('pages cut rows by encoded bytes and isolates a single enormous answer', () => {
    const rows = history();
    const answer = '界'.repeat(2 << 20);
    for (const i of [4, 9, 14]) rows[i] = { id: 'big' + i, ts: i, type: 'text', text: answer, streaming: false };
    const all = snapshot(rows);
    let at = 15, roots = rows.slice(0, at).filter(i => !i.parentId).length;
    const seen: string[] = [];
    while (at) {
      const page = resultForWindow(snapshotPage(all, { at, roots, id: rows[at].id }));
      if (page.items.some(i => i.id.startsWith('big'))) {
        expect(page.items.map(i => i.id)).toHaveLength(1);
        expect((page.items[0] as { text: string }).text === answer).toBe(true);
      }
      seen.unshift(...page.items.map(i => i.id));
      at = page.page!.before;
      roots = page.page!.rootsBefore;
    }
    expect(seen).toEqual(rows.slice(0, 15).map(i => i.id));
  });
  it('cuts each page at the density of the whole snapshot and completes it once in order', () => {
    const snap = snapshot(history()), whole = resultForWindow(snap);
    let page = resultForWindow(snapshotPage(snap, 'end'));
    expect(page.items.length).toBe(40);
    expect(page.page?.rootsBefore).toBe(2448);
    let built = page.items;
    while (page.page!.before) {
      const { before: at, rootsBefore: roots } = page.page!;
      page = resultForWindow(snapshotPage(snap, { at, roots, id: page.items[0].id }));
      built = page.items.concat(built);
    }
    expect(built).toEqual(whole.items);
    expect(snapshotPage(snapshot(snap.items.slice(-5)), 'end').page).toBeUndefined();
  });
  it.each(['running', 'awaiting', 'pending'])('includes a %s step with its turn and recovers a cursor invalidated by a rewind', status => {
    const snap = snapshot(history());
    Object.assign(snap.items[101], { status });
    const head = snapshotPage(snap, 'end');
    expect(head.items[0].id).toBe('u20');
    snap.items.splice(10, 1);
    expect(snapshotPage(snap, { at: 100, roots: 80, id: 'u20' })).toBe(snap);
  });
});

function savedChat(rows: TimelineItem[], interrupted: boolean | 'awaiting' = false) {
  const home = mkdtempSync(path.join(tmpdir(), 'sable-read-end-'));
  const dir = path.join(home, 'sessions');
  mkdirSync(dir);
  const first = snapshotPage(snapshot(rows), 'end').items[0].id;
  const file = path.join(dir, 'a.json');
  writeFileSync(file, '{"gen":42,"items":[\n' + rows.map(i => JSON.stringify(i)).join(',\n') +
    '\n],"endId":' + JSON.stringify(first) + ',"itemCount":' + rows.length + ',"rootCount":' + rows.filter(i => !i.parentId).length + ',"todos":[]}');
  const status = interrupted === 'awaiting' ? 'awaiting' : interrupted ? 'running' : 'idle';
  writeFileSync(path.join(home, 'state.json'), JSON.stringify({ sessions: [{ ...meta, cwd: home, status }] }));
  const app = new App({ home, providers: [ctx => new DemoProvider(ctx)], quiet: true });
  return { home, app };
}

describe('reading a provisional conversation', () => {
  it('records the first open of each chat for diag.opens, in codes, sizes and times only', async () => {
    const { app, home } = savedChat(history());
    try {
      expect((await app.call('session.snapshot', { sessionId: 'a', page: 'end', peek: true })).page?.kind).toBe('provisional');
      await app.call('session.snapshot', { sessionId: 'a', page: 'real' });
      await app.call('session.snapshot', { sessionId: 'a', page: 'end' });
      let read = await app.call('diag.opens', {});
      for (let i = 0; i < 100 && read.opens[0]?.readMs < 0; i++) {
        await new Promise(resolve => setTimeout(resolve, 10));
        read = await app.call('diag.opens', {});
      }
      expect(read.opens).toHaveLength(1);
      const [open] = read.opens;
      expect(open).toMatchObject({ why: 'provisional', peek: true, count: 3100, tail: -1 });
      expect(open.base).toBeGreaterThan(64 << 10);
      expect(open.firstMs).toBeGreaterThanOrEqual(0);
      expect(open.readMs).toBeGreaterThanOrEqual(open.firstMs);
      expect(read.reasons).toEqual({ provisional: 1 });
      expect(Object.keys(open).sort()).toEqual(['agoMs', 'base', 'count', 'firstMs', 'peek', 'readMs', 'tail', 'why']);
    } finally { await app.dispose(); rmSync(home, { recursive: true, force: true }); }
  });
  it('names why a first open waited for the whole read', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'sable-end-why-'));
    const file = path.join(dir, 'a.json'), files = new SessionFiles(() => file), rows = history();
    const doc = (head: string, list: TimelineItem[], foot: string) =>
      head + '"items":[\n' + list.map(i => JSON.stringify(i)).join(',\n') + '\n],' + foot + '"todos":[]}';
    try {
      expect(files.readEndWhy('a').why).toBe('nofile');
      writeFileSync(file, doc('{"gen":1,', rows.slice(0, 5), ''));
      expect(files.readEndWhy('a').why).toBe('small');
      writeFileSync(file, doc('{"gen":42,', rows, ''));
      expect(files.readEndWhy('a')).toMatchObject({ why: 'uncounted', count: -1 });
      writeFileSync(file, doc('{', rows, ''));
      expect(files.readEndWhy('a').why).toBe('nogen');
      writeFileSync(file, doc('{"gen":42,', rows, '"endId":"u612","hasOver":true,"itemCount":3100,"rootCount":2480,'));
      expect(files.readEndWhy('a').why).toBe('hasover');
      writeFileSync(file, doc('{"gen":42,', rows, '"endId":"u612","itemCount":2000,"rootCount":1600,'));
      expect(files.readEndWhy('a')).toMatchObject({ why: 'few', count: 2000 });
      writeFileSync(file, doc('{"gen":42,', rows, '"endId":"u612","itemCount":3100,"rootCount":2480,'));
      writeFileSync(path.join(dir, 'a.tail.json'), '{');
      expect(files.readEndWhy('a')).toMatchObject({ why: 'tailbad', tail: 1 });
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  it('refuses a provisional send when the authoritative base is damaged, and keeps the damaged file aside', async () => {
    const { app, home } = savedChat(history());
    const file = path.join(home, 'sessions/a.json');
    const damaged = readFileSync(file, 'utf8').replace('"id":"u0"', '"id":broken');
    writeFileSync(file, damaged);
    const open = vi.spyOn(app.provider('demo'), 'open');
    try {
      expect((await app.call('session.snapshot', { sessionId: 'a', page: 'end' })).page?.kind).toBe('provisional');
      await expect(app.call('session.send', { sessionId: 'a', text: 'Keep these words', submitId: 'retry' })).rejects.toThrow("This chat's saved history could not be read, so this was not sent.");
      expect(open).not.toHaveBeenCalled();
      expect(app.runtime('a').items.some(i => i.type === 'user')).toBe(false);
      // What the provisional view showed is gone: the chat says so once, where it starts again.
      expect(app.runtime('a').items.map(i => i.type === 'notice' ? i.text : i.type)).toEqual(["This chat's saved history could not be read."]);
    } finally {
      await app.dispose();
      const dir = path.dirname(file);
      const aside = readdirSync(dir).filter(n => n.startsWith('a.json.corrupt-'));
      expect(aside.map(n => readFileSync(path.join(dir, n), 'utf8'))).toEqual([damaged]);
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('refuses a cold queue edit of rows a damaged base held', async () => {
    const { app, home } = savedChat(history());
    const file = path.join(home, 'sessions/a.json');
    writeFileSync(file, readFileSync(file, 'utf8').replace('"id":"u0"', '"id":broken'));
    try {
      await expect(app.call('queue.reorder', { sessionId: 'a', ids: [] })).rejects.toThrow("This chat's saved history could not be read, so nothing was changed.");
      await expect(app.call('queue.reorder', { sessionId: 'a', ids: [] })).resolves.not.toThrow();
    } finally { await app.dispose(); rmSync(home, { recursive: true, force: true }); }
  });
  it('withdraws a provisional send when Stop arrives during its read', async () => {
    const { app, home } = savedChat(history());
    const load = app.store.loadSessionAsync.bind(app.store);
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    vi.spyOn(app.store, 'loadSessionAsync').mockImplementation(async id => { await gate; return load(id); });
    const open = vi.spyOn(app.provider('demo'), 'open');
    try {
      expect((await app.call('session.snapshot', { sessionId: 'a', page: 'end' })).page?.kind).toBe('provisional');
      const send = app.call('session.send', { sessionId: 'a', text: 'Withdraw this' }).catch(e => e as Error);
      const stop = app.call('session.interrupt', { sessionId: 'a' });
      release();
      await stop;
      expect(await send).toBeInstanceOf(Error);
      expect(open).not.toHaveBeenCalled();
      expect(app.runtime('a').items.some(i => i.type === 'user' && i.text === 'Withdraw this')).toBe(false);
    } finally { release(); await app.dispose(); rmSync(home, { recursive: true, force: true }); }
  });
  it('declines orphan rows beyond the bounded legacy footer', () => {
    const home = mkdtempSync(path.join(tmpdir(), 'sable-orphan-'));
    const file = path.join(home, 'a.json'), files = new SessionFiles(() => file);
    const orphans = Array.from({ length: 48 }, (_, i) => JSON.stringify({ id: 'o' + i, type: 'user', ts: i, text: 'x'.repeat(65536) }));
    try {
      writeFileSync(file, '{"gen":42,"items":[\n{"id":"real","type":"user","text":"real","ts":1}\n],"over":[\n' + orphans.join(',\n') + '\n],"todos":[]}');
      expect(files.readEnd('a')).toBeUndefined();
      expect(files.load('a').items.map(i => i.id)).toEqual(['real']);
    } finally { rmSync(home, { recursive: true, force: true }); }
  });
  it('does not hide a limit decision after an ordinary tail save', async () => {
    const home = mkdtempSync(path.join(tmpdir(), 'sable-limit-tail-'));
    const files = new SessionFiles(id => path.join(home, id + '.json'));
    const items = history();
    items.splice(500, 0, { type: 'notice', variant: 'info', id: 'limit', text: 'Account limit', ts: 100, limit: { provider: 'claude' } } as TimelineItem);
    const save = () => ({ items, todos: [], dirty: new Set<string>() });
    try {
      items[1] = { ...items[1], output: 'x'.repeat(4 << 20) } as TimelineItem;
      await files.save('a', save);
      await files.save('a', save);
      const tail = JSON.parse(readFileSync(path.join(home, 'a.tail.json'), 'utf8'));
      expect(tail.endId).toBe(snapshotPage(snapshot(items), 'end').items[0].id);
      const preview = files.readEnd('a');
      expect(!preview || preview.items.some(i => i.id === 'limit')).toBe(true);
    } finally { rmSync(home, { recursive: true, force: true }); }
  });
  it('holds the first answer for restore when a saved chat was awaiting a prompt', async () => {
    const rows = history();
    rows.pop();
    Object.assign(rows.at(-3)!, { status: 'awaiting', kind: 'question' });
    const { home, app } = savedChat(rows, 'awaiting');
    try {
      const first = await app.call('session.snapshot', { sessionId: 'a', page: 'end' });
      expect(first.page?.kind).toBe('end');
      expect(first.items.at(-1)).toMatchObject({ type: 'notice', early: 'restart' });
    } finally { await app.dispose(); rmSync(home, { recursive: true, force: true }); }
  });
  it.each([false, true])('matches the authoritative RPC tail across restore (interrupted %s)', async interrupted => {
    const rows = history();
    if (interrupted) {
      rows.pop();
      Object.assign(rows.at(-3)!, { status: 'running' });
      Object.assign(rows[606 * 5 + 1], { status: 'running' });
    }
    const { home, app } = savedChat(rows, interrupted);
    try {
      const disk = interrupted ? app.store.readSessionEnd('a') : undefined;
      const first = await app.call('session.snapshot', { sessionId: 'a', page: 'end' });
      if (interrupted) {
        expect(first.page?.kind).toBe('end');
        expect(first.items.at(-1)).toMatchObject({ type: 'notice', early: 'restart' });
        expect(disk).toBeDefined();
      }
      // Keep comparing the file projection with the real restored range, even
      // when the RPC held its first answer for the restart notice.
      const preview = resultForWindow(disk ? { ...first, ...disk } : first);
      expect(preview.page?.kind).toBe('provisional');
      const real = resultForWindow(await app.call('session.snapshot', { sessionId: 'a', page: 'real', keepFrom: preview.items[0].id }));
      if (!interrupted) {
        expect(preview.items).toEqual(real.items);
        let part = real;
        let combined = real.items;
        while (part.page?.before) {
          part = resultForWindow(await app.call('session.snapshot', { sessionId: 'a',
            page: { at: part.page.before, roots: part.page.rootsBefore, id: part.items[0].id } }));
          combined = part.items.concat(combined);
        }
        expect(combined).toEqual(resultForWindow(await app.call('session.snapshot', { sessionId: 'a' })).items);
      } else {
        expect(preview.items[0].id).toBe('u606');
        expect(real.items.map(i => i.id).slice(0, preview.items.length)).toEqual(preview.items.map(i => i.id));
        expect(real.items.filter(i => i.id !== 's619' && i.id !== 's606' && preview.items.some(p => p.id === i.id))).toEqual(preview.items.filter(i => i.id !== 's619' && i.id !== 's606'));
        expect(real.items.at(-1)).toMatchObject({ type: 'notice', early: 'restart' });
      }
    } finally { await app.dispose(); rmSync(home, { recursive: true, force: true }); }
  });
  it('shares the real read with a send from the provisional view', async () => {
    const { app, home } = savedChat(history());
    const load = app.store.loadSessionAsync.bind(app.store);
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const read = vi.spyOn(app.store, 'loadSessionAsync').mockImplementation(async id => { await gate; return load(id); });
    try {
      const preview = await app.call('session.snapshot', { sessionId: 'a', page: 'end' });
      expect(preview.page?.kind).toBe('provisional');
      const send = app.call('session.send', { sessionId: 'a', text: 'A message during restore' });
      const real = app.call('session.snapshot', { sessionId: 'a', page: 'real' });
      expect(app.runtime('a').items).toHaveLength(0);
      expect(read).toHaveBeenCalledTimes(1);
      release();
      await Promise.all([send, real]);
      const items = app.runtime('a').items;
      expect(items[0].id).toBe('u0');
      expect(items.filter(i => i.type === 'user' && i.text === 'A message during restore')).toHaveLength(1);
      expect(read).toHaveBeenCalledTimes(1);
    } finally { release(); await app.dispose(); rmSync(home, { recursive: true, force: true }); }
  });
  it('applies a matching tail prefix, suffix, overrides, todos and queue, and declines doubtful files', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'sable-end-files-'));
    const file = path.join(dir, 'a.json'), tailFile = path.join(dir, 'a.tail.json');
    const files = new SessionFiles(() => file), rows = history();
    const body = rows.map(i => JSON.stringify(i)).join(',\n');
    const document = '{"gen":42,"items":[\n' + body + '\n],"itemCount":3100,"rootCount":2480,"todos":[]}';
    try {
      writeFileSync(file, document);
      const tail = { baseGen: 42, endId: 'u612', from: rows.length - 5, items: rows.slice(-5), over: [{ ...rows.at(-10)!, text: 'updated' }],
        todos: [{ content: 'work', status: 'pending' }], queue: [{ id: 'q', createdAt: 2, text: 'Next' }] };
      writeFileSync(tailFile, JSON.stringify(tail));
      const shown = files.readEnd('a')!;
      const whole = files.load('a');
      const expected = snapshotPage(snapshot(whole.items), 'end');
      expect(shown.items).toEqual(expected.items);
      expect(shown.page.rootsBefore).toBe(expected.page?.rootsBefore);
      expect(shown.todos).toEqual(tail.todos);
      expect(shown.queue).toEqual(tail.queue);
      for (const bad of [{ ...tail, endId: undefined }, { ...tail, baseGen: 41 }, { ...tail, from: 9000 }, { ...tail, over: [{ id: 'missing', type: 'turn' }] }]) {
        writeFileSync(tailFile, JSON.stringify(bad));
        expect(files.readEnd('a')).toBeUndefined();
      }
      writeFileSync(tailFile, '{');
      expect(files.readEnd('a')).toBeUndefined();
      rmSync(tailFile);
      const overrides = rows.filter(i => i.type === 'user').slice(-20).map(i => JSON.stringify(i)).join(',\n');
      writeFileSync(file, document.replace('\n],"itemCount":', '\n],"over":[\n' + overrides + '\n],"itemCount":'));
      expect(files.readEnd('a')).toBeUndefined();
      writeFileSync(file, document.replace('"gen":42,', ''));
      expect(files.readEnd('a')).toBeUndefined();
      expect(readFileSync(file, 'utf8')).toBe(document.replace('"gen":42,', ''));
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

