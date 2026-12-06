import { realpath } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { App } from '../app';
import type { SessionMeta, TimelineItem } from '../../shared/protocol';
import { folderNow } from '../core/contain';
import { within } from '../core/handed';
import { openOwnFile } from './git';
import { currentFile, thumbKind, thumbSize, type ThumbFile, type Thumbs } from './thumbs';

/**
 * Pictures in a widget (`widget.picture`): an agent shows a picture file of the chat by its path
 * (`<img src="renders/a.png">`) instead of inlining it as a data: URI. The widget's frame never
 * resolves anything (its CSP allows no network and no file): it names the path, the window asks here,
 * and the window hands the frame the pixels. What is read is decided here alone:
 *
 * - A path in the chat's folder (relative to it, or absolute inside it; a `file:` URL is a path), as
 *   it is named: the folder as it was pinned for the chat (core/contain.ts `folderNow`), nothing
 *   followed below it (a link or junction on the way, the file itself a link, a hard link: refused,
 *   git.ts `openOwnFile`, established against the opened handle).
 * - Or a file the chat handed over (a finished share step) at its place outside the folder, where the
 *   person allowed that share: thumbs.ts `currentFile`, the file cards' own rule.
 * - A picture by its name (thumbs.ts `thumbKind` 'image') and by its bytes (PNG, JPEG, GIF, WebP;
 *   another kind only as the desktop shell's own thumbnail of it), at most `PICTURE.fileMax` bytes on
 *   disk, given as a data URL scaled to the width it is drawn at (thumbs.ts: the shell's thumbnail in
 *   the desktop app, the file itself within `THUMB.fileMax` in a dev bridge).
 * - Never: another scheme (http, data, a UNC or device path), anything outside both, a folder, a
 *   non-picture. Every refusal is the same `null` (the frame shows its quiet placeholder), so a hostile
 *   widget learns nothing about what exists.
 */

export const PICTURE = {
  /** The longest path a widget may name. */
  srcMax: 1024,
  /** A picture bigger than this on disk is not read at all. */
  fileMax: 40 * 1024 * 1024,
};

/** Why a path was not given (tests read it; the window only ever sees `null`). */
export type PictureRefusal = 'scheme' | 'outside' | 'link' | 'kind' | 'missing' | 'big' | 'folder';

/**
 * The path a widget's `src` names, as an absolute path, or why it is not a path at all: only plain
 * paths and `file:` URLs; never a network path (UNC, `//host`), a device path, or another scheme.
 */
export function pictureTarget(src: unknown, cwd: string): { path: string; plain: string } | { refused: PictureRefusal } {
  if (typeof src !== 'string') return { refused: 'scheme' };
  let s = src.trim();
  if (!s || s.length > PICTURE.srcMax || /[\u0000-\u001f]/.test(s)) return { refused: 'scheme' };
  if (/^file:/i.test(s)) {
    try {
      s = fileURLToPath(s);
    } catch {
      return { refused: 'scheme' };
    }
  } else if (/^[a-z][a-z0-9+.-]*:/i.test(s) && !/^[a-z]:[\\/]/i.test(s)) return { refused: 'scheme' };
  // Network and device paths: never asked for (a lookup of \\host\share reaches out by itself).
  if (/^[\\/]{2}/.test(s)) return { refused: 'scheme' };
  const abs = path.resolve(cwd, s);
  if (/^[\\/]{2}/.test(abs)) return { refused: 'scheme' };
  return { path: abs, plain: s };
}

/** Readings of a picture that was established to be the chat's: the very file, for thumbs.ts. */
export type PictureFile = ThumbFile;

/**
 * The file `src` names for a widget in a chat at `cwd`, checked by the rules above, or why not. `shares`:
 * the chat's finished share steps (for a file handed over from outside the folder).
 */
export async function pictureFile(cwd: string, src: unknown, shares: () => Promise<TimelineItem[]> = async () => []): Promise<PictureFile | { refused: PictureRefusal }> {
  const target = pictureTarget(src, cwd);
  if ('refused' in target) return target;
  // An agent writes `renders/a%20b.png` as often as the plain name: one more try decoded.
  const names = [target.path];
  if (/%[0-9a-f]{2}/i.test(target.plain)) {
    try {
      names.push(path.resolve(cwd, decodeURIComponent(target.plain)));
    } catch {
      /* not encoded after all */
    }
  }
  let last: PictureRefusal = 'missing';
  for (const name of names) {
    if (thumbKind(name) !== 'image') {
      last = 'kind';
      continue;
    }
    const got = await inFolder(cwd, name);
    if (!('refused' in got)) return got;
    last = got.refused;
    if (got.refused === 'outside') {
      const handed = await handedFile(cwd, name, await shares());
      if (handed) return handed;
    }
  }
  return { refused: last };
}

