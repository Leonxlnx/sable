import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { realpathSync, statSync } from 'node:fs';
import { lstat, realpath, stat } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import path from 'node:path';
import type { App } from '../app';
import { fsSearch, readFrom } from './fs';
import { openOwnFile } from './git';
import { drivePath, opensWithSystem } from '../../shared/local-files';
import { folderNow, within, type FolderRoot } from '../core/contain';

/**
 * Files named in the conversation, made clickable:
 * - `fs.resolve` finds which of an answer's file-like words are real files (relative to the
 *   session's folder, or by name inside it);
 * - `fs.share` hands the Browser tab a URL for one (pages, images, video, PDFs);
 * - `fs.open` opens one with the system's default app, or shows it in the file manager.
 *
 * Shared files are served by a server of their own on another port, never by the app's server:
 * a page from the user's project must not be same-origin with Sable (the bridge, which reads files
 * and runs commands, accepts same-origin pages). Each share is a random token for one folder, so a
 * page's own relative assets load and nothing outside that folder can be reached. The token is for
 * the folder that was there when it was shared (its identity, as `core/contain.ts` pins a chat's):
 * a folder put in its place later is not served, a file is served from its opened handle, and
 * nothing reached through a link or a junction is served at all.
 *
 * A link in an answer is the agent's words, and the folder is the agent's to change: what the
 * window drew as a link is only a drawing. Every use of one (open, show in folder, the side panel's
 * read, a share) names its chat, and the bridge looks again at that moment (`chatTarget`): the
 * chat's pinned folder, the path inside it, no link or junction on any part of the way.
 */

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.flac': 'audio/flac',
  '.pdf': 'application/pdf',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
};

const MAX_NAMES = 60;
const MAX_SHARES = 200;

const isFile = (p: string) => {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
};

const isDir = (p: string) => {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
};

const inside = (root: string, p: string) => {
  const rel = path.relative(root, p);
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
};

/**
 * The file's real place (links and junctions followed) lies in the folder's real place: what a chat may
 * show. A path that only looks inside (a junction in the folder to the person's home) is not.
 */
export function realInside(root: string, file: string): boolean {
  try {
    const r = realpathSync.native(root);
    const f = realpathSync.native(file);
    return f !== r && within(r, f);
  } catch {
    return false;
  }
}

/**
 * A path as Windows names it: the Codex app writes a file of a link with a slash before the drive
 * ("/D:/a b/c.mp4"), which Node reads as a path from the current drive's root ("D:\D:\a b\…": no
 * place). On a POSIX system "/D:" could be a folder, and the path stays as it is.
 */
const asNamed = (p: string) => (process.platform === 'win32' ? drivePath(p) : p);

const fold = process.platform === 'win32' || process.platform === 'darwin';
/** Two names of one place (by any case where the file system ignores it). */
const samePlace = (a: string, b: string) => (fold ? a.toLowerCase() === b.toLowerCase() : a === b);

/**
 * `file` lies in `root` and nothing on the way to it is a link or a junction: its real place is the
 * place it is named at under the folder's real place. A link inside the folder that leads elsewhere
 * inside it is no plain file of the folder either (what it shows can be changed without changing it).
 */
export function plainInside(root: string, file: string): boolean {
  try {
    const r = realpathSync.native(root);
    const f = realpathSync.native(file);
    const named = path.join(r, path.relative(path.resolve(root), path.resolve(file)));
    return f !== r && within(r, f) && samePlace(named, f);
  } catch {
    return false;
  }
}

const NOT_THE_CHATS = "That is no longer a plain file of this chat's folder, so it was left alone.";

/** A file or folder of a chat, as `chatTarget` found it just now. */
export interface ChatTarget {
  /** The chat's pinned folder as it stands now. */
  root: FolderRoot;
  /** The canonical path, under `root.real`. */
  target: string;
  dir: boolean;
}

/**
 * What an answer's link names, looked at again at the moment it is used. `cwd` is the chat's folder
 * as the chat names it; it must still be the folder pinned for the chat (`folderNow`). `p` must lie
 * in it, and every part of the way from the folder down is looked up by itself, nothing followed:
 * each a real folder, the last a plain file or a real folder, none a link or a junction (also one
 * that leads elsewhere inside the chat's folder). Throws when it is anything else.
 */
