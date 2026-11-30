import * as fs from 'node:fs';
import * as fsp from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';

/**
 * Durable replacement of a file Sable cannot lose.
 *
 * A plain `writeFile(tmp)` + `rename(tmp, file)` is atomic for a running system but not across a power
 * cut: the file system may keep the rename (and the new size) while the data never reached the disk,
 * which leaves a file of the right size full of zeros (30 Nov: state.json and four chat files). So:
 *
 *   1. open a temporary file beside the target exclusively (`wx`, a fresh random name: never written
 *      through a name somebody else holds),
 *   2. write the whole content,
 *   3. `sync()` the file (fsync; on Windows `FlushFileBuffers`, which flushes the file's data and its
 *      metadata, the size included),
 *   4. close it,
 *   5. rename it over the target,
 *   6. sync the directory, so the rename itself is on disk. Where a directory can be opened for that
 *      (Linux, macOS). Windows gives Node no way to open a directory for flushing (it needs
 *      FILE_FLAG_BACKUP_SEMANTICS with write access): there the step is skipped. NTFS journals the rename,
 *      and because the data was flushed before the rename was issued, a power cut leaves either the old
 *      file or the complete new one, never a new name over data that is not there.
 *
 * Anything that fails before the rename removes the temporary file and leaves the target as it was.
 */

