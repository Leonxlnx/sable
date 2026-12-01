import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * state.json is read back before it replaces the last good copy. The read is off the bridge's loop: a file
 * just written and flushed is scanned on its next open (Windows Defender), and the synchronous read held the
 * loop 15 to 25 ms per state write, once 564 ms, about once a second while agents worked (brief J, 1 Dec).
 */

const reads = vi.hoisted(() => ({ temps: 0, garble: false }));
vi.mock('node:fs/promises', async (original) => {
  const fsp = await original<typeof import('node:fs/promises')>();
  const readFile = (async (file: unknown, opts: unknown) => {
    const text = await (fsp.readFile as (f: unknown, o: unknown) => Promise<string>)(file, opts);
    if (typeof file === 'string' && /state\.json\.\d+\.[0-9a-f]+\.tmp$/.test(file)) {
      reads.temps++;
      if (reads.garble) return text.slice(0, -1);
    }
    return text;
  }) as typeof fsp.readFile;
  return { ...fsp, default: { ...fsp, readFile }, readFile };
});
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>();
  const readFileSync = ((file: unknown, ...rest: unknown[]) => {
    if (typeof file === 'string' && /state\.json\.\d+\.[0-9a-f]+\.tmp$/.test(file)) throw new Error('a synchronous read of the state temp');
    return (fs.readFileSync as (...a: unknown[]) => unknown)(file, ...rest);
  }) as typeof fs.readFileSync;
  return { ...fs, default: { ...fs, readFileSync }, readFileSync };
});

const { Store } = await import('../server/core/store');

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); reads.garble = false; reads.temps = 0; });

describe('the state write', () => {
  it('reads its temporary file back asynchronously before the rename', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'sable-readback-'));
    dirs.push(dir);
    const store = new Store(dir);
    store.state.projects = [{ path: 'C:/work/a', name: 'Garden planner', lastOpened: 1 }];
    store.saveState();
    await store.flush();
    expect(reads.temps).toBe(1);
    expect(JSON.parse(readFileSync(path.join(dir, 'state.json'), 'utf8')).projects[0].name).toBe('Garden planner');
    await store.seal();
  });

  it('still keeps the last good state.json when the copy does not read back as written', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'sable-readback-'));
    dirs.push(dir);
    const store = new Store(dir);
    store.state.projects = [{ path: 'C:/work/a', name: 'First', lastOpened: 1 }];
    store.saveState();
    await store.flush();
    reads.garble = true;
    store.state.projects[0].name = 'Second';
    store.saveState();
    await store.flush();
    expect(JSON.parse(readFileSync(path.join(dir, 'state.json'), 'utf8')).projects[0].name).toBe('First');
    reads.garble = false;
    await store.seal();
  });
});
