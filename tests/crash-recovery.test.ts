import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import type { NoticeItem, SessionMeta, TextItem, TimelineItem } from '../shared/protocol';
import { App } from '../server/app';
import { READ, SessionFiles, SMALL_BASE, type SessionSave } from '../server/core/session-file';
import { chatRecord, StateBackups } from '../server/core/state-recovery';
import { Store } from '../server/core/store';
import { DemoProvider } from '../server/providers/demo';

/**
 * A power cut while Sable saves (30 Nov): the file system kept each file's new size, not its data. state.json
 * came back as 31,075 bytes of zeros, three chat tails and one chat base as zeros of their full size (an agent
 * transcript as its text with zeros at its end). These fixtures reproduce that shape on files of their own.
 */

const dirs: string[] = [];
const folder = () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'sable-crash-'));
  dirs.push(dir);
  return dir;
};
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

const zeros = (file: string) => writeFileSync(file, Buffer.alloc(statSync(file).size));
const aside = (dir: string, name: string) => readdirSync(dir).filter(n => n.startsWith(name + '.corrupt-'));

function meta(id: string, extra: Partial<SessionMeta> = {}): SessionMeta {
  return { id, title: 'Chat ' + id, provider: 'demo', model: 'm', status: 'idle', cwd: 'C:/work/' + id, titleSource: 'auto',
    mode: 'default', createdAt: 1, updatedAt: 2, usage: { inputTokens: 0, outputTokens: 0, turns: 0 }, ...extra };
}
const text = (id: string, t = id): TextItem => ({ id, type: 'text', ts: 1, text: t, streaming: false }) as TextItem;
const turn = (id: string) => ({ id, type: 'turn', ts: 1, durationMs: 1 }) as TimelineItem;

/** A profile as a person has it: a project with its name, a labelled account, chats with names they gave. */
async function profile(dir: string) {
  const store = new Store(dir);
  store.state.projects = [{ path: 'C:/work/a', name: 'Garden planner', lastOpened: 1 }];
  store.state.accounts = [{ id: 'extra', provider: 'claude', label: 'Work', createdAt: 1 }];
  store.state.sessions = [meta('a', { title: 'Named by hand', titleSource: 'user', providerSessionId: 'conv-a', accountId: 'extra', pinned: true }), meta('b')];
  store.saveState();
  await store.flush();
  return store;
}