export async function chatTarget(cwd: string, p: string): Promise<ChatTarget> {
  const refuse = () => new Error(NOT_THE_CHATS);
  if (!cwd) throw refuse();
  const root = await folderNow(cwd);
  if (typeof root === 'string') throw refuse();
  p = asNamed(p);
  const named = path.isAbsolute(p) ? path.resolve(p) : path.resolve(cwd, p);
  // As the chat names its folder, else as the folder's own canonical place.
  let rel = path.relative(path.resolve(cwd), named);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) rel = path.relative(root.real, named);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw refuse();
  const parts = rel.split(path.sep);
  let at = root.real;
  let dir = false;
  for (const [i, part] of parts.entries()) {
    at = path.join(at, part);
    let st: import('node:fs').Stats;
    try {
      st = await lstat(at);
    } catch {
      throw refuse();
    }
    const last = i === parts.length - 1;
    if (st.isSymbolicLink() || (!last && !st.isDirectory()) || (last && !st.isDirectory() && !st.isFile())) throw refuse();
    dir = st.isDirectory();
  }
  // The system's own answer agrees: where the path leads is where it was named.
  let real: string;
  try {
    real = await realpath(at);
  } catch {
    throw refuse();
  }
  if (!within(root.real, real) || !samePlace(real, at)) throw refuse();
  return { root, target: real, dir };
}

/** A plain file of the chat, opened: the handle is the file that was checked (services/git.ts `openOwnFile`). The caller closes it. */
async function openChatFile(cwd: string, p: string) {
  const t = await chatTarget(cwd, p);
  if (t.dir) throw new Error(NOT_THE_CHATS);
  const got = await openOwnFile(t.target, t.root).catch(() => null);
  if (!got || typeof got === 'string') throw new Error(NOT_THE_CHATS);
  return { ...t, fh: got.fh };
}

/**
 * A plain file of the chat as a card reads it (an answer's link that stands as the file's card):
 * its canonical path and its identity, from the handle that was checked now. Throws when it is no
 * longer a plain file of the chat's folder.
 */
export async function chatFileStat(cwd: string, p: string): Promise<{ path: string; size: number; mtimeMs: number; dev: number; fileId: string }> {
  const got = await openChatFile(cwd, p);
  try {
    const st = await got.fh.stat();
    const exact = await got.fh.stat({ bigint: true });
    if (!st.isFile()) throw new Error(NOT_THE_CHATS);
    return { path: got.target, size: st.size, mtimeMs: st.mtimeMs, dev: st.dev, fileId: exact.ino.toString() };
  } finally {
    await got.fh.close().catch(() => {});
  }
}

const folderOf = (app: App, sessionId: string) => {
  const cwd = app.sessions.get(sessionId)?.meta.cwd;
  if (!cwd) throw new Error(NOT_THE_CHATS);
  return cwd;
};

/** The side panel's read of a file an answer named: from the handle that was checked. */
export async function readChatFile(app: App, sessionId: string, p: string, maxBytes?: number) {
  const got = await openChatFile(folderOf(app, sessionId), p);
  return readFrom(got.fh, got.target, maxBytes);
}

/**
 * Opens or shows a file or folder an answer named. The check is made right before the system is
 * asked, on the canonical path it is then given. What remains: the system takes a path, not the
 * handle that was checked, so a swap between the check and its own lookup is not seen (it takes a
 * local process racing these few milliseconds on purpose; `openFile` still never runs a program).
 */
export async function openChatTarget(cwd: string, p: string, reveal: boolean): Promise<void> {
  const t = await chatTarget(cwd, p);
  if (!t.dir) await (await openChatFile(cwd, p)).fh.close();
  await openFile(t.target, reveal);
}

export class FileShare {
  private server?: Server;
  private port?: Promise<number>;
  /** Each token's folder as it was when shared: its canonical place and its identity. */
  private roots = new Map<string, FolderRoot>();
  private byRoot = new Map<string, string>();

  /** A URL for `file` in the Browser tab: its folder (or `root`, when the file is inside it) shared under one token. `root` as a `FolderRoot` is a chat's pinned folder. */
  async share(file: string, root?: string | FolderRoot): Promise<string> {
    const abs = path.resolve(file);
    if (!isFile(abs)) throw new Error(`Not a file: ${abs}`);
    const given = typeof root === 'string' ? path.resolve(root) : root?.real;
    const base = given && inside(given, abs) ? given : path.dirname(abs);
    let pin: FolderRoot;
    if (root && typeof root !== 'string' && base === root.real) pin = root;
    else {
      // The folder that is there now: later requests are served only from this very folder.
      const real = await realpath(base);
      const st = await stat(real, { bigint: true });
      pin = { real, dev: st.dev, ino: st.ino };
    }
    const key = base.toLowerCase();
    let token = this.byRoot.get(key);
    const known = token ? this.roots.get(token) : undefined;
    // Another folder stands at that place since it was shared: a token of its own.
    if (!token || !known || known.dev !== pin.dev || known.ino !== pin.ino || known.real !== pin.real) {
      token = randomBytes(16).toString('hex');
      if (this.roots.size >= MAX_SHARES) {
        const [oldest] = this.roots.keys();
        for (const [k, t] of this.byRoot) if (t === oldest) this.byRoot.delete(k);
        this.roots.delete(oldest);
      }
      this.roots.set(token, pin);
      this.byRoot.set(key, token);
    }
    const port = await this.listen();
    const rel = path.relative(base, abs).split(path.sep).map(encodeURIComponent).join('/');
    return `http://127.0.0.1:${port}/${token}/${rel}`;
  }

