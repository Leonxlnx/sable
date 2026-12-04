/**
 * How a paired browser stands with its computer (mobile/src/web/reach.ts), one model for the desktop's
 * interface in a browser (src/web/Reach.tsx) and the pairing screen (mobile/src/web/WebPair.tsx). The owner's
 * iPad over Tailscale "loaded for ever" (4 Dec): every path ends within seconds in a state a person can act on.
 */
import { describe, expect, it } from 'vitest';
import { WEB_PAIRING_UNKNOWN, WEB_REMOVED } from '../shared/protocol';
import { DOWN_MS, OPEN_MS, QUIET_MS, deviceNoun, pairWhyOf, pairWords, reachNext, reachOf, unreachableWords, type ReachInput } from '../mobile/src/web/reach';
import { IdentityError } from '../mobile/src/lib/secure';

const IDENTITY = new IdentityError().message;
const at = (o: Partial<ReachInput> & { now: number }): ReachInput => ({ conn: 'connecting', linked: false, everLinked: false, downSince: 0, identity: IDENTITY, ...o });
const IPAD_SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';

describe('the reach model', () => {
  it('(a) a stored pairing the computer does not know: the pairing screen, "pair again", at once', () => {
    expect(reachOf(at({ conn: 'denied', error: WEB_PAIRING_UNKNOWN, now: 300 }))).toEqual({ kind: 'pair', why: 'unknown' });
    // An older desktop's words for the same (a phone's): the same screen.
    expect(reachOf(at({ conn: 'denied', error: 'This phone is not paired with this computer', now: 300 }))).toEqual({ kind: 'pair', why: 'unknown' });
    expect(reachOf(at({ conn: 'denied', error: WEB_REMOVED, now: 300 }))).toEqual({ kind: 'pair', why: 'removed' });
  });

  it('(b) nothing kept on this origin: the pairing screen', () => {
    expect(reachOf(at({ conn: 'unpaired', now: 0 }))).toEqual({ kind: 'pair', why: 'none' });
  });

  it('(c, e) a socket refused or silent at the start: quiet for the launch, then "Can’t reach" within seconds', () => {
    // Refused at once (403, closed): a retry follows by itself, so the first failure is not said before the quiet ends.
    expect(reachOf(at({ conn: 'offline', failedAt: 400, now: 400 }))).toEqual({ kind: 'none' });
    expect(reachOf(at({ conn: 'offline', failedAt: 400, now: QUIET_MS }))).toEqual({ kind: 'unreachable', why: 'silent' });
    // A socket that opened and says nothing (no welcome, no hello): said by the open's limit whatever the attempt does.
    expect(reachOf(at({ conn: 'connecting', now: OPEN_MS - 1 }))).toEqual({ kind: 'none' });
    expect(reachOf(at({ conn: 'connecting', now: OPEN_MS }))).toEqual({ kind: 'unreachable', why: 'silent' });
    // The connection is open but this page's own first call never answered.
    expect(reachOf(at({ conn: 'open', linked: false, now: OPEN_MS }))).toEqual({ kind: 'unreachable', why: 'silent' });
    // The computer answers meanwhile: gone at once.
    expect(reachOf(at({ conn: 'open', linked: true, everLinked: true, now: OPEN_MS + 5 }))).toEqual({ kind: 'none' });
  });

  it('(d) a handshake that fails as another computer: said as such, never a refusal', () => {
    expect(reachOf(at({ conn: 'offline', error: IDENTITY, failedAt: 100, now: QUIET_MS }))).toEqual({ kind: 'unreachable', why: 'other' });
    expect(reachOf(at({ conn: 'offline', error: IDENTITY, failedAt: 100, everLinked: true, downSince: 0, now: 50 }))).toEqual({ kind: 'unreachable', why: 'other' });
  });

  it('(f) the computer restarted while the page was open: "Reconnecting", then "Can’t reach" with Try again', () => {
    const lost = { everLinked: true, downSince: 10_000 };
    expect(reachOf(at({ ...lost, conn: 'offline', failedAt: 10_100, now: 10_000 + DOWN_MS - 1 }))).toEqual({ kind: 'reconnecting' });
    expect(reachOf(at({ ...lost, conn: 'offline', failedAt: 10_100, now: 10_000 + DOWN_MS }))).toEqual({ kind: 'unreachable', why: 'silent' });
    // Back, but the restart dropped this browser's pairing: the pairing screen.
    expect(reachOf(at({ ...lost, conn: 'denied', error: WEB_PAIRING_UNKNOWN, now: 30_000 }))).toEqual({ kind: 'pair', why: 'unknown' });
  });

  it('wakes for the next threshold only, and never while linked or refused', () => {
    expect(reachNext(at({ now: 100 }))).toBe(QUIET_MS);
    expect(reachNext(at({ now: QUIET_MS + 1 }))).toBe(OPEN_MS);
    expect(reachNext(at({ now: OPEN_MS + 1 }))).toBeUndefined();
    expect(reachNext(at({ everLinked: true, downSince: 1000, now: 1500 }))).toBe(1000 + DOWN_MS);
    expect(reachNext(at({ linked: true, everLinked: true, now: 5 }))).toBeUndefined();
    expect(reachNext(at({ conn: 'denied', now: 5 }))).toBeUndefined();
  });
});

describe('the words', () => {
  it('calls an iPad an iPad (its Safari says Macintosh, with a touch screen), anything else a browser', () => {
    expect(deviceNoun(IPAD_SAFARI, 5)).toBe('iPad');
    expect(deviceNoun(IPAD_SAFARI, 0)).toBe('browser');
    expect(deviceNoun('Mozilla/5.0 (Linux; Android 14; SM-X710) Chrome/131.0 Safari/537.36', 5)).toBe('tablet');
    expect(deviceNoun('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0 Safari/537.36')).toBe('browser');
  });

  it('says why the pairing screen shows, and what to do at the computer', () => {
    expect(pairWords('unknown', 'iPad')).toEqual({ title: 'Pair this iPad again', lead: 'Your computer no longer knows this iPad.', how: 'scan' });
    expect(pairWords('removed', 'iPad')).toEqual({ title: 'This iPad was removed on the desktop.', how: 'link' });
    expect(pairWords('none', 'browser').title).toBe('Pair this browser with your computer');
    expect(pairWords('other', 'iPad').title).toBe('Pair this iPad again');
    for (const why of ['unknown', 'removed', 'other', 'none'] as const) {
      const w = pairWords(why, 'iPad');
      expect(`${w.title} ${w.lead ?? ''}`).not.toMatch(/!|—|loading/i);
    }
  });

  it('names Tailscale only over Tailscale', () => {
    expect(unreachableWords('silent', 'desk.example-tail.ts.net', 'iPad')).toEqual({ title: 'Can’t reach your computer', sub: 'Check that Sable is running there and that Tailscale is on, on the computer and on this iPad.' });
    expect(unreachableWords('silent', '10.0.0.7:47830', 'iPad').sub).toBe('Check that Sable is running there and that this iPad is on the same network.');
    expect(unreachableWords('other', 'desk.example-tail.ts.net', 'iPad').title).toBe('This is not your computer');
  });

  it('reads the reason the desktop’s interface hands over, and nothing else', () => {
    expect(pairWhyOf('?phone=unknown')).toBe('unknown');
    expect(pairWhyOf('?phone=removed')).toBe('removed');
    expect(pairWhyOf('?phone=other')).toBe('other');
    expect(pairWhyOf('?phone')).toBeUndefined();
    expect(pairWhyOf('?phone=<b>')).toBeUndefined();
    expect(pairWhyOf('')).toBeUndefined();
  });
});
