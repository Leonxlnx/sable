import { ScreenFootLight } from '@m/ui/ScreenLight';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useMemo, useState } from 'react';
import type { SessionMeta } from '@shared/protocol';
import { baseName } from '@desk/lib/format';
import { conn } from '@m/lib/conn';
import { appVersion, askNotifications, haptic, hapticsEnabled, isNative, noteStatus, notificationsAllowed, openNoteSettings, savePref, setHaptics, type NoteStatus } from '@m/lib/native';
import { homeFolder } from '@m/lib/race';
import { nav } from '@m/lib/nav';
import { veilFirst } from '@m/ui/screen-veil';
import { onScreenChange } from '@m/lib/screen';
import { setState, useStore } from '@m/lib/store';
import { AutoHeight } from '@m/ui/AutoHeight';
import { worksNow } from '@m/lib/chat-rules';
import { Icon } from '@m/ui/icons';
import { LogoMark, ProviderMark, Ring } from '@m/ui/marks';
import { SNAP } from '@m/ui/motion';
import { Sheet } from '@m/ui/Sheet';
import { mayCall, WEB } from '../web/allow';

/** A Tailscale address (100.64.0.0/10): reached over the tailnet, from anywhere. */
const tailnet = (ip?: string) => !!ip && /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(ip);

/**
 * The paired computer (how it is reached, and what to do when it is not), what this phone does
 * on its own (notifications, haptics), the chats' limits and archive, and forgetting the computer.
 */