describe('a damaged state.json', () => {
  it('comes back from the copy kept before the last write, brought up to date by registry.json', async () => {
    const dir = folder();
    const store = await profile(dir);
    await new Promise(resolve => setTimeout(resolve, 20));
    store.state.accounts[0].label = 'Home';
    store.saveState();
    await store.flush();
    const file = path.join(dir, 'state.json'), bak = path.join(dir, 'backup', 'state.json.bak');
    expect(JSON.parse(readFileSync(bak, 'utf8')).accounts[0].label).toBe('Work');
    // Sable stopped here (no quit of its own: the power went).
    // The copy carries the time its version was written; the registry sidecar is newer, and its label wins.
    expect(statSync(bak).mtimeMs).toBeLessThan(JSON.parse(readFileSync(path.join(dir, 'backup', 'registry.json'), 'utf8')).savedAt);
    zeros(file);
    const size = statSync(file).size;
    const again = new Store(dir);
    expect(again.registryUnavailable).toBe(false);
    expect(again.state.accounts.map(a => a.label)).toEqual(['Home']);
    expect(again.state.projects.map(p => p.name)).toEqual(['Garden planner']);
    expect(again.state.sessions.map(s => [s.id, s.title, s.providerSessionId, s.accountId])).toEqual([['a', 'Named by hand', 'conv-a', 'extra'], ['b', 'Chat b', undefined, undefined]]);
    expect(again.takeRecoveryNotice()).toMatchObject({ level: 'info', text: expect.stringMatching(/^Restored your chats and settings from the copy of \d/) });
    expect(again.takeRecoveryNotice()).toBeUndefined();
    // The damaged file is kept beside it, byte for byte; the registry is written again at once.
    const kept = aside(dir, 'state.json');
    expect(kept).toHaveLength(1);
    expect(readFileSync(path.join(dir, kept[0]))).toEqual(Buffer.alloc(size));
    await again.flush();
    expect(JSON.parse(readFileSync(file, 'utf8')).accounts[0].label).toBe('Home');
    await again.seal();
    // Still there after later starts and saves.
    const third = new Store(dir);
    third.saveState();
    await third.seal();
    expect(aside(dir, 'state.json')).toEqual(kept);
    expect(third.takeRecoveryNotice()).toBeUndefined();
  });

  it('adds the chats made since the copy from their own files', async () => {
    const dir = folder();
    const store = await profile(dir);
    store.saveState();
    await store.flush();
    // A chat made after the last copy: only its own file and registry.json know it.
    store.state.sessions.push(meta('c', { title: 'Made after the copy', titleSource: 'user', providerSessionId: 'conv-c' }));
    store.saveSession('c', () => ({ items: [text('hello')], todos: [], dirty: 'all' }));
    await store.flush();
    await store.seal();
    rmSync(path.join(dir, 'backup', 'registry.json'));
    zeros(path.join(dir, 'state.json'));
    const again = new Store(dir);
    expect(again.state.sessions.map(s => s.id).sort()).toEqual(['a', 'b', 'c']);
    expect(again.state.sessions.find(s => s.id === 'c')).toMatchObject({ title: 'Made after the copy', titleSource: 'user', providerSessionId: 'conv-c', provider: 'demo', status: 'idle' });
    await again.seal();
  });

  it('with nothing kept, rebuilds the chat list from the chat files alone and keeps the settings at their defaults', async () => {
    const dir = folder();
    const store = await profile(dir);
    store.saveSession('a', () => ({ items: [text('one'), turn('t')], todos: [], dirty: 'all' }));
    store.saveSession('b', () => ({ items: [text('two')], todos: [], dirty: 'all' }));
    store.state.settings.chatTitles = false;
    store.saveState();
    await store.flush();
    await store.seal();
    rmSync(path.join(dir, 'backup'), { recursive: true });
    zeros(path.join(dir, 'state.json'));
    const again = new Store(dir);
    expect(again.registryUnavailable).toBe(false);
    const a = again.state.sessions.find(s => s.id === 'a')!;
    expect(a).toMatchObject({ title: 'Named by hand', titleSource: 'user', provider: 'demo', providerSessionId: 'conv-a', accountId: 'extra', cwd: 'C:/work/a', pinned: true, status: 'idle' });
    expect(again.state.sessions.map(s => s.id).sort()).toEqual(['a', 'b']);
    expect(again.state.settings.onboarded).toBe(true);
    expect(again.state.settings.chatTitles).not.toBe(false);
    expect(again.takeRecoveryNotice()).toEqual({ level: 'error', text: 'Sable rebuilt your chat list from the chat files: names you gave may be missing.' });
    expect(again.loadSession('a').items.map(i => i.id)).toEqual(['one', 't']);
    await again.seal();
  });

  it('takes registry.json when the copies are gone too: project names and account labels survive', async () => {
    const dir = folder();
    const store = await profile(dir);
    await store.seal();
    for (const name of readdirSync(path.join(dir, 'backup'))) if (name.startsWith('state.json.')) unlinkSync(path.join(dir, 'backup', name));
    zeros(path.join(dir, 'state.json'));
    const again = new Store(dir);
    expect(again.state.projects.map(p => p.name)).toEqual(['Garden planner']);
    expect(again.state.accounts.map(a => [a.id, a.label])).toEqual([['extra', 'Work']]);
    expect(again.state.sessions.map(s => s.title)).toEqual(['Named by hand', 'Chat b']);
    await again.seal();
  });

  it('uses a temporary file an interrupted write left, when no copy parses', async () => {
    const dir = folder();
    const file = path.join(dir, 'state.json');
    const whole = JSON.stringify({ projects: [], sessions: [meta('t', { title: 'From the temp' })], accounts: [] });
    writeFileSync(file, whole.slice(0, whole.length / 2)); // cut
    mkdirSync(path.join(dir, 'backup'));
    writeFileSync(path.join(dir, 'backup', 'state.json.bak'), Buffer.alloc(200)); // a copy that is no better
    writeFileSync(file + '.4242.0a1b2c3d.tmp', whole);
    const store = new Store(dir);
    expect(store.state.sessions.map(s => s.title)).toEqual(['From the temp']);
    expect(store.takeRecoveryNotice()?.text).toMatch(/^Restored your chats and settings from the copy of /);
    expect(readFileSync(path.join(dir, aside(dir, 'state.json')[0]), 'utf8')).toBe(whole.slice(0, whole.length / 2));
    await store.seal();
  });

  it('a zero-ended state.json (text, then zeros) is damaged too', async () => {
    const dir = folder();
    const file = path.join(dir, 'state.json');
    writeFileSync(file, Buffer.concat([Buffer.from('{"projects":[],"sessions":[],"accounts":[]}'), Buffer.alloc(4096)]));
    const store = new Store(dir);
    expect(store.registryUnavailable).toBe(false);
    expect(aside(dir, 'state.json')).toHaveLength(1);
    await store.seal();
  });

  it('a missing state.json with nothing kept is a new profile, said to nobody', async () => {
    const dir = folder();
    const store = new Store(dir);
    expect(store.state.sessions).toEqual([]);
    expect(store.takeRecoveryNotice()).toBeUndefined();
    await store.seal();
    expect(aside(dir, 'state.json')).toEqual([]);
  });

  it('only a version that parsed becomes a copy, and a damaged registry is never one', async () => {
    const dir = folder();
    const file = path.join(dir, 'state.json');
    writeFileSync(file, Buffer.alloc(31075));
    const store = new Store(dir);
    for (let i = 0; i < 3; i++) {
      store.state.projects = [{ path: 'C:/p', name: 'Save ' + i, lastOpened: i }];
      store.saveState();
      await store.flush();
    }
    expect(JSON.parse(readFileSync(path.join(dir, 'backup', 'state.json.bak'), 'utf8')).projects[0].name).toBe('Save 1');
    await store.seal();
    const copies = new StateBackups(path.join(dir, 'backup', 'state.json')).candidates().filter(existsSync);
    expect(copies.length).toBeGreaterThan(1);
    for (const copy of copies) expect(() => JSON.parse(readFileSync(copy, 'utf8'))).not.toThrow();
  });

  it('writes registry.json only when what it holds changed, not for a chat\'s time alone', async () => {
    const dir = folder();
    const store = await profile(dir);
    const registry = path.join(dir, 'backup', 'registry.json');
    const first = readFileSync(registry, 'utf8');
    store.state.sessions[0].updatedAt = 99;
    store.saveState();
    await store.flush();
    expect(readFileSync(registry, 'utf8')).toBe(first);
    store.state.sessions[0].title = 'Renamed';
    store.saveState();
    await store.flush();
    expect(JSON.parse(readFileSync(registry, 'utf8')).sessions[0].title).toBe('Renamed');
    await store.seal();
  });
});

