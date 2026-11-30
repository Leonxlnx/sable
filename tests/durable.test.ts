import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { corruptName, inspectJson, setAside, writeDurable, writeDurableSync, type DurableIo, type DurableIoSync } from '../server/util/durable';

const dirs: string[] = [];
const folder = () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'sable-durable-'));
  dirs.push(dir);
  return dir;
};
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

/** A file system that only records what is asked of it, in order. */
function fakeIo(fail?: string) {
  const log: string[] = [];
  const step = (what: string) => {
    log.push(what);
    if (fail === what.split(' ')[0]) throw Object.assign(new Error(what), { code: 'EIO' });
  };
  const io: DurableIo = {
    async open(file, flags) {
      step(`open ${path.basename(file).replace(/\.\d+\.[0-9a-f]{8}\.tmp$/, '.TMP')} ${flags}`);
      return {
        async writeFile() { step('write'); },
        async sync() { step('sync'); },
        async close() { step('close'); },
      };
    },
    async rename(from, to) { step(`rename ${path.extname(from)} ${path.basename(to)}`); },
    async unlink(file) { step(`unlink ${path.extname(file)}`); },
    async syncDir() { step('syncdir'); },
  };
  const ioSync: DurableIoSync = {
    openSync(file, flags) { step(`open ${path.basename(file).replace(/\.\d+\.[0-9a-f]{8}\.tmp$/, '.TMP')} ${flags}`); return 7; },
    writeSync() { step('write'); },
    fsyncSync() { step('sync'); },
    closeSync() { step('close'); },
    renameSync(from, to) { step(`rename ${path.extname(from)} ${path.basename(to)}`); },
    unlinkSync(file) { step(`unlink ${path.extname(file)}`); },
    syncDirSync() { step('syncdir'); },
  };
  return { log, io, ioSync };
}

describe('the durable write', () => {
  it('opens exclusively, writes, syncs, closes, renames, then syncs the folder, in that order', async () => {
    const a = fakeIo();
    await writeDurable('/x/state.json', '{}', { io: a.io, beforeRename: () => { a.log.push('keep'); } });
    expect(a.log).toEqual(['open state.json.TMP wx', 'write', 'sync', 'close', 'keep', 'rename .tmp state.json', 'syncdir']);
    const b = fakeIo();
    writeDurableSync('/x/state.json', '{}', { io: b.ioSync });
    expect(b.log).toEqual(['open state.json.TMP wx', 'write', 'sync', 'close', 'rename .tmp state.json', 'syncdir']);
  });

  it('never renames what did not reach the disk: a failed write or sync removes the temporary file', async () => {
    for (const fail of ['write', 'sync', 'close']) {
      const a = fakeIo(fail);
      await expect(writeDurable('/x/f.json', '{}', { io: a.io })).rejects.toThrow();
      expect(a.log.some(l => l.startsWith('rename'))).toBe(false);
      expect(a.log.at(-1)).toBe('unlink .tmp');
      const b = fakeIo(fail);
      expect(() => writeDurableSync('/x/f.json', '{}', { io: b.ioSync })).toThrow();
      expect(b.log.some(l => l.startsWith('rename'))).toBe(false);
      expect(b.log.at(-1)).toBe('unlink .tmp');
    }
  });

  it('replaces a real file whole and leaves no temporary file; a failure leaves the target as it was', async () => {
    const dir = folder(), file = path.join(dir, 'f.json');
    writeFileSync(file, 'old');
    await writeDurable(file, '{"a":1}');
    writeDurableSync(file, '{"a":2}');
    expect(readFileSync(file, 'utf8')).toBe('{"a":2}');
    expect(readdirSync(dir)).toEqual(['f.json']);
    // The rename cannot replace a folder: the target and the folder stay as they were.
    const blocked = path.join(dir, 'blocked');
    mkdirSync(blocked);
    await expect(writeDurable(blocked, 'x', { beforeRename: () => { throw new Error('refused'); } })).rejects.toThrow('refused');
    expect(readdirSync(dir).sort()).toEqual(['blocked', 'f.json']);
  });

  it('clears a fixed temporary name a crash left, and fails when something else holds it', () => {
    const dir = folder(), file = path.join(dir, 'phone.json');
    writeFileSync(file + '.tmp', 'left by a crash');
    writeDurableSync(file, '{"ok":true}', { tmp: file + '.tmp' });
    expect(readFileSync(file, 'utf8')).toBe('{"ok":true}');
    mkdirSync(file + '.tmp');
    expect(() => writeDurableSync(file, '{"ok":false}', { tmp: file + '.tmp' })).toThrow();
    expect(readFileSync(file, 'utf8')).toBe('{"ok":true}');
  });

  it('tells a damaged file from one it cannot read, and keeps a damaged one aside without ever overwriting', () => {
    const dir = folder(), file = path.join(dir, 'state.json');
    expect(inspectJson(file).state).toBe('missing');
    mkdirSync(file);
    expect(inspectJson(file).state).toBe('unreadable');
    rmSync(file, { recursive: true });
    for (const damaged of [Buffer.alloc(31075), Buffer.from('{"projects":[],"sess'), Buffer.concat([Buffer.from('{"a":1}'), Buffer.alloc(9)]), Buffer.from('[1]'), Buffer.alloc(0)]) {
      writeFileSync(file, damaged);
      expect(inspectJson(file).state).toBe('damaged');
    }
    writeFileSync(file, '{"a":1}');
    expect(inspectJson(file)).toMatchObject({ state: 'ok', value: { a: 1 } });
    const now = new Date(Date.UTC(2026, 10, 30, 3, 6));
    writeFileSync(file, Buffer.alloc(64));
    const first = setAside(file, undefined, now)!;
    expect(path.basename(first)).toBe('state.json.corrupt-2026-11-30T03-06-00-000Z');
    writeFileSync(file, Buffer.alloc(32));
    const second = setAside(file, undefined, now)!;
    expect(second).not.toBe(first);
    expect(readFileSync(first)).toEqual(Buffer.alloc(64));
    expect(readFileSync(second)).toEqual(Buffer.alloc(32));
    expect(corruptName(file, now)).not.toBe(second);
  });
});