  private listen(): Promise<number> {
    this.port ??= new Promise<number>((resolve, reject) => {
      const server = createServer((req, res) => void this.serve(req.method ?? 'GET', req.url ?? '/', req.headers.range, res).catch(() => res.destroy()));
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        resolve(typeof addr === 'object' && addr ? addr.port : 0);
      });
      this.server = server;
    });
    return this.port;
  }

  private async serve(method: string, url: string, range: string | undefined, res: import('node:http').ServerResponse) {
    if (method !== 'GET' && method !== 'HEAD') return void res.writeHead(405, { allow: 'GET, HEAD' }).end();
    let parts: string[];
    try {
      parts = new URL(url, 'http://localhost').pathname.split('/').filter(Boolean).map(decodeURIComponent);
    } catch {
      return void res.writeHead(400).end();
    }
    const root = this.roots.get(parts[0] ?? '');
    if (!root) return void res.writeHead(404).end();
    const file = path.resolve(root.real, ...parts.slice(1));
    const missing = () => void res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Not found');
    if (!inside(root.real, file)) return missing();
    // The folder shared under this token, still that very folder; the file a plain one in it, with no link
    // or junction on the way; and what is sent is read from the handle that was checked.
    const got = await openOwnFile(file, root).catch(() => null);
    if (!got || typeof got === 'string') return missing();
    const fh = got.fh;
    const size = Number(got.st.size);
    const headers: Record<string, string | number> = {
      'content-type': TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
      'accept-ranges': 'bytes',
      'cache-control': 'no-cache',
      'x-content-type-options': 'nosniff',
    };
    // Video and audio seek with ranges.
    const m = range ? /^bytes=(\d*)-(\d*)$/.exec(range) : null;
    if (m && (m[1] || m[2])) {
      const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
      const end = m[1] && m[2] ? Math.min(size - 1, Number(m[2])) : size - 1;
      if (start > end || start >= size) {
        await fh.close();
        return void res.writeHead(416, { 'content-range': `bytes */${size}` }).end();
      }
      res.writeHead(206, { ...headers, 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': end - start + 1 });
      if (method === 'HEAD') return void fh.close().then(() => res.end());
      return void fh.createReadStream({ start, end }).on('error', () => res.destroy()).pipe(res);
    }
    res.writeHead(200, { ...headers, 'content-length': size });
    if (method === 'HEAD') return void fh.close().then(() => res.end());
    if (!size) return void fh.close().then(() => res.end());
    fh.createReadStream({ start: 0, end: size - 1 }).on('error', () => res.destroy()).pipe(res);
  }

  close() {
    this.server?.close();
    this.server = undefined;
    this.port = undefined;
    this.roots.clear();
    this.byRoot.clear();
  }
}

/** Which of `names` are files: as a path from `cwd`, else by name inside `cwd` (one clear match only). */
export async function resolveFiles(cwd: string, names: string[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const root = path.resolve(cwd);
  let outputs: string[] | undefined;
  for (const raw of names.slice(0, MAX_NAMES)) {
    // Never the window's word for it: the bridge reads the path itself (the slash before a drive too) and keeps its own rules below.
    const name = asNamed(raw.trim().replace(/^["'`(]+|["'`),.:;]+$/g, ''));
    if (!name || name.length > 260 || /^[a-z][a-z0-9+.-]*:\/\//i.test(name)) continue;
    const direct = path.isAbsolute(name) ? path.resolve(name) : path.resolve(root, name);
    // Only what the chat may show: a file in its folder, never a path out of it (an answer is the agent's words).
    if (!inside(root, direct)) {
      if (path.isAbsolute(name) || /(^|[\\/])\.\.([\\/]|$)/.test(name)) continue;
    } else if (isFile(direct)) {
      if (plainInside(root, direct)) out[raw] = direct;
      continue;
    } else if (isDir(direct)) {
      // A folder of the chat's (never the chat's folder itself): named with its closing separator, so the window knows it is one.
      if (plainInside(root, direct)) out[raw] = direct + path.sep;
      continue;
    }
    // A bare name ("Rangefinder.mp4") or a path from somewhere inside the folder: find it there.
    const want = name.replace(/\\/g, '/').toLowerCase();
    try {
      const hits = (await fsSearch(root, name, 8)).filter((h) => !h.dir);
      const exact = hits.filter((h) => h.rel.toLowerCase() === want || h.rel.toLowerCase().endsWith(`/${want}`));
      if (exact.length === 1) {
        if (plainInside(root, exact[0].path)) out[raw] = exact[0].path;
        continue;
      }
      if (exact.length > 1) continue;
    } catch {
      /* not a folder we can search */
    }
    // The file index leaves build output out (dist, out, build): where rendered files often land.
    outputs ??= await outputDirs(root);
    const found = await findInOutput(root, want, outputs);
    if (found && plainInside(root, found)) out[raw] = found;
  }
  return out;
}

const OUTPUT_DIRS = ['out', 'dist', 'build', 'output', 'outputs', 'renders', 'render', 'export', 'exports', 'public'];

/**
 * Which of the usual output folders the folder has, in `OUTPUT_DIRS` order: one listing of the folder per
 * `fs.resolve`, where every name not found otherwise used to try all ten (a failed `readdir` each, with its
 * error: about a thousand per answer that names files of another folder, 1.2 s of the bridge's loop in
 * 15 s of opening chats, brief J).
 */
async function outputDirs(root: string): Promise<string[]> {
  const { readdir } = await import('node:fs/promises');
  let entries: import('node:fs').Dirent[];
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch {
    return [];
  }
  // As `path.join(root, d)` finds them: by any case where the file system ignores it.
  const fold = process.platform === 'win32' || process.platform === 'darwin';
  const here = new Set(entries.filter((e) => e.isDirectory() || e.isSymbolicLink()).map((e) => (fold ? e.name.toLowerCase() : e.name)));
  return OUTPUT_DIRS.filter((d) => here.has(d));
}

/** A file named `want` (a name or a tail of a path) in the folder's usual output folders, two levels deep at most. */
async function findInOutput(root: string, want: string, dirs: string[] = OUTPUT_DIRS): Promise<string | undefined> {
  const { readdir } = await import('node:fs/promises');
  const hits: string[] = [];
  const walk = async (dir: string, depth: number) => {
    let entries: import('node:fs').Dirent[];
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries.slice(0, 2000)) {
      const p = path.join(dir, e.name);
      const rel = e.isFile() ? path.relative(root, p).replace(/\\/g, '/').toLowerCase() : '';
      if (rel && (rel === want || rel.endsWith(`/${want}`))) hits.push(p);
      else if (e.isDirectory() && depth < 2 && e.name !== 'node_modules' && !e.name.startsWith('.')) await walk(p, depth + 1);
      if (hits.length > 1) return;
    }
  };
  for (const d of dirs) {
    await walk(path.join(root, d), 0);
    if (hits.length > 1) return undefined;
  }
  return hits.length === 1 ? hits[0] : undefined;
}

/**
 * Opens a file with the system's default app, or shows it selected in the file manager. Only the types
 * the system may open for the person are opened (an allowlist: shared/local-files.ts `opensWithSystem`);
 * anything else (a program, a script, a shortcut, a type not named, a folder) is shown in its folder, whoever asks.
 */
export async function openFile(file: string, reveal: boolean): Promise<void> {
  const abs = path.resolve(file);
  // A folder is only ever shown where it is, never opened as a file would be.
  const dir = isDir(abs);
  if (!dir && !isFile(abs)) throw new Error(`Not a file: ${abs}`);
  if (dir || !opensWithSystem(abs)) reveal = true;
  // Inside the desktop app the shell does it properly (and reports a missing handler).
  if (process.versions.electron) {
    const { shell } = await import('electron');
    if (reveal) return void shell.showItemInFolder(abs);
    const err = await shell.openPath(abs);
    if (err) throw new Error(err);
    return;
  }
  const [cmd, args] =
    process.platform === 'win32'
      ? ['explorer.exe', reveal ? [`/select,"${abs}"`] : [abs]]
      : process.platform === 'darwin'
        ? ['open', reveal ? ['-R', abs] : [abs]]
        : ['xdg-open', [reveal ? path.dirname(abs) : abs]];
  spawn(cmd, args as string[], { detached: true, stdio: 'ignore', windowsVerbatimArguments: process.platform === 'win32' && reveal }).unref();
}

export function registerFiles(app: App) {
  const share = new FileShare();
  app.register('fs.resolve', ({ cwd, names }) => resolveFiles(cwd, Array.isArray(names) ? names.filter((n): n is string => typeof n === 'string') : []));
  app.register('fs.share', async ({ path: p, root, sessionId }) => {
    if (!sessionId) return { url: await share.share(p, root) };
    // A file an answer named: checked again now, and shared as part of the chat's pinned folder.
    const got = await openChatFile(folderOf(app, sessionId), p);
    await got.fh.close();
    return { url: await share.share(got.target, got.root) };
  });
  app.register('fs.open', async ({ path: p, reveal, sessionId }) => {
    if (sessionId) await openChatTarget(folderOf(app, sessionId), p, !!reveal);
    else await openFile(p, !!reveal);
    return { ok: true };
  });
  app.onDispose(() => share.close());
}