describe('the copies of state.json', () => {
  it('keep one generation an hour and one a day for a week, bounded', async () => {
    const dir = folder();
    const file = path.join(dir, 'state.json');
    const backups = new StateBackups(file);
    // state.json is only ever replaced by a rename (a copy may be a link to the version it held).
    const replace = (text: string) => { writeFileSync(file + '.next', text); renameSync(file + '.next', file); };
    const start = new Date(2026, 10, 1, 0, 30).getTime();
    let version = 0, last = start;
    for (let at = start; at < start + 12 * 86_400_000; at += 3 * 3_600_000) {
      const previous = JSON.stringify({ version: version++ });
      replace(previous);
      await backups.keep(previous, last = at);
    }
    const names = readdirSync(dir).filter(n => n !== 'state.json').sort();
    const days = names.filter(n => n.includes('.day-'));
    expect(names.filter(n => !n.includes('.day-'))).toEqual(['state.json.bak', 'state.json.bak1', 'state.json.bak2', 'state.json.bak3']);
    expect(days.length).toBeLessThanOrEqual(8);
    expect(days.length).toBeGreaterThanOrEqual(7);
    const read = (n: string) => JSON.parse(readFileSync(path.join(dir, n), 'utf8')).version;
    expect(read('state.json.bak')).toBe(version - 1);
    expect([read('state.json.bak1'), read('state.json.bak2'), read('state.json.bak3')]).toEqual([version - 1, version - 2, version - 3]);
    // Within the hour, no new generation: only the copy of the last version moves on.
    for (const [i, minutes] of [10, 20].entries()) {
      const previous = JSON.stringify({ version: 1000 + i });
      replace(previous);
      await backups.keep(previous, last + minutes * 60_000);
    }
    expect(read('state.json.bak')).toBe(1001);
    expect([read('state.json.bak1'), read('state.json.bak2'), read('state.json.bak3')]).toEqual([version - 1, version - 2, version - 3]);
  });
});

