/**
 * Files on this machine reached from a chat: a link in an answer, a Preview under it, a download in
 * the Browser tab. Pure, one set of rules for the bridge (`fs.open`), the shell (downloads) and the
 * window (links, Preview).
 *
 * - A file that would run as a program when the system opens it (`runsAsProgram`) is never opened by
 *   a link or after a download: its folder is shown instead.
 * - A download keeps its own name, made safe for a folder (`safeFileName`), with a number added when
 *   the name is taken (`freeName`): "photos.zip", "photos (1).zip".
 * - Preview is for pages (`isPageUrl`): never for a zip, a program, a picture or another file to download.
 */

/**
 * A path written with a slash before its drive letter, as the Codex app writes a local file in a
 * Markdown link ("/D:/a b/c.mp4", also "\D:\a.mp4"): the drive's own path ("D:/a b/c.mp4"). Anything
 * else as it is, so it may be applied twice. One slash only: "//D:/x" is a network path's form and
 * stays one. On Windows a path of that form names nothing else ("D:\D:\…" is no place); a POSIX
 * bridge keeps it, where "/D:" could be a real folder.
 */
export function drivePath(p: string): string {
  return /^[\\/][A-Za-z]:(?:[\\/]|$)/.test(p) ? p.slice(1) : p;
}

/** Extensions the system runs (or hands to a script host) when such a file is opened. */
const PROGRAMS = new Set([
  'exe', 'com', 'bat', 'cmd', 'ps1', 'psm1', 'psd1', 'ps1xml', 'psc1', 'vbs', 'vbe', 'js', 'jse', 'wsf', 'wsh', 'wsc', 'ws',
  'msi', 'msp', 'mst', 'msix', 'msixbundle', 'appx', 'appxbundle', 'appinstaller', 'lnk', 'scr', 'pif', 'hta', 'cpl', 'reg',
  'jar', 'url', 'website', 'appref-ms', 'application', 'gadget', 'inf', 'scf', 'msc', 'settingcontent-ms', 'library-ms',
  'search-ms', 'diagcab', 'xll', 'dll', 'ocx', 'sys', 'drv', 'chm', 'iqy', 'slk', 'sh', 'bash', 'zsh', 'csh', 'ksh', 'fish',
  'command', 'tool', 'app', 'pkg', 'mpkg', 'workflow', 'scpt', 'scptd', 'applescript', 'run', 'bin', 'desktop', 'appimage',
  'deb', 'rpm', 'py', 'pyw', 'pl', 'rb',
]);

/** The name's last part, as the system reads it: Windows drops trailing dots and spaces ("a.exe." runs as a.exe). */
function baseName(name: string): string {
  const last = name.split(/[\\/]/).pop() ?? '';
  return last.replace(/[. ]+$/, '');
}

/**
 * Whether opening this file would run it as a program. A name with a stream (`a.txt:b.exe`) or no
 * readable name counts as one: when unsure, the folder is shown instead. A name that is only an
 * ending (".exe", ".cmd") is that kind of file to the system too.
 */
export function runsAsProgram(name: string): boolean {
  const base = baseName(name);
  if (!base || base.includes(':')) return true;
  const dot = base.lastIndexOf('.');
  if (dot < 0) return false;
  return PROGRAMS.has(base.slice(dot + 1).toLowerCase());
}

/** A device's name, with or without an ending, also with spaces before the dot ("con .txt" is the console too). */
const RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]) *(\..*)?$/i;

/** The last look at a name before it is used: no closing dot or space (Windows drops them: "a.exe." is a.exe), never empty, never a device. */
function finalName(name: string): string {
  let out = name.replace(/[. ]+$/, '');
  if (!out) out = 'download';
  if (RESERVED.test(out)) out = `_${out}`;
  return out;
}

