/** A word that reads as a file: an optional folder path, a name, and an extension that starts with a letter. */
const FILE_WORD = /(?:[A-Za-z]:[\\/]|\.{1,2}[\\/]|[\\/])?(?:[\w@+-][\w@.+-]*[\\/])*[\w@+-][\w@.+-]*\.[A-Za-z][A-Za-z0-9]{0,7}/g;
/** Common words with a dot that are never files here. */
const NOT_FILES = /^(?:e\.g|i\.e|etc|vs|a\.m|p\.m|node\.js|next\.js|vue\.js|react\.js|three\.js|d3\.js|chart\.js|socket\.io)$/i;
const DOMAIN = /^[\w-]+\.(com|org|net|io|dev|app|ai|co|so|sh)$/i;

/** File-like words in markdown text (not in URLs or code fences), at most `max`. */
export function fileCandidates(text: string, max = 40): string[] {
  const out = new Set<string>();
  const plain = text.replace(/```[\s\S]*?```/g, ' ').replace(/https?:\/\/\S+/g, ' ');
  for (const m of plain.matchAll(FILE_WORD)) {
    const w = m[0].replace(/\.+$/, '');
    if (!/\.[A-Za-z]/.test(w) || NOT_FILES.test(w) || DOMAIN.test(w)) continue;
    out.add(w);
    if (out.size >= max) break;
  }
  return [...out];
}

/**
 * The file a link's address names, as a path to look up in the chat's folder, or null when it is not
 * a file or folder on this machine (a web address, mail, an anchor, another scheme). A `file:` URL, an absolute
 * path ("D:\work\a.zip", "/home/x/a.zip") and a relative one ("a.zip", "./out/a.zip") all count; the
 * address is decoded ("%20"). Whether the file may be shown is the bridge's answer (`fs.resolve`:
 * only in the chat's folder).
 */
export function localTarget(href: string): string | null {
  let h = href.trim();
  if (!h || h.startsWith('#')) return null;
  const decode = (s: string) => {
    try {
      return decodeURIComponent(s);
    } catch {
      return s;
    }
  };
  if (/^file:/i.test(h)) {
    let u: URL;
    try {
      u = new URL(h);
    } catch {
      return null;
    }
    // A share on another machine (file://server/share) is not this machine's.
    if (u.host && u.host !== 'localhost') return null;
    h = decode(u.pathname).replace(/^\/([A-Za-z]:[\\/])/, '$1');
    return h || null;
  }
  // A drive letter is a path, not a scheme ("D:\a.zip", "D:/a.zip").
  if (/^[A-Za-z]:[\\/]/.test(h)) return decode(h);
  if (/^[a-z][a-z0-9+.-]*:/i.test(h) || h.startsWith('//')) return null;
  // A folder ("out/") counts too: the bridge says whether it is one of the chat's.
  const path = decode(h.replace(/[?#].*$/, ''));
  return path && !/^[.\\/]+$/.test(path) ? path : null;
}

/** The files markdown links in `text` point to (`[name](target)`), as `localTarget` reads them. */
export function linkTargets(text: string, max = 20): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(/\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)) {
    const t = localTarget(m[1]);
    if (t) out.add(t);
    if (out.size >= max) break;
  }
  return [...out];
}
