/**
 * Paths against the chat's own folder, for what a permission sheet says (review r04 #1: a sheet must say
 * where a request reaches, whole). A path is shortened only by dropping the chat's folder from its start,
 * and only when it provably lies inside it:
 * - a `.` or `..` segment, or an empty one past the start, is never inside (`src\..\..\Startup` is not);
 * - a root that is a drive (`C:\`), the file system's root (`/`) or a share's server alone shortens nothing;
 * - Windows paths (a drive or a `\\server\share` root) compare case-insensitively with either slash,
 *   every other path exactly, by `/` alone.
 */

/** A path on Windows: a drive letter or a UNC share. */
export const isWindowsPath = (p: string) => /^[a-zA-Z]:([\\/]|$)/.test(p) || /^[\\/]{2}[^\\/]/.test(p);

/** A path that does not depend on a working folder. */
export const isAbsolutePath = (p: string) => isWindowsPath(p) || p.startsWith('/');

const split = (p: string, win: boolean) => p.split(win ? /[\\/]/ : '/');

/** `.`, `..`, or an empty segment past the root: a path that may not say what it reaches as written. */
const odd = (parts: string[], from: number) => parts.slice(from).some((s, i, all) => s === '.' || s === '..' || (s === '' && i < all.length - 1));

/** How many leading segments are the root's own (a drive, the leading slash, a share's two slashes). */
function lead(parts: string[], win: boolean): number {
  if (win && parts[0] === '' && parts[1] === '') return 2;
  return parts[0] === '' || (win && /^[a-zA-Z]:$/.test(parts[0])) ? 1 : 0;
}

/** The root's segments, when it can stand for a folder a path is said from (else null). */
function rootParts(root: string, win: boolean): string[] | null {
  if (!root || !isAbsolutePath(root)) return null;
  const parts = split(root, win);
  while (parts.length > 1 && parts[parts.length - 1] === '') parts.pop();
  const at = lead(parts, win);
  if (odd(parts, at)) return null;
  const named = parts.slice(at).filter(Boolean).length;
  // A drive or `/` alone holds everything on it; a share needs its server and its name.
  return named >= (at === 2 ? 2 : 1) ? parts : null;
}

/** `path` from `root` on when it provably lies inside it, else whole. */
export function fromRoot(path: string, root: string): string {
  const win = isWindowsPath(root);
  const r = rootParts(root, win);
  if (!r || !path || win !== isWindowsPath(path)) return path;
  const parts = split(path, win);
  if (parts.length <= r.length || odd(parts, lead(parts, win))) return path;
  const same = win ? (a: string, b: string) => a.toLowerCase() === b.toLowerCase() : (a: string, b: string) => a === b;
  for (let i = 0; i < r.length; i++) if (!same(parts[i], r[i])) return path;
  // The text after the root as written (its own slashes).
  return parts.slice(r.length).every(Boolean) ? path.slice(parts.slice(0, r.length).join('/').length + 1) : path;
}

/**
 * Whether two paths name the same file: the same string, or the same segments once a relative one is read
 * from `root` (Windows paths compared as `fromRoot` does). Anything doubtful (a `.` or `..`, no usable root,
 * a relative path on both sides that differs) is not the same: then both are shown.
 */
export function sameFile(a: string, b: string, root: string): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  const win = isWindowsPath(a) || isWindowsPath(b) || isWindowsPath(root);
  const whole = (p: string): string[] | null => {
    if (isAbsolutePath(p)) {
      const parts = split(p, win);
      return odd(parts, lead(parts, win)) ? null : parts;
    }
    const r = rootParts(root, win);
    const rel = split(p, win);
    return r && !odd(rel, 0) && rel.every(Boolean) ? [...r, ...rel] : null;
  };
  const x = whole(a);
  const y = whole(b);
  if (!x || !y || x.length !== y.length) return false;
  return x.every((s, i) => (win ? s.toLowerCase() === y[i].toLowerCase() : s === y[i]));
}