/** A file name a page or a server gave, safe as a name in a folder: no folders, no characters Windows refuses, never empty or a device name. */
export function safeFileName(name: string): string {
  // Direction marks go too: "invoice‮gpj.exe" must not read as a .jpg.
  // eslint-disable-next-line no-control-regex
  let out = (name.split(/[\\/]/).pop() ?? '').replace(/[‪-‮⁦-⁩‎‏]/g, '').replace(/[\u0000-\u001f<>:"|?*\u007f]/g, '_').replace(/^[. ]+|[. ]+$/g, '');
  if (!out) out = 'download';
  if (RESERVED.test(out)) out = `_${out}`;
  if (out.length > 180) {
    const dot = out.lastIndexOf('.');
    const ext = dot > 0 && out.length - dot <= 16 ? out.slice(dot) : '';
    // The cut can end on a dot or a space, before the ending or as the name's own end.
    out = out.slice(0, 180 - ext.length).replace(/[. ]+$/, '') + ext;
  }
  return finalName(out);
}

/**
 * `name` where `taken(n)` says which names are used: the name itself, else "name (1).ext", "name (2).ext",
 * … up to `tries` numbers (each a look at the disk), then the time in place of the number.
 */
export function freeName(name: string, taken: (n: string) => boolean, tries = 10_000): string {
  const safe = safeFileName(name);
  if (!taken(safe)) return safe;
  // ".tar.gz" stays whole: "backup (1).tar.gz".
  const m = /^(.*?)((?:\.tar)?\.[^.]{1,12})?$/i.exec(safe)!;
  const stem = m[1] || safe;
  const ext = m[1] ? (m[2] ?? '') : '';
  for (let i = 1; i <= tries; i++) {
    const next = finalName(`${stem} (${i})${ext}`);
    if (!taken(next)) return next;
  }
  return finalName(`${stem} (${Date.now()})${ext}`);
}

/** Endings of an address that serve a page. */
const PAGES = new Set(['html', 'htm', 'xhtml', 'shtml', 'php', 'asp', 'aspx', 'jsp', 'cfm']);

/**
 * Whether a local address is a page worth a Preview: a path with no file ending ("/", "/docs",
 * "/app/") or a page's ending (.html, .php). A zip, a program, a picture, a video, a PDF or any other
 * file is something to download or look at, not a page to preview.
 */
export function isPageUrl(url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
  let last = u.pathname.split('/').pop() ?? '';
  try {
    last = decodeURIComponent(last);
  } catch {
    /* as written */
  }
  const dot = last.lastIndexOf('.');
  if (dot <= 0 || dot === last.length - 1) return true;
  return PAGES.has(last.slice(dot + 1).toLowerCase());
}

/**
 * Types the system may open for the person (`fs.open`): documents, pictures, sound and video, archives,
 * and text that opens in a viewer or editor. An allowlist: anything else (a program, a script whose
 * default app runs it, a disk image, a remote-desktop or sandbox file, a theme, a type not named here)
 * is shown in its folder instead of opened. Scripts and source (`SOURCE`: .ts, .tsx, .mjs and the
 * like) are never on it: what the system does with one is whatever is installed for it, which may
 * run it. They are read in the side panel or shown in their folder.
 */
const OPENS = new Set([
  'pdf', 'txt', 'md', 'markdown', 'rtf', 'csv', 'tsv', 'log', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'epub', 'pages', 'numbers', 'key',
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'tif', 'tiff', 'ico', 'heic', 'heif', 'svg', 'psd', 'ai', 'sketch', 'fig', 'xcf',
  'mp3', 'wav', 'ogg', 'oga', 'flac', 'm4a', 'aac', 'opus', 'mp4', 'm4v', 'mov', 'webm', 'mkv', 'avi', 'wmv',
  'zip', '7z', 'rar', 'tar', 'gz', 'tgz', 'bz2', 'xz', 'zst',
  'json', 'jsonc', 'yaml', 'yml', 'toml', 'xml', 'ini', 'cfg', 'conf', 'html', 'htm', 'css', 'scss', 'less',
  'c', 'h', 'cc', 'cpp', 'hpp', 'rs', 'go', 'java', 'kt', 'swift', 'cs', 'sql', 'graphql', 'proto', 'lock', 'diff', 'patch',
  'blend', 'fbx', 'stl', 'glb', 'gltf', 'obj',
]);

/** Scripts and source a runtime on this machine may run when the system opens them: preview or reveal only. */
const SOURCE = new Set(['ts', 'mts', 'cts', 'tsx', 'jsx', 'js', 'mjs', 'cjs', 'ps1', 'bat', 'cmd', 'vbs', 'py', 'sh', 'php', 'lua', 'tcl', 'awk', 'groovy', 'gradle', 'kts', 'swift', 'go', 'java', 'cs', 'csx', 'fsx', 'ipynb']);

/** Whether a file is a script or source (`SOURCE`). */
export function isSource(name: string): boolean {
  const base = baseName(name);
  const dot = base.lastIndexOf('.');
  return dot >= 0 && SOURCE.has(base.slice(dot + 1).toLowerCase());
}

/** Whether the system may open this file for the person (`OPENS`); a file with no name ending, a program, a script or source never is. */
export function opensWithSystem(name: string): boolean {
  if (runsAsProgram(name) || isSource(name)) return false;
  const base = baseName(name);
  const dot = base.lastIndexOf('.');
  return dot > 0 && OPENS.has(base.slice(dot + 1).toLowerCase());
}