/** A picture in the chat's folder, as it is named there: nothing followed below the folder, established on the handle. */
async function inFolder(cwd: string, abs: string): Promise<PictureFile | { refused: PictureRefusal }> {
  const base = path.resolve(cwd);
  if (!within(base, abs) || abs.toLowerCase() === base.toLowerCase()) return { refused: 'outside' };
  const folder = await folderNow(cwd);
  if (typeof folder !== 'object') return { refused: 'folder' };
  const named = path.join(folder.real, path.relative(base, abs));
  let got: Awaited<ReturnType<typeof openOwnFile>>;
  try {
    got = await openOwnFile(named, folder);
  } catch {
    return { refused: 'missing' };
  }
  if (got === 'outside') return { refused: 'outside' };
  if (got === 'link') return { refused: 'link' };
  if (!got) return { refused: 'missing' };
  try {
    if (!got.inside) return { refused: 'outside' };
    const st = await got.fh.stat();
    if (!st.isFile()) return { refused: 'missing' };
    if (st.size > PICTURE.fileMax) return { refused: 'big' };
    return { path: named, size: st.size, mtimeMs: st.mtimeMs, dev: st.dev, fileId: got.st.ino.toString() };
  } finally {
    await got.fh.close().catch(() => {});
  }
}

/** A file a finished share step of the chat handed over from outside its folder, where the person allowed that share. */
async function handedFile(cwd: string, abs: string, items: TimelineItem[]): Promise<PictureFile | null> {
  let real: string;
  try {
    real = await realpath(abs);
  } catch {
    return null;
  }
  const same = (a: string, b: string) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
  for (const item of items) {
    if (item.type !== 'tool' || item.kind !== 'share' || item.status !== 'done' || !Array.isArray(item.handed)) continue;
    for (let i = 0; i < item.handed.length; i++) {
      const h = item.handed[i];
      if (!h?.granted || !same(h.path, real)) continue;
      try {
        const file = currentFile({ session: { cwd } as SessionMeta, items: [item] }, item.id, i);
        if (file.size > PICTURE.fileMax) return null;
        return file;
      } catch {
        return null;
      }
    }
  }
  return null;
}

/** Whether a widget's `<img src>` names a picture file by its path (the phone counts these as the widget's pictures). */
export function isPicturePath(src: string): boolean {
  const t = pictureTarget(src, path.resolve('/'));
  return !('refused' in t) && thumbKind(t.path) === 'image';
}

const services = new WeakMap<App, Thumbs>();

/** A picture a widget of chat `sessionId` points at by `src`, `size` wide: a data URL, or null (the desktop's `widget.picture`, the phone's `phone.image`). */
export async function widgetPictureData(app: App, sessionId: string, src: unknown, size: unknown): Promise<string | null> {
  const thumbs = services.get(app);
  if (!thumbs) return null;
  let cwd: string;
  try {
    cwd = app.runtime(sessionId).meta.cwd;
  } catch {
    return null;
  }
  if (!cwd) return null;
  const shares = async () => {
    const rt = app.sessions.get(sessionId);
    const ids = (rt?.items ?? []).filter((i) => i.type === 'tool' && i.kind === 'share' && i.status === 'done' && Array.isArray(i.handed) && i.handed.some((h) => h?.granted)).map((i) => i.id);
    const out: TimelineItem[] = [];
    for (const itemId of ids.slice(-50)) {
      try {
        out.push((await app.call('session.item', { sessionId, itemId })).item);
      } catch {
        /* gone */
      }
    }
    return out;
  };
  const file = await pictureFile(cwd, src, shares);
  if ('refused' in file) return null;
  const data = await thumbs.thumb(file, thumbSize(size, true));
  return data && /^data:image\/(png|jpeg|gif|webp);base64,/.test(data) ? data : null;
}

/** `widget.picture`: a picture a widget of the chat points at, scaled to `size` wide; null when it may not or cannot be shown. */
export function registerWidgetPictures(app: App, thumbs: Thumbs) {
  services.set(app, thumbs);
  app.register('widget.picture', async (p) => ({ data: await widgetPictureData(app, String(p?.sessionId ?? ''), p?.src, p?.size) }));
}
