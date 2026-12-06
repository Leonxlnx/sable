import { animate } from 'motion';
import { AnimatePresence, motion, usePresence } from 'motion/react';
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { goBack, pushBack } from '@m/lib/back';
import { conn } from '@m/lib/conn';
import { clearNotification, forgetNotificationLines, haptic, inForeground, isNative, loadPref, notify, onAppState, onBackButton, onNoteAction, onPairLink, setLive, setShortcuts } from '@m/lib/native';
import { endNote, goneChats, lastNote, liveEnabled, waitChange, WaitingNotes, waitText, workEnded } from '@m/lib/notes';
import { limitWaitWords, limitWaits, waitsOnYou } from '@m/lib/chat-rules';
import { answerFromNote } from '@m/lib/note-answer';
import { epoch, still } from '@m/lib/epoch';
import { chatOf, nav, routeKey, useNav, type Route } from '@m/lib/nav';
import { takeOrigin } from '@m/lib/open';
import { pruneComments } from '@m/lib/comments';
import { takeSwap } from '@m/lib/race';
import { closeSessionData, getState, hasCachedHome, loadCachedHome, openSession, refresh, setState, subscribeStore, useStore, watchLive } from '@m/lib/store';
import '@m/lib/keyboard';
import { fieldBeat } from '@m/ui/Field';
import { Launch } from '@m/ui/Launch';
import { ProviderMark, StatusMark } from '@m/ui/marks';
import { reduced, SNAP, SPRING } from '@m/ui/motion';
import { veilChange, veilFirst } from '@m/ui/screen-veil';
import { ShareSheet } from './screens/ShareSheet';
import { watchWidget } from '@m/lib/widget';
import { Viewer } from '@m/ui/Viewer';
import { MessageMenu } from './screens/MessageMenu';
import { Home } from './screens/Home';
import { Pair } from './screens/Pair';
import { Settings } from './screens/Settings';
import { LimitsScreen } from './screens/Limits';
import { AccountsScreen } from './screens/Accounts';
import { NowScreen } from './screens/Now';
import { useSplit, WEB } from './web/allow';
import { Split } from './web/Split';
import { WebPair } from './web/WebPair';
import { Covered } from './ui/covered';

// The conversation (markdown, steps, composer) loads as its own chunk: home draws first, then it is fetched while idle.
const loadChat = () => import('./screens/Chat');
const Chat = lazy(() => loadChat().then((m) => ({ default: m.Chat })));
// A chat's changes and a file's diff: their own chunk, fetched after the chat's.
const loadChanges = () => import('./screens/Changes');
const ChangesScreen = lazy(() => loadChanges().then((m) => ({ default: m.ChangesScreen })));
const DiffScreen = lazy(() => loadChanges().then((m) => ({ default: m.DiffScreen })));

/** The agent's last note in a chat that just finished: from the conversation when the phone has it, else its newest page, read without marking it read. */
async function doneText(id: string): Promise<string | null> {
  const d = getState().data[id];
  if (d?.roots.length && !d.cached && !d.next) {
    const roots = d.roots.slice(-40).map((r) => d.items[r]).filter((x): x is NonNullable<typeof x> => !!x);
    const note = lastNote(roots);
    if (note) return note;
  }
  try {
    // `peek`: the desktop keeps the chat unread and streams nothing more for it (server/services/phone.ts).
    const page = await conn.call('phone.tail', { sessionId: id, limit: 12, peek: true });
    return lastNote(page.items);
  } catch {
    return null;
  }
}

/**
 * Notifies when a turn ends or starts waiting on you while the app is in the background, takes a
 * chat's notification away once it was read or answered on the desktop.
 */
