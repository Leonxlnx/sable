/**
 * Sable's own address in every spelling. The app is served on a loopback host at one port; a page that
 * names that port on any other loopback spelling (localhost, 127.x, [::1], 0.0.0.0, a trailing dot,
 * an IPv4-mapped IPv6 address) reaches the same server, so the Browser tab treats it as the app itself
 * and never opens it. Pure: the desktop shell's guards, the window's Browser tab and the tests share it.
 */

/** A host name (as `URL.hostname` gives it, IPv6 in brackets) that reaches this machine's own loopback. */
export function isLoopbackHost(hostname: string): boolean {
  let h = hostname.toLowerCase();
  // "localhost." is the same name as "localhost" (a fully qualified name with its root).
  while (h.endsWith('.')) h = h.slice(0, -1);
  if (h === 'localhost' || h.endsWith('.localhost')) return true;
  // The URL parser has already turned 127.1, 0x7f.1 and 2130706433 into a dotted quad.
  const v4 = /^(\d{1,3})\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.exec(h);
  if (v4) return v4[1] === '127' || v4[1] === '0';
  if (h.startsWith('[') && h.endsWith(']')) {
    const a = h.slice(1, -1);
    if (a === '::1' || a === '::') return true;
    // IPv4-mapped (::ffff:7f00:1 is 127.0.0.1) and the old IPv4-compatible form (::7f00:1).
    const mapped = /^::(?:ffff:)?([0-9a-f]{1,4}):[0-9a-f]{1,4}$/.exec(a);
    if (mapped) {
      const first = parseInt(mapped[1], 16) >> 8;
      return first === 127 || first === 0;
    }
  }
  return false;
}

const DEFAULT_PORT: Record<string, string> = { 'http:': '80', 'ws:': '80', 'https:': '443', 'wss:': '443' };
const portOf = (u: URL) => u.port || DEFAULT_PORT[u.protocol] || '';

/**
 * `target` is the app itself: its exact origin, or any http(s) or ws(s) address on a loopback host at
 * the app's own port when the app itself is served on a loopback host (a socket to the bridge counts).
 */
export function isOwnAddress(target: string, appOrigin: string): boolean {
  if (!appOrigin) return false;
  let t: URL;
  let app: URL;
  try {
    t = new URL(target);
    app = new URL(appOrigin);
  } catch {
    return false;
  }
  if (!DEFAULT_PORT[t.protocol]) return false;
  if (t.origin === app.origin) return true;
  return isLoopbackHost(app.hostname) && isLoopbackHost(t.hostname) && portOf(t) === portOf(app);
}