export function Settings() {
  const desktop = useStore((s) => s.desktop);
  const state = useStore((s) => s.conn);
  const version = useStore((s) => s.version);
  const defaultProvider = useStore((s) => s.settings?.defaultProvider);
  const archivedCount = useStore((s) => Object.values(s.sessions).filter((x) => x.archived).length);
  const notify = useStore((s) => s.notify);
  const [allowed, setAllowed] = useState<boolean | null>(null);
  // Android 16: whether the working notification may show live (a chip, and the island where the system has one).
  const [status, setStatus] = useState<NoteStatus | null>(null);
  const [haptics, setHapticsOn] = useState(hapticsEnabled);
  const [mine, setMine] = useState<string>();
  const [confirm, setConfirm] = useState(false);
  const [archive, setArchive] = useState(false);
  const p = conn.pairing;
  const name = desktop ?? p?.desktop ?? 'Desktop';

  useEffect(() => {
    const read = () => {
      void notificationsAllowed().then(setAllowed);
      void noteStatus().then(setStatus);
    };
    read();
    void appVersion().then(setMine);
    // Back from Android's settings: read again.
    return onScreenChange((on) => on && read());
  }, []);

  const toggleNotify = async () => {
    haptic('select');
    const next = !(notify && allowed);
    if (next && !allowed) {
      const ok = await askNotifications();
      setAllowed(ok);
      if (!ok) {
        setState({ toast: { text: 'Notifications are off for Sable in Android settings', level: 'info', at: Date.now() } });
        return;
      }
    }
    setState({ notify: next });
    savePref('notify', next);
  };

  const toggleHaptics = () => {
    const next = !haptics;
    setHaptics(next);
    setHapticsOn(next);
    haptic('select');
  };

  return (
    <div className="screen settings">
      <ScreenFootLight />
      <header className="sub-head">
        <button type="button" className="icon-btn back-btn" aria-label="Back" onClick={() => (haptic('tap'), veilFirst(() => nav.pop()))}>
          <Icon name="back" size={22} />
        </button>
        <span className="sub-head-title">Settings</span>
        <span className="icon-btn-spacer" />
      </header>
      <div className="settings-scroll" data-head-scroller>

        <Computer name={name} state={state} />

        {/* Paired before the secure channel: it still works, plain; pairing again makes it secure (and installs possible). */}
        {p && !conn.pairedSecurely && (
          <div className="group-card set-secure">
            <button type="button" className="set-row" onClick={() => (haptic('tap'), setState({ repairing: true }))}>
              <Icon name="shield" size={20} />
              <span className="set-label">Pair again for a secure connection</span>
              <Icon name="next" size={16} className="set-chev" />
            </button>
          </div>
        )}

        {/* 2.37: one header system: none. Each card is its rows' own (their icons and words say what they are);
            a heading over some cards and not others read as two systems. */}
        {isNative && (
          <>
            <div className="group-card set-group">
              <button type="button" className="set-row switch-row" role="switch" disabled={notify === undefined || allowed === null} aria-checked={!!notify && !!allowed} onClick={() => void toggleNotify()}>
                <Icon name="bell" size={20} />
                <span className="set-label">Notifications</span>
                <span className="switch" data-on={(notify && !!allowed) || undefined}>
                  <i />
                </span>
              </button>
              {status && status.sdk >= 36 && notify && !!allowed && (
                <button type="button" className="set-row" onClick={() => (haptic('tap'), openNoteSettings(true))}>
                  <Icon name="bolt" size={20} />
                  <span className="set-label">Live updates</span>
                  <span className="set-val">{status.live === false ? 'Off' : 'On'}</span>
                  <Icon name="next" size={16} className="set-chev" />
                </button>
              )}
              <button type="button" className="set-row switch-row" role="switch" aria-checked={haptics} onClick={toggleHaptics}>
                <Icon name="vibrate" size={20} />
                <span className="set-label">Haptics</span>
                <span className="switch" data-on={haptics || undefined}>
                  <i />
                </span>
              </button>
            </div>
          </>
        )}

        {/* Accounts, limits and the archive's Restore never reach a browser (web/allow.ts): the section is the phone's. */}
        {!WEB && (
        <>
        <div className="group-card set-first">
          {/* A browser is told no accounts and may not read limits (web/allow.ts): those stay on the desktop. */}
          {mayCall('session.switchAccount') && (
            <button type="button" className="set-row" onClick={() => (haptic('tap'), nav.push({ name: 'accounts' }))}>
              <Icon name="user" size={20} />
              <span className="set-label">Accounts</span>
              <Icon name="next" size={16} className="set-chev" />
            </button>
          )}
          {mayCall('provider.limits') && (
            <button type="button" className="set-row" onClick={() => (haptic('tap'), nav.push({ name: 'limits' }))}>
              <Icon name="gauge" size={20} />
              <span className="set-label">Limits</span>
              <Icon name="next" size={16} className="set-chev" />
            </button>
          )}
          {/* 2.36: one card (a heading over a single row said nothing) */}
          <button type="button" className="set-row" onClick={() => (haptic('tap'), setArchive(true))}>
            <Icon name="archive" size={20} />
            <span className="set-label">Archived</span>
            {archivedCount > 0 && <span className="set-val num">{archivedCount}</span>}
            <Icon name="next" size={16} className="set-chev" />
          </button>
        </div>
        </>
        )}

        <div className="group-card set-group">
          <div className="set-row">
            <LogoMark size={20} className="set-mark" />
            <span className="set-label">Sable on {name}</span>
            <span className="set-val num">{version ?? <span className="skel set-skel" />}</span>
          </div>
          {mine && (
            <div className="set-row">
              <Icon name="phone" size={20} />
              <span className="set-label">This app</span>
              <span className="set-val num">{mine}</span>
            </div>
          )}
        </div>

        {/* The one row that takes something away: a plain row at the page's foot with air above it, in the red
            that means it, and it asks first (2.37: no card of its own; a card made it a peer of the others). */}
        <div className="set-danger">
          <button type="button" className="set-row" onClick={() => (haptic('tap'), setConfirm(true))}>
            <Icon name="unlink" size={20} />
            <span className="set-label">Forget this computer</span>
          </button>
        </div>
      </div>

      <Sheet open={confirm} onClose={() => setConfirm(false)} label="Forget this computer">
        <div className="confirm">
          <h2 className="confirm-title">Forget {name}?</h2>
          <p className="confirm-sub">
            {WEB
              ? 'Its chats go from this browser. To use it again, pair it from Settings › Phone › Web access on the computer.'
              : 'Its chats, drafts and the files downloaded from it go from this phone. To use it again, scan its code in Settings › Phone.'}
          </p>
          <button
            type="button"
            className="btn btn-lg btn-block btn-danger"
            onClick={() => {
              haptic('warning');
              setConfirm(false);
              // The token gone from the phone first; when it cannot be, it says so and nothing is forgotten.
              void conn.forget().then(() => nav.reset()).catch((err: Error) => setState({ toast: { text: err.message, level: 'error', at: Date.now() } }));
            }}
          >
            Forget
          </button>
          <button type="button" className="btn btn-lg btn-block btn-ghost" onClick={() => setConfirm(false)}>
            Cancel
          </button>
        </div>
      </Sheet>
      <ArchiveSheet open={archive} onClose={() => setArchive(false)} />
    </div>
  );
}

/**
 * The paired computer: a window onto its field, its name, and one line under it that says how it
 * is reached, or what to do when it is not (try again, pair again). The card keeps its height in
 * every state; only that line and the state pill change, crossfading in place.
 */