/** The temporary name for a write of `file`: beside it (same volume, so the rename is atomic), unique per write. */
export function durableTemp(file: string) {
  return `${file}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
}

/** What the async writer needs of the file system (a fake in tests checks the order of operations). */
export interface DurableIo {
  open(file: string, flags: string, mode?: number): Promise<{ writeFile(data: string | Uint8Array): Promise<void>; sync(): Promise<void>; close(): Promise<void> }>;
  rename(from: string, to: string): Promise<void>;
  unlink(file: string): Promise<void>;
  syncDir(dir: string): Promise<void>;
}

/** The synchronous writer's file system (quit paths and services that are synchronous today). */
export interface DurableIoSync {
  openSync(file: string, flags: string, mode?: number): number;
  writeSync(fd: number, data: string | Uint8Array): void;
  fsyncSync(fd: number): void;
  closeSync(fd: number): void;
  renameSync(from: string, to: string): void;
  unlinkSync(file: string): void;
  syncDirSync(dir: string): void;
}

export interface DurableOptions {
  mode?: number;
  /** Runs after the temporary file is complete and on disk, before the rename (state.json keeps its last good copy here). */
  beforeRename?: (tmp: string) => void | Promise<void>;
  io?: DurableIo;
}

const canSyncDir = process.platform !== 'win32';

/** Flushes a directory's entries (a rename into it) to disk. A no-op on Windows and where a directory cannot be synced. */
export async function syncDir(dir: string): Promise<void> {
  if (!canSyncDir) return;
  let fh: fsp.FileHandle | undefined;
  try {
    fh = await fsp.open(dir, 'r');
    await fh.sync();
  } catch { /* Some file systems refuse fsync on a directory (EINVAL, EISDIR): the file itself is on disk. */ }
  finally { await fh?.close().catch(() => {}); }
}

export function syncDirSync(dir: string): void {
  if (!canSyncDir) return;
  let fd: number | undefined;
  try {
    fd = fs.openSync(dir, 'r');
    fs.fsyncSync(fd);
  } catch { /* As above. */ }
  finally { if (fd !== undefined) try { fs.closeSync(fd); } catch { /* Already closed. */ } }
}

/** Flushes a file that was written by someone else (a copy) to disk. Needs write access on Windows. */
export async function syncFile(file: string): Promise<void> {
  const fh = await fsp.open(file, 'r+');
  try { await fh.sync(); }
  finally { await fh.close(); }
}

const nodeIo: DurableIo = {
  open: (file, flags, mode) => fsp.open(file, flags, mode),
  rename: fsp.rename,
  unlink: fsp.unlink,
  syncDir,
};

const nodeIoSync: DurableIoSync = {
  openSync: (file, flags, mode) => fs.openSync(file, flags, mode),
  writeSync: (fd, data) => {
    const bytes = typeof data === 'string' ? Buffer.from(data, 'utf8') : data;
    for (let at = 0; at < bytes.length;) at += fs.writeSync(fd, bytes, at, bytes.length - at);
  },
  fsyncSync: fs.fsyncSync,
  closeSync: fs.closeSync,
  renameSync: fs.renameSync,
  unlinkSync: fs.unlinkSync,
  syncDirSync,
};

/** Windows refuses a rename for a moment while a scanner or a reader holds the target: tried again briefly. */
function busy(err: unknown) {
  const code = (err as NodeJS.ErrnoException).code;
  return code === 'EPERM' || code === 'EBUSY' || code === 'EACCES';
}

/** Replaces `file` with `data`, durably (see the header). Rejects when the target could not be replaced; it is then as it was. */
export async function writeDurable(file: string, data: string | Uint8Array, opts: DurableOptions = {}): Promise<void> {
  const io = opts.io ?? nodeIo;
  const tmp = durableTemp(file);
  let renamed = false;
  try {
    const fh = await io.open(tmp, 'wx', opts.mode);
    try {
      await fh.writeFile(data);
      await fh.sync();
    } finally { await fh.close(); }
    await opts.beforeRename?.(tmp);
    for (let i = 0; ; i++) {
      try {
        await io.rename(tmp, file);
        break;
      } catch (err) {
        if (i >= 4 || !busy(err)) throw err;
        await new Promise(resolve => setTimeout(resolve, 40 * (i + 1)));
      }
    }
    renamed = true;
  } finally {
    if (!renamed) await io.unlink(tmp).catch(() => {});
  }
  await io.syncDir(path.dirname(file));
}

/** `writeDurable` for the paths that are synchronous today (a quit, the services that write in place of a call). */
export function writeDurableSync(file: string, data: string | Uint8Array, opts: { mode?: number; io?: DurableIoSync; tmp?: string } = {}): void {
  const io = opts.io ?? nodeIoSync;
  const tmp = opts.tmp ?? durableTemp(file);
  let renamed = false;
  // A fixed temporary name (a writer that always used one) left by a crash is cleared first; anything that
  // cannot be cleared (a folder in its place, a file held open) makes the exclusive open below fail.
  if (opts.tmp) try { io.unlinkSync(tmp); } catch { /* Not there, or not ours to clear. */ }
  try {
    const fd = io.openSync(tmp, 'wx', opts.mode);
    try {
      io.writeSync(fd, data);
      io.fsyncSync(fd);
    } finally { io.closeSync(fd); }
    io.renameSync(tmp, file);
    renamed = true;
  } finally {
    if (!renamed) try { io.unlinkSync(tmp); } catch { /* Never created, or already gone. */ }
  }
  io.syncDirSync(path.dirname(file));
}

/** A raw NUL byte never appears in JSON Sable writes (JSON.stringify escapes it): a file holding one was not completely written. */
export function hasNul(bytes: Uint8Array) {
  return bytes.indexOf(0) >= 0;
}

/**
 * What a JSON file Sable wrote looks like on disk: `ok` (parses to an object), `damaged` (it reads but is
 * all zeros, holds a NUL byte, is cut or is not JSON: what a power cut leaves), `missing`, or `unreadable`
 * (it cannot be read at all: locked, no permission, an I/O error). Only `damaged` may be set aside.
 */
export function inspectJson(file: string): { state: 'ok'; value: Record<string, unknown>; bytes: Buffer } | { state: 'damaged'; bytes: Buffer } | { state: 'missing' | 'unreadable' } {
  let bytes: Buffer;
  try { bytes = fs.readFileSync(file); }
  catch (err) { return { state: (err as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'unreadable' }; }
  const value = parseJsonObject(bytes);
  return value ? { state: 'ok', value, bytes } : { state: 'damaged', bytes };
}

/** The object a JSON file holds, or undefined when it is not one (zeros, cut, not JSON, not an object). */
export function parseJsonObject(bytes: Uint8Array): Record<string, unknown> | undefined {
  if (!bytes.length || hasNul(bytes)) return;
  try {
    const value = JSON.parse(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('utf8'));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : undefined;
  } catch { return; }
}

/** A name beside `file` for keeping a damaged copy: `<file>.corrupt-<time>`, never one that exists. */
export function corruptName(file: string, now = new Date(), word = 'corrupt') {
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  let name = `${file}.${word}-${stamp}`;
  for (let i = 1; fs.existsSync(name); i++) name = `${file}.${word}-${stamp}-${i}`;
  return name;
}

/**
 * Moves a damaged file aside (never deletes or overwrites it). When it cannot be renamed (held open),
 * the bytes that were read are written beside it durably instead. Returns where it went, or undefined
 * when neither worked (the caller must then leave the file alone).
 */
export function setAside(file: string, bytes?: Uint8Array, now = new Date(), word = 'corrupt'): string | undefined {
  const aside = corruptName(file, now, word);
  try {
    fs.renameSync(file, aside);
    return aside;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
  }
  if (!bytes) return undefined;
  try {
    writeDurableSync(aside, bytes);
    return aside;
  } catch { return undefined; }
}