function watchTurns() {
  let prev = getState().sessions;
  let prevPending = getState().pending;
  let seeded = getState().listAt !== undefined;
  let listAt = getState().listAt;
  // The limit card each chat's notification already said (its item id), so a card is said once.
  const limitSaid = new Map<string, string>();
  // The waiting notifications posted, with the prompts they described (lib/notes.ts).
  const waiting = new WaitingNotes();
  const sayWaiting = (id: string, quiet: boolean) => {
    const cur = getState().sessions[id];
    if (!cur) return;
    const w = waitText(cur, getState().pending);
    const deviceId = conn.pairing?.deviceId;
    waiting.posted(id, getState().pending);
    void notify(cur.title, w.text, id, 'waiting', w.ask && deviceId ? { ...w.ask, deviceId } : undefined, quiet);
  };
  return () => {
    const { sessions, pending } = getState();
    // A waiting chat's prompts changed (one of two answered on the desktop): its notification says what
    // still waits, silently, with its keys rebuilt from those prompts; it replaces the one in the shade.
    if (pending !== prevPending) {
      prevPending = pending;
      const e1 = epoch();
      const top = chatOf(nav.stack[nav.stack.length - 1]);
      for (const id of waiting.changed(sessions, pending)) {
        if (!still(e1) || !liveEnabled(getState())) continue;
        // On screen its notification was taken away (it is being read): nothing comes back for it.
        if (inForeground() && id === top) {
          waiting.forget(id);
          continue;
        }
        sayWaiting(id, true);
      }
    }
    if (sessions === prev) return;
    const previous = prev;
    prev = sessions;
    // A chat deleted on the desktop: its notification and what was kept for it go with it.
    for (const id of goneChats(previous, sessions)) {
      clearNotification(id);
      limitSaid.delete(id);
      waiting.forget(id);
    }
    // A whole new list on screen (a reconnect after time away): what changed meanwhile is not news (no
    // wave, no haptic); it seeds again. In the background it still is: the phone was following.
    if (getState().listAt !== listAt) {
      listAt = getState().listAt;
      if (inForeground()) seeded = false;
    }
    const e0 = epoch();
    const canNotify = () => still(e0) && !inForeground() && liveEnabled(getState());
    for (const s of Object.values(sessions)) {
      const prior = previous[s.id];
      if (!seeded || !prior || prior === s) continue;
      const was = prior.status;
      // Read on the desktop: its notification has been seen.
      if (prior.unread && !s.unread) {
        clearNotification(s.id);
        waiting.forget(s.id);
      }
      const ended = workEnded(prior, s);
      // Starts waiting on you: a prompt, or a limit card that owes a decision (desktop 0.2.53).
      const change = waitChange(prior, s, limitSaid.get(s.id));
      if (s.limitWait && limitWaits(s)) limitSaid.set(s.id, s.limitWait.id);
      else if (!s.limitWait) limitSaid.delete(s.id);
      const waits = change.starts;
      // Answered or decided on the desktop (the turn goes on, the card was decided): "Waiting" is no longer true.
      if (change.ends && (s.status === 'running' || s.status === 'starting' || (was !== 'awaiting' && !ended))) {
        clearNotification(s.id);
        waiting.forget(s.id);
      }
      if (ended && s.status === 'idle' && inForeground()) {
        // The ring closes on the composer of the chat on screen, or on home on that chat's row at the top (else on the new-chat bar).
        fieldBeat('done', [...document.querySelectorAll('.layer')].pop()?.querySelector('.composer') ?? document.querySelector(`.home [data-live="${CSS.escape(s.id)}"]`) ?? document.querySelector('.home-dock'));
        // Felt while the app is open: clearly for the chat on screen, a tick for one elsewhere.
        haptic(chatOf(nav.stack[nav.stack.length - 1]) === s.id ? 'success' : 'select');
      }
      if (ended && s.status === 'error' && inForeground()) {
        // A turn that failed: the light dips and comes back where it ended, and it is felt.
        fieldBeat('fail', [...document.querySelectorAll('.layer')].pop()?.querySelector('.composer') ?? document.querySelector(`.home [data-live="${CSS.escape(s.id)}"]`) ?? document.querySelector('.home-dock'));
        if (chatOf(nav.stack[nav.stack.length - 1]) === s.id) haptic('deny');
      }
      if (!waits && !ended) continue;
      if (waits && inForeground()) {
        // Waiting on you somewhere else than on screen: felt once, and said at the top when home is covered.
        const top = nav.stack[nav.stack.length - 1];
        // 2.21: felt on the chat itself too (its card rises in the foot), once.
        haptic('warning');
        if (chatOf(top) !== s.id && top) setState({ attention: { id: s.id, at: Date.now() } });
      }
      if (!canNotify()) continue;
      const id = s.id;
      if (waits) {
        // What it needs comes with its prompt, which may land a moment after the status.
        window.setTimeout(() => {
          const cur = getState().sessions[id];
          if (!cur || !waitsOnYou(cur) || !canNotify()) return;
          sayWaiting(id, false);
        }, 400);
      } else if (endNote(s) === 'waiting') {
        // A wake ended while the card is still owed: the card's words again, silent (said once already).
        waiting.posted(id, getState().pending);
        void notify(s.title, waitText(s, getState().pending).text, id, 'waiting', undefined, true);
      } else if (s.status === 'error') void notify(s.title, s.lastError?.trim() || 'Stopped with an error', id, 'failed');
      else
        void doneText(id).then((text) => {
          const cur = getState().sessions[id];
          if (!cur || cur.status !== 'idle' || !workEnded(prior, cur) || !canNotify()) return;
          void notify(cur.title, text ?? 'Done', id, 'done');
        });
    }
    seeded = getState().listAt !== undefined;
  };
}