function Computer({ name, state }: { name: string; state: string }) {
  const listed = useStore((s) => !!s.fresh);
  const error = useStore((s) => s.connError);
  const p = conn.pairing;
  const host = p?.lastHost ?? p?.hosts[0];
  const word = state === 'open' ? 'Connected' : state === 'connecting' ? (listed ? 'Reconnecting' : 'Connecting') : state === 'denied' ? 'Not allowed' : 'Offline';
  const lineKey = state === 'offline' ? 'offline' : state === 'denied' ? 'denied' : 'addr';
  return (
    <section className="computer" data-state={state}>
      <div className="computer-top">
        <span className="computer-glyph">
          <Icon name="desktop" size={22} />
        </span>
        <AnimatePresence mode={import.meta.env.SABLE_WEB ? "sync" : "popLayout"} initial={false}>
          <motion.span key={word} className="computer-state" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={SNAP}>
            {state === 'connecting' ? <Ring size={11} /> : <i className="conn-dot" />}
            {word}
          </motion.span>
        </AnimatePresence>
      </div>
      <div className="computer-name">{name}</div>
      <div className="computer-line">
        <AnimatePresence mode={import.meta.env.SABLE_WEB ? "sync" : "popLayout"} initial={false}>
          <motion.div key={lineKey} className="computer-line-in" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={SNAP}>
            {lineKey === 'addr' ? (
              <span className="computer-addr num">
                {host ? `${host}:${p?.port}` : ''}
                {tailnet(host) && <span className="computer-via"> · Tailscale</span>}
              </span>
            ) : lineKey === 'offline' ? (
              <>
                <span className="computer-addr">Not reachable</span>
                <button type="button" className="computer-act" onClick={() => (haptic('tap'), conn.wake())}>
                  Try again
                </button>
              </>
            ) : (
              <>
                <span className="computer-addr">{error ?? 'Removed on the desktop'}</span>
                <button type="button" className="computer-act" onClick={() => (haptic('tap'), void conn.forget().then(() => nav.reset()).catch((err: Error) => setState({ toast: { text: err.message, level: 'error', at: Date.now() } })))}>
                  Pair again
                </button>
              </>
            )}
          </motion.div>
        </AnimatePresence>
      </div>
      {/* What it does now (2.35): the chats at work, what waits on you, and how many chats it holds. */}
      {state === 'open' && <ComputerNow />}
    </section>
  );
}

function ComputerNow() {
  const counts = useStore((s) => {
    let work = 0;
    let all = 0;
    for (const m of Object.values(s.sessions)) {
      if (m.archived) continue;
      all++;
      if (worksNow(m)) work++;
    }
    return `${work}|${s.pending.permissions.length + s.pending.questions.length}|${all}`;
  });
  const [work, wait, all] = counts.split('|').map(Number);
  // Each figure leads to what it counts (2.36): the chats at work and what waits to Now, the chats to home.
  return (
    <div className="computer-now">
      {(
        [
          [work, 'working', '', () => nav.push({ name: 'now' })],
          [wait, 'waiting', wait > 0 ? 'wait' : '', () => nav.push({ name: 'now' })],
          [all, all === 1 ? 'chat' : 'chats', '', () => nav.reset()],
        ] as const
      ).map(([n, word, tone, go]) => (
        <button key={word} type="button" className="computer-stat" data-tone={tone || undefined} aria-label={`${n} ${word}`} onClick={() => (haptic('tap'), veilFirst(go))}>
          <span className="computer-fig num">{n}</span>
          <span className="computer-word">{word}</span>
        </button>
      ))}
    </div>
  );
}

/** Chats archived on the desktop or here, newest first; Restore brings one back to home. */
function ArchiveSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const sessions = useStore((s) => s.sessions);
  const online = useStore((s) => s.conn === 'open');
  const [going, setGoing] = useState<Set<string>>(() => new Set());
  const list = useMemo(
    () =>
      Object.values(sessions)
        .filter((s) => s.archived)
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [sessions],
  );
  const restore = (s: SessionMeta) => {
    haptic('select');
    setGoing((g) => new Set(g).add(s.id));
    void conn
      .call('session.update', { sessionId: s.id, patch: { archived: false } })
      .catch((err) => setState({ toast: { text: (err as Error).message, level: 'error', at: Date.now() } }))
      .finally(() => setGoing((g) => ((g = new Set(g)), g.delete(s.id), g)));
  };
  return (
    <Sheet open={open} onClose={onClose} title="Archived">
      <AutoHeight>
        {list.length === 0 ? (
          <p className="lim-empty">No archived chats.</p>
        ) : (
          <ul className="arch">
            <AnimatePresence initial={false}>
              {list.map((s) => (
                <motion.li key={s.id} className="arch-row" initial={false} exit={{ opacity: 0, height: 0 }} transition={SNAP}>
                  <ProviderMark provider={s.provider} size={16} />
                  <span className="arch-text">
                    <span className="arch-title">{s.title || 'Untitled'}</span>
                    {!s.chat && <span className="arch-dir">{baseName(homeFolder(s))}</span>}
                  </span>
                  <button type="button" className="arch-go" disabled={!online || going.has(s.id)} onClick={() => restore(s)}>
                    Restore
                  </button>
                </motion.li>
              ))}
            </AnimatePresence>
          </ul>
        )}
      </AutoHeight>
    </Sheet>
  );
}
