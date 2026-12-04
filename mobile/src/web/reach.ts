import { WEB_REMOVED } from '@shared/protocol';

/**
 * How a paired browser stands with its computer, in the few states a person can act on (web access). Pure:
 * one model for the desktop's interface in a browser (src/web/Reach.tsx) and the pairing screen's words
 * (web/WebPair.tsx). Every way the connection can fail ends here within seconds, never in a loader that
 * waits for ever (4 Dec: the owner's iPad over Tailscale "loads for ever"):
 * - `pair`: the computer said, signed, that it does not know this browser's pairing (`unknown`: dropped by a
 *   restart, revoked earlier, made by another Sable), that it removed it (`removed`), or nothing is kept
 *   (`none`). The pairing screen, with what to do at the computer.
 * - `unreachable`: no link within `OPEN_MS` (or a failed attempt after the quiet start, `QUIET_MS`), or a
 *   link lost for `DOWN_MS`: "Can't reach your computer" with Try again (`other`: something answered that
 *   is not the computer this browser was paired with). Attempts go on behind it by themselves.
 * - `reconnecting`: a link lost a moment ago (the desktop's own quiet line).
 * - `none`: linked, or the first seconds of a start (the launch shows).
 */
export type Reach =
  | { kind: 'none' }
  | { kind: 'reconnecting' }
  | { kind: 'unreachable'; why: 'silent' | 'other' }
  | { kind: 'pair'; why: PairWhy };

export type PairWhy = 'unknown' | 'removed' | 'other' | 'none';

export interface ReachInput {
  /** The sealed connection's state (mobile/src/lib/conn.ts). */
  conn: 'unpaired' | 'connecting' | 'open' | 'offline' | 'denied';
  /** Its words (a verified refusal's, or why the last attempt failed). */
  error?: string;
  /** The link is up: the connection is open and this page's own first call on it answered. */
  linked: boolean;
  /** It has been up once since the page started. */
  everLinked: boolean;
  /** Since when it has not been up (the page's start before the first link), page clock in ms. */
  downSince: number;
  /** When an attempt last failed since then (undefined: none yet). */
  failedAt?: number;
  /** The words of the connection's identity failure (secure.ts `IdentityError`), to tell that case apart. */
  identity?: string;
  now: number;
}

/** The start's quiet: the launch shows, and a first failed attempt is not said yet (a retry follows at once). */
export const QUIET_MS = 2_500;
/** A start with no link by then is said, whatever the attempts are doing (a socket that opened and says nothing). */
export const OPEN_MS = 9_000;
/** A link lost this long is said with Try again (before that, the quiet "Reconnecting" line). */
export const DOWN_MS = 8_000;

/** What a verified refusal means for the pairing screen. */
export function refusalWhy(error: string | undefined): PairWhy {
  return error === WEB_REMOVED ? 'removed' : 'unknown';
}

export function reachOf(s: ReachInput): Reach {
  if (s.conn === 'denied') return { kind: 'pair', why: refusalWhy(s.error) };
  if (s.conn === 'unpaired') return { kind: 'pair', why: 'none' };
  if (s.linked) return { kind: 'none' };
  const down = s.now - s.downSince;
  const other = !!s.identity && s.error === s.identity;
  if (s.everLinked) return down < DOWN_MS && !other ? { kind: 'reconnecting' } : { kind: 'unreachable', why: other ? 'other' : 'silent' };
  const said = down >= OPEN_MS || (s.failedAt !== undefined && down >= QUIET_MS);
  return said ? { kind: 'unreachable', why: other ? 'other' : 'silent' } : { kind: 'none' };
}

/** When the model may change by the clock alone (the next threshold after `now`), or undefined. */
export function reachNext(s: ReachInput): number | undefined {
  if (s.linked || s.conn === 'denied' || s.conn === 'unpaired') return undefined;
  const marks = s.everLinked ? [DOWN_MS] : [QUIET_MS, OPEN_MS];
  const at = marks.map((m) => s.downSince + m).find((t) => t > s.now);
  return at;
}

/** "iPad", "iPhone", "tablet", "phone" or "browser": what the pairing screen calls this browser ("Pair this iPad again"). */
export function deviceNoun(ua: string, touchPoints = 0): string {
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1)) return 'iPad';
  if (/iPhone|iPod/.test(ua)) return 'iPhone';
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? 'phone' : 'tablet';
  return 'browser';
}

/**
 * The pairing screen's two lines for why it shows. `how` names the step at the computer: `scan` (open Web
 * access there, Show pairing code, scan it or paste the link), `link` (a new pairing link from there).
 */
export function pairWords(why: PairWhy, noun: string): { title: string; lead?: string; how: 'scan' | 'link' } {
  if (why === 'unknown') return { title: `Pair this ${noun} again`, lead: `Your computer no longer knows this ${noun}.`, how: 'scan' };
  if (why === 'removed') return { title: `This ${noun} was removed on the desktop.`, how: 'link' };
  if (why === 'other') return { title: `Pair this ${noun} again`, lead: 'Something else answered at this address.', how: 'scan' };
  return { title: `Pair this ${noun} with your computer`, how: 'scan' };
}

/** "Can't reach your computer" and the line under it. Over Tailscale (a `.ts.net` address) it names Tailscale. */
export function unreachableWords(why: 'silent' | 'other', host: string, noun: string): { title: string; sub: string } {
  if (why === 'other') return { title: 'This is not your computer', sub: `Something else answered at this address. If Sable was set up again there, pair this ${noun} again.` };
  const tailnet = /\.ts\.net$/i.test(host);
  return {
    title: 'Can’t reach your computer',
    sub: tailnet ? `Check that Sable is running there and that Tailscale is on, on the computer and on this ${noun}.` : `Check that Sable is running there and that this ${noun} is on the same network.`,
  };
}

/** The reason the desktop's interface hands to the pairing screen (`/?phone=<why>`), read back there. */
export function pairWhyOf(search: string): PairWhy | undefined {
  const v = new URLSearchParams(search).get('phone');
  return v === 'unknown' || v === 'removed' || v === 'other' ? v : undefined;
}