/** The app icon's shortcuts follow the two chats with the latest activity (besides "New chat"). */
function watchShortcuts() {
  let prev = getState().sessions;
  let timer = 0;
  const sync = () => {
    timer = 0;
    // Forgotten meanwhile: no chat of that desktop goes back on the icon.
    if (getState().conn === 'unpaired') return setShortcuts([]);
    const recent = Object.values(getState().sessions)
      .filter((s) => !s.archived)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 2)
      .map((s) => ({ id: s.id, title: s.title }));
    setShortcuts(recent);
  };
  return () => {
    const { sessions, fresh, conn: state } = getState();
    // Forgotten: a sync still due goes (forgetDesktop clears the shortcuts themselves).
    if (state === 'unpaired') {
      clearTimeout(timer);
      timer = 0;
      prev = sessions;
      return;
    }
    if (sessions === prev || !fresh) return;
    prev = sessions;
    if (!timer) timer = window.setTimeout(sync, 4000);
  };
}

export function App() {
  const state = useStore((s) => s.conn);
  const error = useStore((s) => s.connError);
  const stack = useNav();
  // A browser 820 px wide or more: the tablet layout, the list beside the chat (web/Split.tsx). Never in the phone app.
  const split = useSplit();
  const [link, setLink] = useState<string | null>(null);
  // The list from the last run draws in the first frame (read synchronously); without one, nothing is drawn
  // until the saved pairing is read (a few ms), so no pairing screen flashes at a cold start.
  const [ready, setReady] = useState(() => {
    if (!hasCachedHome()) return false;
    loadCachedHome();
    nav.restore();
    return true;
  });
  // The launch plays once per start, over home (from the cache, or right after pairing).
  const [launch, setLaunch] = useState<'pending' | 'on' | 'done'>(() => (hasCachedHome() ? 'on' : 'pending'));
  const wasPairing = useRef(false);
  // The saved pairing has been read: only then does a link that opened the app start pairing (it may replace that pairing, and asks first).
  const [lookedUp, setLookedUp] = useState(false);

  useEffect(() => {
    let beat = 0;
    const offs = [
      conn.onOpen(() => {
        const open = nav.stack.filter((r) => r.name === 'chat').map((r) => (r as { id: string }).id);
        void refresh(open)
          .then(({ complete }) => {
            // Only a list read to its end says a chat is gone.
            if (!complete) return;
            nav.prune((id) => !!getState().sessions[id]);
            pruneComments((id) => !!getState().sessions[id]);
          })
          .catch(() => {});
      }),
      onAppState((active) => {
        clearInterval(beat);
        if (active) {
          forgetNotificationLines();
          const id = chatOf(nav.stack[nav.stack.length - 1]);
          if (id) clearNotification(id);
          conn.wake();
          // A chat opened while nobody looked was only peeked at (lib/store.ts openSession): read now, and followed.
          if (conn.state === 'open') for (const r of nav.stack) if (r.name === 'chat' && getState().data[r.id]?.cached) void openSession(r.id, undefined, true).catch(() => {});
        } else {
          conn.sleep();
          // Off screen the page runs only while a chat works (android/…/PageLife.java): once a minute the
          // connection is asked whether it still answers, so a socket that died silently is replaced and
          // the live cards never stand on a stale "Working".
          beat = window.setInterval(() => conn.check(), 60_000);
        }
      }),
      onBackButton(goBack),
      // Android's back: through the veil (ui/screen-veil.ts), the cover in the frame of the press.
      pushBack(() => (nav.stack.length ? (veilFirst(() => nav.pop()), true) : false)),
      onPairLink((url) => {
        // The app icon's shortcuts (a new chat, home's bar focused; one of the last chats) and the
        // notifications: a chat where it matters (`at=prompt`: the prompt waiting, its sheet opens by
        // itself; `at=turn`: the newest turn), the summary's home.
        const m = /^sable:\/\/(new|chat|home)(?:\/([^/?#]+))?(?:\?at=(\w+))?/i.exec(url);
        if (!m) return setLink(url);
        const what = m[1].toLowerCase();
        if (what === 'home') nav.reset();
        else if (what === 'new') {
          nav.reset();
          window.setTimeout(() => window.dispatchEvent(new Event('sable:newchat')), 350);
        } else if (m[2]) nav.chat(decodeURIComponent(m[2]), m[3] === 'turn' ? 'turn' : undefined);
      }),
      // Allow once or Deny pressed on a chat's notification: answered through the phone's own path.
      onNoteAction((a) => void answerFromNote(a)),
      // An erasure that could not finish (it goes on at the next start).
      conn.onNotice((text) => setState({ toast: { text, level: 'error', at: Date.now() } })),
    ];
    const stopWatch = subscribeStore(watchTurns());
    const stopLive = isNative ? watchLive(setLive) : undefined;
    void loadPref('notify', true).then((notify) => {
      if (getState().notify === undefined) setState({ notify });
    });
    const stopShortcuts = subscribeStore(watchShortcuts());
    // 2.22: the home-screen widget's figures (lib/widget.ts).
    const stopWidget = subscribeStore(watchWidget(getState));
    const idle = window.setTimeout(() => void loadChat().then(() => window.setTimeout(() => void loadChanges(), 800)), 400);
    // Back where it was: Android may have closed the app in the background.
    void conn.init().then(() => {
      // The list of chats as it was last time, at once; the desktop's answer replaces it.
      // While an erasure is unfinished the cache may still be the earlier computer's.
      if (conn.pairing && !conn.cleaning) loadCachedHome(), nav.restore();
      setReady(true);
      setLookedUp(true);
    });
    return () => {
      clearInterval(beat);
      offs.forEach((f) => f());
      stopWatch();
      stopLive?.();
      stopShortcuts();
      stopWidget();
      clearTimeout(idle);
    };
  }, []);

  // A chat on screen: its notification has been read.
  const topChat = chatOf(stack[stack.length - 1]);
  useEffect(() => {
    if (topChat && inForeground()) clearNotification(topChat);
  }, [topChat]);

  // Data for chats that are no longer on screen is dropped (the snapshot reloads it), once the screen
  // that showed it has left: dropped at once, the chat on its way out showed its skeleton for its last frames.
  useEffect(() => {
    const t = window.setTimeout(() => {
      const open = new Set(nav.stack.map(chatOf).filter(Boolean));
      for (const id of Object.keys(getState().data)) if (!open.has(id)) closeSessionData(id);
    }, 900);
    return () => clearTimeout(t);
  }, [stack]);

  const repairing = useStore((s) => !!s.repairing);
  // In a browser a removal shows the pairing screen at once: nothing of the conversations stays on screen.
  const unpaired = state === 'unpaired' || (state === 'denied' && (WEB || !getState().loaded));
  const pairing = unpaired || !!link || repairing;
  // Leaving the pairing screen for home: the launch plays from the pairing mark.
  useEffect(() => {
    if (pairing) wasPairing.current = true;
    else if (wasPairing.current && ready) {
      wasPairing.current = false;
      // A tablet or a computer just paired: it goes on in the desktop's own interface (web/desk-choice.ts).
      if (WEB) void import('./web/desk-choice').then((d) => d.wantsDesk(true).then((yes) => yes && location.replace(d.DESK_PATH)));
      setLaunch('on');
    } else if (ready && launch === 'pending') setLaunch('done');
  }, [pairing, ready, launch]);

  if (!ready) return <div className="app" />;
  const top = stack[stack.length - 1];

  if (pairing && WEB) {
    // A browser's own pairing screen (web/WebPair.tsx): the link it was opened with shows from its first frame (nothing is asked before Pair).
    return (
      <>
        <WebPair
          link={link}
          removed={state === 'denied'}
          onLinkUsed={() => {
            setLink(null);
            setState({ repairing: false });
          }}
          onLinkDone={() => setLink(null)}
        />
        <Toast />
      </>
    );
  }

  if (pairing) {
    return (
      <>
        <Pair
          link={lookedUp ? link : null}
          onLinkUsed={() => {
            setLink(null);
            setState({ repairing: false });
          }}
          // A link given up (Cancel, or not replacing the computer this phone has): it is used, the screen goes back to where it was.
          onLinkDone={() => setLink(null)}
          again={repairing && !unpaired}
          denied={state === 'denied' || conn.lookup === 'failed' || conn.lookup === 'damaged' ? error : undefined}
          // Paired already (pairing again, or a link that came in): Not now and Back go back to the chats.
          onCancel={
            !unpaired && (repairing || !!link)
              ? () => {
                  setLink(null);
                  setState({ repairing: false });
                }
              : undefined
          }
        />
        <Toast />
      </>
    );
  }

  const banner = state === 'denied' && (
    <div className="banner glass" role="alert">
      <span>{error ?? 'This phone is no longer allowed'}</span>
      <button type="button" className="btn btn-sm" onClick={() => void conn.forget().catch((err: Error) => setState({ toast: { text: err.message, level: 'error', at: Date.now() } }))}>
        Pair again
      </button>
    </div>
  );

  if (split) {
    return (
      <>
        <Split stack={stack}>
          <AnimatePresence>
            {stack.map((r, i) => (
              <Layer key={routeKey(r)} route={r} index={i} covered={i < stack.length - 1} split>
                <Screen route={r} />
              </Layer>
            ))}
          </AnimatePresence>
          {banner}
        </Split>
        {launch === 'on' && <Launch onDone={() => setLaunch('done')} />}
        <MessageMenu />
        <Viewer />
        <Toast />
      </>
    );
  }

  return (
    <>
      <div className="app">
        <Home under={!!top} />
        <AnimatePresence>
          {stack.map((r, i) => (
            <Layer key={routeKey(r)} route={r} index={i} covered={i < stack.length - 1}>
              <Screen route={r} />
            </Layer>
          ))}
        </AnimatePresence>
        <Attention top={top} />
        {banner}
      </div>
      {launch === 'on' && <Launch onDone={() => setLaunch('done')} />}
      <ShareSheet />
      <MessageMenu />
      <Viewer />
      <Toast />
    </>
  );
}

/** What a layer shows. */
function Screen({ route: r }: { route: Route }) {
  if (r.name === 'settings') return <Settings />;
  if (r.name === 'limits') return <LimitsScreen />;
  if (r.name === 'accounts') return <AccountsScreen />;
  if (r.name === 'now') return <NowScreen />;
  if (r.name === 'chat')
    return (
      <Suspense fallback={<div className="screen chat" />}>
        <Chat id={r.id} at={r.at} seq={r.seq} find={r.find} />
      </Suspense>
    );
  return (
    <Suspense fallback={<div className="screen changes" />}>
      {r.name === 'changes' ? <ChangesScreen id={r.id} items={r.items} lead={r.lead} /> : <DiffScreen id={r.id} path={r.path} items={r.items} />}
    </Suspense>
  );
}

/**
 * A screen over home. 2.22: it comes and goes through the dither veil, as the desktop changes its
 * view (ui/screen-veil.ts): the veil steps in over what is there (about 80 ms), the screen is shown
 * (or let go) under it, and it steps out (about 130 ms). Opacity on the veil's four small layers
 * only: nothing slides, nothing scales, nothing fights the veil. (2.21 grew a chat out of its row and
 * slid other screens: the page moved under its own content on every frame.) A race's rival still
 * comes in beside it, as columns.
 */
function Layer({ route, index, covered, split = false, children }: { route: Route; index: number; covered: boolean; split?: boolean; children: ReactNode }) {
  // The tablet layout's stage: one chat replaces another in place by a short cross-fade (the desktop's
  // view change, without its veil); what opens over a chat still slides in from the stage's edge.
  const swaps = split && route.name === 'chat';
  const ref = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const [present, safeToRemove] = usePresence();
  // Where a chat was opened from is no longer drawn: taken once so it is not left for a later opening.
  const origin = useRef<boolean>(false);
  if (!origin.current) {
    origin.current = true;
    if (route.name === 'chat') takeOrigin(route.id);
  }
  // A race's rival taking this chat's place: the two slide together, as columns side by side.
  const swapIn = useRef<1 | -1 | null | undefined>(undefined);
  if (swapIn.current === undefined) swapIn.current = route.name === 'chat' ? takeSwap(route.id, 'in') : null;

  useLayoutEffect(() => {
    const el = ref.current;
    const b = body.current;
    if (!el || !b) return;
    // The tablet layout's chat-for-chat swap (`swaps`, never in the phone app) is the same short fade.
    if (reduced() || swaps) {
      animate(el, { opacity: [0, 1] }, swaps ? { duration: 0.14, ease: 'easeOut' } : { duration: 0.14 });
      return;
    }
    // A race's rival: the two slide together, as columns side by side (the one lateral move kept).
    if (swapIn.current) {
      animate(el, { transform: [`translateX(${swapIn.current * 100}%)`, 'translateX(0%)'] }, SPRING);
      return;
    }
    // 2.22: through the dither (ui/screen-veil.ts): the screen is there once the veil is solid over
    // the one it covers, and the veil opens onto it. Nothing slides or scales.
    el.style.opacity = '0';
    veilChange(() => {
      el.style.opacity = '';
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Covered by a newer screen: under the veil it is simply hidden; shown again under the veil going back.
  const wasCovered = useRef(covered);
  useEffect(() => {
    const b = body.current;
    if (!b || !present || wasCovered.current === covered) return;
    wasCovered.current = covered;
    const set = () => {
      b.style.transformOrigin = '';
      b.style.transform = '';
      b.style.opacity = '';
      b.style.visibility = wasCovered.current ? 'hidden' : '';
    };
    veilChange(set);
  }, [covered, present]);

  // The animations of a layer on its way out: the same screen opened again at once brings it back from where it is.
  const leaving = useRef<{ stop: () => void }[] | null>(null);
  useEffect(() => {
    const el = ref.current;
    const b = body.current;
    if (present) {
      const going = leaving.current;
      if (!going || !el || !b) return;
      leaving.current = null;
      going.forEach((a) => a.stop());
      el.style.pointerEvents = '';
      el.style.opacity = '';
      animate(el, { transform: 'translateX(0%)', opacity: 1 }, SPRING);
      return;
    }
    if (!el || !b) return void safeToRemove();
    el.style.pointerEvents = 'none';
    const list: { stop: () => void }[] = [];
    leaving.current = list;
    const done = () => leaving.current === list && safeToRemove();
    const go = <T extends { stop: () => void }>(a: T) => (list.push(a), a);
    if (reduced() || swaps) {
      void go(animate(el, { opacity: 0 }, { duration: swaps ? 0.1 : 0.12 })).finished.then(done);
      return;
    }
    // Replaced by its race rival: it leaves toward its own side while the rival comes in from the other.
    const swapOut = route.name === 'chat' ? takeSwap(route.id, 'out') : null;
    if (swapOut) {
      void go(animate(el, { transform: ['translateX(0%)', `translateX(${-swapOut * 100}%)`] }, SPRING)).finished.then(done);
      return;
    }
    // 2.22: through the dither (ui/screen-veil.ts): it goes once the veil is solid over it, and the
    // veil opens onto the screen under it.
    veilChange(done);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [present]);

  return (
    <div ref={ref} className="layer" style={{ zIndex: 10 + index }} data-route={route.name} data-swaps={swaps || undefined}>
      <div ref={body} className="layer-body">
        <Covered.Provider value={covered}>{children}</Covered.Provider>
      </div>
    </div>
  );
}

/** Another chat waits on you while a chat or settings covers home: one line at the top, a tap goes there. */
function Attention({ top }: { top?: Route }) {
  const attention = useStore((s) => s.attention);
  const s = useStore((st) => (attention ? st.sessions[attention.id] : undefined));
  const show = !!attention && !!s && waitsOnYou(s) && !!top && chatOf(top) !== attention.id;
  useEffect(() => {
    if (!attention) return;
    const t = setTimeout(() => setState({ attention: undefined }), 7000);
    return () => clearTimeout(t);
  }, [attention]);
  return (
    <AnimatePresence>
      {show && (
        <motion.button
          key={attention!.at}
          type="button"
          className="attn-top glass-liquid"
          initial={{ opacity: 0, y: -24, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -24, scale: 0.96 }}
          transition={SNAP}
          onClick={() => {
            haptic('tap');
            setState({ attention: undefined });
            nav.chat(s!.id);
          }}
        >
          <ProviderMark provider={s!.provider} size={16} />
          <span className="attn-text">
            <span className="attn-title">{s!.title}</span>
            <span className="attn-sub">
              <StatusMark tone="awaiting" size={10} /> {s!.status !== 'awaiting' && limitWaits(s!) ? limitWaitWords(s!) : 'Waiting for you'}
            </span>
          </span>
          <span className="attn-go">Open</span>
        </motion.button>
      )}
    </AnimatePresence>
  );
}

function Toast() {
  const toast = useStore((s) => s.toast);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setState({ toast: undefined }), 3200);
    return () => clearTimeout(t);
  }, [toast]);
  return (
    <AnimatePresence>
      {toast && (
        <motion.div
          key={toast.at}
          className="toast"
          data-level={toast.level}
          initial={{ opacity: 0, y: -20, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -14, scale: 0.98 }}
          transition={SNAP}
          role="status"
        >
          {toast.level === 'success' ? <span className="toast-check" aria-hidden /> : toast.level === 'error' ? <span className="toast-dot" aria-hidden /> : null}
          <span>{toast.text}</span>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