describe('damaged chat files', () => {
  const setup = () => {
    const dir = folder();
    const pathOf = (id: string) => path.join(dir, `${id}.json`);
    return { dir, pathOf, tail: (id: string) => path.join(dir, `${id}.tail.json`) };
  };
  const save = (items: TimelineItem[], dirty: SessionSave['dirty']) => () => ({ items, todos: [], queue: [], dirty });
  /** A base big enough for the base and tail rule, and a tail beside it. */
  async function withTail(pathOf: (id: string) => string) {
    const files = new SessionFiles(pathOf);
    const items: TimelineItem[] = [text('big', 'x'.repeat(SMALL_BASE + 1024)), text('a'), turn('t0')];
    await files.save('s', save(items, 'all'));
    items.push(text('late'));
    await files.save('s', save(items, new Set(['late'])));
    return items;
  }

  it('a tail of zeros is set aside and the chat loads from its base', async () => {
    const { dir, pathOf, tail } = setup();
    const items = await withTail(pathOf);
    expect(existsSync(tail('s'))).toBe(true);
    const size = statSync(tail('s')).size;
    for (const load of [(f: SessionFiles) => f.load('s'), (f: SessionFiles) => f.loadAsync('s')]) {
      writeFileSync(tail('s'), Buffer.alloc(size));
      const got = await load(new SessionFiles(pathOf));
      expect(got.damaged).toBe('tail');
      expect(got.unreadable).toBeUndefined();
      expect(got.items.map(i => i.id)).toEqual(items.slice(0, 3).map(i => i.id));
      expect(existsSync(tail('s'))).toBe(false);
    }
    const kept = aside(dir, 's.tail.json');
    expect(kept).toHaveLength(2);
    for (const name of kept) expect(readFileSync(path.join(dir, name))).toEqual(Buffer.alloc(size));
    // The next save goes on from the base; the damaged tail stays where it was put.
    const files = new SessionFiles(pathOf);
    const loaded = files.load('s');
    loaded.items.push(text('after'));
    await files.save('s', save(loaded.items, new Set(['after'])));
    expect(new SessionFiles(pathOf).load('s').items.map(i => i.id)).toEqual(['big', 'a', 't0', 'after']);
    expect(aside(dir, 's.tail.json')).toEqual(kept);
  });

  it('a tail that ends in zeros (text, then zeros) is damaged as well', async () => {
    const { pathOf, tail } = setup();
    await withTail(pathOf);
    writeFileSync(tail('s'), Buffer.concat([readFileSync(tail('s')).subarray(0, 40), Buffer.alloc(2000)]));
    expect((await new SessionFiles(pathOf).loadAsync('s')).damaged).toBe('tail');
  });

  it('a base of zeros is set aside with its tail, and the chat starts over empty', async () => {
    const { dir, pathOf, tail } = setup();
    await withTail(pathOf);
    const tailBytes = readFileSync(tail('s'));
    zeros(pathOf('s'));
    const got = await new SessionFiles(pathOf).loadAsync('s');
    expect(got).toEqual({ items: [], todos: [], damaged: 'base' });
    expect(aside(dir, 's.json')).toHaveLength(1);
    expect(existsSync(tail('s'))).toBe(false);
    const orphan = readdirSync(dir).filter(n => n.startsWith('s.tail.json.orphan-'));
    expect(orphan.map(n => readFileSync(path.join(dir, n)).equals(tailBytes))).toEqual([true]);
  });

  it('a large base of zeros is known by its ends, without reading it whole', async () => {
    const { dir, pathOf } = setup();
    writeFileSync(pathOf('big'), Buffer.alloc(READ.inWorkerAbove + (1 << 20)));
    const got = await new SessionFiles(pathOf).loadAsync('big');
    expect(got.damaged).toBe('base');
    expect(aside(dir, 'big.json')).toHaveLength(1);
  });

  it('a large base whose ends look whole is not judged: it stays unreadable for now, untouched', async () => {
    const { dir, pathOf } = setup();
    const body = Buffer.alloc(READ.inWorkerAbove + (1 << 20), 0x20);
    body.write('{"gen":1,"items":[\n', 0);
    body.write('}', body.length - 1);
    writeFileSync(pathOf('odd'), body);
    const got = await new SessionFiles(pathOf).loadAsync('odd');
    expect(got.unreadable).toBe(true);
    expect(readdirSync(dir)).toEqual(['odd.json']);
  });

  it('a chat file that parses but is refused (perhaps a newer version\'s) is never set aside', async () => {
    const { dir, pathOf } = setup();
    writeFileSync(pathOf('new'), JSON.stringify({ gen: -5, items: [] }));
    expect((await new SessionFiles(pathOf).loadAsync('new')).unreadable).toBe(true);
    expect(readdirSync(dir)).toEqual(['new.json']);
  });
});

