import { useEffect, useReducer, useState } from 'react';
import { LogoMark } from '@/art/Logo';
import { Spinner } from '@/ui';
import { conn } from '../../mobile/src/lib/conn';
import { IdentityError } from '../../mobile/src/lib/secure';
import { deviceNoun, reachNext, reachOf, unreachableWords, type ReachInput } from '../../mobile/src/web/reach';
import { bridge } from './bridge-web';

const IDENTITY = new IdentityError().message;

/** What the model reads now (mobile/src/web/reach.ts). */
function input(): ReachInput {
  return {
    conn: conn.state,
    error: conn.error,
    linked: bridge.status === 'open',
    everLinked: bridge.everLinked,
    downSince: bridge.downSince,
    failedAt: bridge.failedAt,
    identity: IDENTITY,
    now: Date.now(),
  };
}

/**
 * How this browser stands with its computer, when the person must know (web access, the desktop's interface
 * in a browser). Before the first link the launch shows; when no link comes within seconds, or a link stays
 * lost, the page says "Can't reach your computer" with Try again, over the launch (a start) or in place of the
 * quiet "Reconnecting" line (a link lost). Attempts go on behind it by themselves, and it goes the moment the
 * computer answers. A refusal leaves for the pairing screen (bridge-web.ts). Never a loader that waits for ever.
 */
export function Reach() {
  const [, tick] = useReducer((n: number) => n + 1, 0);
  const [trying, setTrying] = useState(false);
  useEffect(() => {
    const offs = [bridge.onReach(tick), bridge.onStatus(tick), conn.onState(tick)];
    return () => offs.forEach((off) => off());
  }, []);
  const now = input();
  const reach = reachOf(now);
  // The next threshold by the clock alone (the start's quiet, the open's limit, a link lost long enough).
  const next = reachNext(now);
  useEffect(() => {
    if (next === undefined) return;
    const t = window.setTimeout(tick, Math.max(0, next - Date.now()) + 20);
    return () => clearTimeout(t);
  }, [next]);
  // A press shows its attempt for as long as the connection tries (at least a moment), then the card again.
  useEffect(() => {
    if (!trying) return;
    const t = window.setTimeout(() => setTrying(false), 1500);
    return () => clearTimeout(t);
  }, [trying]);
  const kind = reach.kind === 'unreachable' ? (bridge.everLinked ? 'lost' : 'start') : reach.kind;
  useEffect(() => {
    const root = document.documentElement;
    if (kind === 'none') delete root.dataset.reach;
    else root.dataset.reach = kind;
  }, [kind]);
  if (reach.kind !== 'unreachable') return null;

  const noun = deviceNoun(navigator.userAgent, navigator.maxTouchPoints);
  const words = unreachableWords(reach.why, location.host, noun);
  const busy = trying;
  const again = (
    <button
      type="button"
      className={kind === 'start' ? 'btn btn-primary' : 'btn btn-sm'}
      disabled={busy}
      onClick={() => {
        setTrying(true);
        bridge.retry();
      }}
    >
      {busy ? <Spinner size={13} /> : null}
      {busy ? 'Trying' : 'Try again'}
    </button>
  );
  const pair = reach.why === 'other' && (
    <button type="button" className={kind === 'start' ? 'btn' : 'btn btn-sm btn-ghost'} onClick={() => bridge.pairAgain()}>
      Pair again
    </button>
  );

  if (kind === 'lost')
    return (
      <div className="reach-lost glass-rim" role="alert">
        <span className="reach-lost-words">
          <span className="reach-lost-title">{words.title}</span>
        </span>
        {pair}
        {again}
      </div>
    );
  return (
    <div className="reach" role="alert">
      <div className="reach-main">
        <LogoMark size={44} cells />
        <h1 className="reach-title h3">{words.title}</h1>
        <p className="reach-sub">{words.sub}</p>
        <div className="reach-acts">
          {pair}
          {again}
        </div>
      </div>
    </div>
  );
}