describe('in the app', () => {
  function home(items: TimelineItem[], extra: Partial<SessionMeta> = {}) {
    const dir = folder();
    mkdirSync(path.join(dir, 'sessions'));
    writeFileSync(path.join(dir, 'sessions', 'a.json'), JSON.stringify({ gen: 7, items, todos: [] }));
    writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ sessions: [{ ...meta('a', extra), cwd: dir }] }));
    return dir;
  }

  it('a chat whose tail is zeros opens with its base and one note where it stops', async () => {
    const dir = home([text('kept')]);
    writeFileSync(path.join(dir, 'sessions', 'a.tail.json'), Buffer.alloc(641610));
    const app = new App({ home: dir, providers: [ctx => new DemoProvider(ctx)], quiet: true });
    try {
      const snap = await app.call('session.snapshot', { sessionId: 'a' });
      expect(snap.items.map(i => i.type === 'notice' ? (i as NoticeItem).text : i.id)).toEqual(['kept', 'The last minutes before Sable closed could not be read.']);
      expect(snap.items.at(-1)).toMatchObject({ variant: 'error', level: 'warn' });
    } finally { await app.dispose(); }
    // Saved with the chat (at quit, in its tail): said once, not again at the next start.
    const saved = new SessionFiles(id => path.join(dir, 'sessions', id + '.json')).load('a');
    expect(saved.damaged).toBeUndefined();
    expect(saved.items.map(i => i.type)).toEqual(['text', 'notice']);
  });

  it('a chat whose base is zeros opens empty with a note, and keeps its agent conversation to go on with', async () => {
    const dir = home([text('lost')], { providerSessionId: 'conv-a' });
    zeros(path.join(dir, 'sessions', 'a.json'));
    const app = new App({ home: dir, providers: [ctx => new DemoProvider(ctx)], quiet: true });
    try {
      const snap = await app.call('session.snapshot', { sessionId: 'a' });
      expect(snap.items.map(i => (i as NoticeItem).text)).toEqual(["This chat's saved history could not be read."]);
      expect((snap.items[0] as NoticeItem).detail).toMatch(/The agent still has its own conversation/);
      expect(snap.session.providerSessionId).toBe('conv-a');
      // The chat takes a message again.
      await app.call('session.send', { sessionId: 'a', text: 'hi' });
      expect(app.runtime('a').items.some(i => i.type === 'user')).toBe(true);
    } finally { await app.dispose(); }
    expect(aside(path.join(dir, 'sessions'), 'a.json')).toHaveLength(1);
  });

  it('a name given at rest reaches the chat\'s own files, so a rebuild finds it', async () => {
    const dir = home([text('kept')]);
    const app = new App({ home: dir, providers: [ctx => new DemoProvider(ctx)], quiet: true });
    try {
      await app.call('session.snapshot', { sessionId: 'a' });
      await app.call('session.rename', { sessionId: 'a', title: 'Given at rest' });
    } finally { await app.dispose(); }
    for (const name of readdirSync(dir)) if (name.startsWith('state.json') || name === 'backup') rmSync(path.join(dir, name), { recursive: true });
    const store = new Store(dir);
    expect(store.state.sessions.map(s => [s.id, s.title, s.titleSource])).toEqual([['a', 'Given at rest', 'user']]);
    await store.seal();
  });

  it('a damaged state.json is said once, to the first window, a moment after it answers', async () => {
    const dir = home([text('kept')]);
    mkdirSync(path.join(dir, 'backup'));
    writeFileSync(path.join(dir, 'backup', 'state.json.bak'), readFileSync(path.join(dir, 'state.json')));
    zeros(path.join(dir, 'state.json'));
    const app = new App({ home: dir, providers: [ctx => new DemoProvider(ctx)], quiet: true });
    const toasts: string[] = [];
    app.subscribe(e => { if (e.type === 'toast') toasts.push(e.text); });
    try {
      await app.call('app.hello', {});
      await app.call('app.hello', {});
      await new Promise(resolve => setTimeout(resolve, 1700));
      expect(toasts.filter(t => t.startsWith('Restored your chats and settings'))).toHaveLength(1);
      expect(app.runtime('a').meta.title).toBe('Chat a');
    } finally { await app.dispose(); }
  });
});

describe('files this version writes, read by 0.2.46', () => {
  /** 0.2.46's own session reader, taken from its release commit, with its imports pointed at this tree's unchanged modules. */
  async function oldReader() {
    const root = path.resolve(__dirname, '..');
    const source = execFileSync('git', ['show', '5b51fd3b14600f0fbc428080fac5f685a8852135:server/core/session-file.ts'], { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20 });
    const to = (rel: string) => JSON.stringify(path.join(root, rel).split(path.sep).join('/'));
    const patched = source
      .replace("from './session-json'", 'from ' + to('server/core/session-json'))
      .replace("from './trim'", 'from ' + to('server/core/trim'))
      .replace("from '../util/stalls'", 'from ' + to('server/util/stalls'))
      .replace("from '../../shared/protocol'", 'from ' + to('shared/protocol'));
    const dir = folder();
    const file = path.join(dir, 'old-session-file.ts');
    writeFileSync(file, patched);
    return await import(/* @vite-ignore */ pathToFileURL(file).href) as typeof import('../server/core/session-file');
  }

  it('reads a base and a tail that carry the chat record as it read them before', async () => {
    const old = await oldReader();
    const dir = folder();
    const pathOf = (id: string) => path.join(dir, `${id}.json`);
    const record = chatRecord(meta('s', { title: 'Named', titleSource: 'user' }));
    const files = new SessionFiles(pathOf, undefined, undefined, undefined, () => record);
    // A small base: written whole, the record in its footer.
    const small = [text('one'), turn('t')];
    await files.save('small', save(small));
    expect(JSON.parse(readFileSync(pathOf('small'), 'utf8')).chat).toEqual(record);
    expect(new old.SessionFiles(pathOf).load('small')).toEqual({ items: small, todos: [], queue: [] });
    // A base big enough for a tail: the record rides in the tail.
    const items: TimelineItem[] = [text('big', 'x'.repeat(SMALL_BASE + 1024)), text('a'), turn('t0')];
    await files.save('s', save(items));
    items.push(text('late'));
    await files.save('s', () => ({ items, todos: [], queue: [], dirty: new Set(['late']) }));
    expect(JSON.parse(readFileSync(path.join(dir, 's.tail.json'), 'utf8')).chat).toEqual(record);
    const was = { ...READ };
    try {
      // Read line by line and in the worker, as a long chat is.
      Object.assign(old.READ, { inWorkerAbove: 1024, byLineAbove: 2048 });
      expect((await new old.SessionFiles(pathOf).loadAsync('s')).items).toEqual(items);
      expect(new old.SessionFiles(pathOf).load('s').items).toEqual(items);
      // A large base keeps the record out of its footer: 0.2.46's quick readers know every key of it.
      Object.assign(READ, { inWorkerAbove: 1024 });
      const long: TimelineItem[] = Array.from({ length: 1000 }, (_, i) => [
        { id: 'u' + i, type: 'user', ts: i, text: 'Part ' + i } as TimelineItem, text('m' + i, 'words ' + i), turn('e' + i)]).flat();
      await files.save('long', save(long));
      const footer = readFileSync(pathOf('long'), 'utf8').split('\n').at(-1)!;
      expect(footer).not.toContain('"chat"');
      expect(new old.SessionFiles(pathOf).readEnd('long')).toBeDefined();
      expect((await new old.SessionFiles(pathOf).loadAsync('long')).items).toEqual(long);
    } finally { Object.assign(READ, was); Object.assign(old.READ, was); }
  });
  const save = (items: TimelineItem[]) => () => ({ items, todos: [], queue: [], dirty: 'all' as const });
});
