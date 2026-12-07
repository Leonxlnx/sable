import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { SessionMeta, ToolItem } from '@shared/protocol';
import type { Submission } from '@m/lib/submit';
import { baseName } from '@desk/lib/format';
import { useComments } from '@m/lib/comments';
import { conn } from '@m/lib/conn';
import { onKeyboard } from '@m/lib/keyboard';
import { cardLid, coverHeight, footCover, headCover, headMayLay, LEAD_MAX, lineAt, PACE_GAP_MS, plainZone, probeXs, readStream, STREAM_READ_MS, streamInk, streamLead, streamStale, WIPE_MS, type Ink, type Stream } from '@m/lib/whole-lines';
import { haptic, openExternal } from '@m/lib/native';
import { nav } from '@m/lib/nav';
import { homeFolder, openRace, swapTo } from '@m/lib/race';
import { applyFull, applyOlder, closeGap, fetchItem, fetchNewer, fetchOlder, getState, openAt, openSession, sessionData, setState, showCached, useStore } from '@m/lib/store';
import { around, growDown, growUp, MOUNT_MAX, rangeOf, SpacerSums, trimTop, type Win } from '@m/lib/window';
import { matchRanges, searchWords } from '@m/lib/find';
import { canStop, followSent, limitWaitWords, limitWaits, newestSent, waitingMove, waitsOnYou, wholeForFind, worksNow } from '@m/lib/chat-rules';
import { useCovered } from '@m/ui/covered';
import { clearBar, FOLLOW_JUMP, followPace, followTick, gesture, gestureHolds, keepsEnd, liftEnds, liftTarget, liftWaits, momentumSettled, takeSentHere } from '@m/lib/follow';
import { groupTurns, stabilize, startingTurn } from '@m/lib/turns';
import { onOutgoing, outgoing } from '@m/lib/phone-send';
import { standingEntry, standInOf } from '@m/lib/stand-in';
import { useNow } from '@m/lib/useNow';
import { servingLabel, tailLabel, waited, workCounts } from '@shared/work-label';
import { backgroundSince, runningMonitors } from '@m/lib/work-now';
import { openWorkSheet, WorkSheet } from './WorkSheet';
import { veilFirst } from '@m/ui/screen-veil';
import { Field, Haze, paletteFor, FieldTone } from '@m/ui/Field';
import { Icon } from '@m/ui/icons';
import { PROVIDER_NAME, ProviderMark, RaceGlyph, Ring, StatusMark, Tiles } from '@m/ui/marks';
import { IME_EASE, reduced, SNAP } from '@m/ui/motion';
import { Sheet } from '@m/ui/Sheet';
import { footRoom } from '@m/lib/foot-room';
import { clockOf, liveWords, useSecond } from '@m/lib/live-words';
import { Composer } from './Composer';
import { Prompts } from './Prompts';
import { ReviewLine } from './Review';
import { ItemRow, StandIn, TurnGuard, TurnView } from './Timeline';
import { mayCall } from '../web/allow';
import { CHAT_BAND } from '@m/lib/band';

/** The foot's light: one band from the bottom edge to this far above the prompt bar, where the conversation goes into ink (lib/band.ts `CHAT_BAND`). */
const FOOT_BAND = CHAT_BAND;

/** The room a turn keeps under its last line (chat.css `.turn` padding-bottom): the newest line ends this far over `.thread-foot`. */
const TURN_FOOT = 22;
const PAGE = 24;
const FIRST = 5;
/** Frames a search hit that was folded away is waited for once its folds were told to open. */
const REVEAL_FRAMES = 24;
/** Then the steps it is in finish unfolding before it is measured (ms). */
const REVEAL_SETTLE_MS = 260;

/**
 * A conversation: header, turns (the newest ones mounted, older ones as you scroll up), composer.
 * `at`: opened at a place (a search hit, or 'turn': the newest turn's start, from a notification).
 */
export function Chat({ id, at, seq, find }: { id: string; at?: string; seq?: number; find?: string }) {
  const s = useStore((st) => st.sessions[id]);
  const loaded = useStore((st) => !!st.data[id]);
  const listed = useStore((st) => !!st.fresh);
  const connState = useStore((st) => st.conn);
  const desktop = useStore((st) => st.desktop);
  // Under a newer screen (its changes, a diff) its light rests (ui/covered.ts).
  const covered = useCovered();
  // Racing another chat that is still there: its header carries the race key.
  const racing = useStore((st) => {
    const r = openRace(st.sessions[id]);
    const rival = r ? st.sessions[r.rival] : undefined;
    return !!rival && !rival.archived;
  });
  // cook r09: a prompt in the chat (a permission or a question) is the waiting state whatever the status says yet: the
  // field is amber under every sheet that asks, never the agent's colour.
  const asks = useStore((st) => (st.data[id]?.permissions.length ?? 0) + (st.data[id]?.questions.length ?? 0) > 0);
  const [error, setError] = useState<string>();
  const [remote, setRemote] = useState(false);
  // The account it runs on, named under the title when its agent has more than one (2.21).
  // cook r12: a move that waits follows it in the desktop's words ("Main then Ultra4 at 04:14", move-pick.ts `dueCrumb`):
  // after this turn, or held by Sable until the account's window resets (0.3.5).
  const accountWord = useStore((st) => {
    const ss = st.sessions[id];
    const list = ss ? st.providers[ss.provider]?.accounts : undefined;
    const name = list && list.length > 1 ? list.find((a) => a.id === (ss!.accountId ?? 'default'))?.label : undefined;
    const due = name ? waitingMove(ss, list) : undefined;
    return name && due ? `${name} ${due.crumb}` : name;
  });
  // The conversation mounts a frame after the screen: the tap answers at once and the screen's opening
  // (on the compositor) is under way while the turns are built (they took the tap's own task, 140 ms
  // on the emulator, before anything moved). The screen is still transparent then, so nothing flashes.
  const [later, setLater] = useState(true);
  useEffect(() => {
    const r = requestAnimationFrame(() => setLater(false));
    return () => cancelAnimationFrame(r);
  }, []);

  // The newest page as the phone last had it shows at once; the desktop's follows.
  useLayoutEffect(() => {
    setError(undefined);
    showCached(id);
    // A connection replaced meanwhile loads it again by itself (the skeleton stays).
    // A search hit opens on a bounded page around it (the thread mounts a window there and says so when it is gone).
    const to = at && at !== 'turn' ? at : undefined;
    const lost = (err: unknown) => !/connection to the desktop was lost/i.test((err as Error).message) && setError((err as Error).message);
    if (getState().conn === 'open') void (to ? openAt(id, to).then((r) => (r === 'gone' && !getState().data[id] ? openSession(id) : undefined)) : openSession(id)).catch(lost);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  if (!s) {
    return (
      <div className="screen chat">
        <ChatHead title="" onBack={() => veilFirst(() => nav.pop())} />
        {listed ? <p className="empty">This chat is no longer on the desktop.</p> : <div className="thread-skel"><ThreadSkeleton /></div>}
      </div>
    );
  }
  const live = s.status === 'running' || s.status === 'starting';
  // A prompt, or a limit card that owes a decision (desktop 0.2.53): the field stills amber either way.
  const waiting = waitsOnYou(s) || asks;
  const remoteOn = !!s.options?.remoteControl || !!s.remote;

  return (
    <FieldTone.Provider value={waiting ? 'amber' : paletteFor(s.provider)}>
    <div className="screen chat" data-live={live || undefined} data-waiting={waiting || undefined}>
      <Haze palette={paletteFor(s.provider)} waiting={waiting} lift={live && !waiting} hidden={covered} />
      <Field palette={paletteFor(s.provider)} amount={0.82} focusX={0.5} spread={0.8} active={live && !covered} waiting={waiting} under=".composer, .ro-foot" band={FOOT_BAND} free=".thread-foot" lift={live && !waiting} glow={0.9} steady={0.5} hidden={covered} />
      <ChatHead
        title={s.title}
        sub={connState === 'open' ? [s.chat ? undefined : baseName(homeFolder(s)), accountWord].filter(Boolean).join(' · ') || undefined : undefined}
        status={connState === 'open' ? undefined : connState === 'denied' ? 'Not paired' : listed ? 'Reconnecting' : 'Connecting'}
        work={connState === 'open' && worksNow(s) ? <WorkWords id={id} /> : undefined}
        wait={connState === 'open' && limitWaits(s) ? limitWaitWords(s) : undefined}
        onWork={() => (haptic('tap'), openWorkSheet(id))}
        mark={<ProviderMark provider={s.provider} size={16} />}
        onBack={() => veilFirst(() => nav.pop())}
        race={racing ? <RaceKey s={s} /> : undefined}
        right={
          <>
            <ChangesKey id={id} />
            {(s.provider === 'claude' || s.provider === 'demo' || remoteOn) && mayCall('session.setOptions') && (
              <button type="button" className="icon-btn remote-btn" data-tone={s.remote?.tone ?? (remoteOn ? 'waiting' : 'off')} aria-label="Remote control" onClick={() => (haptic('tap'), setRemote(true))}>
                <Icon name="link" size={20} />
                {remoteOn && <i className="remote-dot" />}
              </button>
            )}
          </>
        }
      />
      {later ? (
        <div className="thread-skel" />
      ) : loaded ? (
        <Thread id={id} at={at} seq={seq} find={find} />
      ) : (
        <div className="thread-skel">
          {error ? <p className="empty">{error}</p> : connState === 'offline' ? <p className="empty">This chat opens when {desktop ?? 'the computer'} is back.</p> : <ThreadSkeleton />}
        </div>
      )}
      {s.custom ? (
        // The Customize chat can change the desktop's look: it is read here and answered on the computer (a running turn can still be stopped).
        <div className="chat-foot" ref={footRef}>
          <ReadOnlyFoot id={id} status={s.status} desktop={desktop} />
        </div>
      ) : (
        <div className="chat-foot" ref={footRef}>
          <Prompts sid={id} />
          <ReviewLine sid={id} />
          <Composer sid={id} />
        </div>
      )}
      <RemoteSheet id={id} open={remote} onClose={() => setRemote(false)} />
      <WorkSheet id={id} />
    </div>
    </FieldTone.Provider>
  );
}

/** The foot of a chat answered on the computer: says so, with the stop key while its turn can be stopped. */
/** The foot (what waits, the queue, the prompt bar) lies over the conversation: its height is the room the thread keeps after its last line. */
const footRef = footRoom('--foot-h');

function ReadOnlyFoot({ id, status, desktop }: { id: string; status: SessionMeta['status']; desktop?: string }) {
  const online = useStore((st) => st.conn === 'open');
  const stoppable = canStop(status);
  const stop = () => {
    haptic('warning');
    void conn.call('session.interrupt', { sessionId: id }).catch((err: Error) => setState({ toast: { text: err.message, level: 'error', at: Date.now() } }));
  };
  return (
    <div className="ro-foot" data-stop={stoppable || undefined}>
      <p className="ro-foot-text">Answered on {desktop ?? 'the computer'}</p>
      {stoppable && (
        <button type="button" className="send" data-stop aria-label="Stop" disabled={!online} onClick={stop}>
          <span className="stop-square" />
        </button>
      )}
    </div>
  );
}

/**
 * Under the title while the chat works (2.21): what it does now by kind ("Editing 3 files"), its steps
 * and its clock, from the bridge's reading of the turn (lib/live-words.ts); its own clock, so the chat
 * under it never renders for a tick.
 */
function WorkWords({ id }: { id: string }) {
  const s = useStore((st) => st.sessions[id]);
  // With its own turn over, the oldest of what still works (the last line's own reading), not when the phone first saw it.
  const bg = useBackground(id);
  const bgSince = s && s.status !== 'running' && s.status !== 'starting' ? bg.since : undefined;
  const now = useSecond(true);
  const first = useRef(now);
  if (!s) return null;
  const w = liveWords(s);
  if (!w.since && bgSince) w.since = bgSince;
  return (
    <>
      {/* (never the clock's dot without a word before it: an activity with no name reads "Working") */}
      {/* Each its own key (word and clock keyed alike made two siblings with one key: React left every old word in
          the head, "S \ F \ F", 0.2.77 to 0.3.0). Both still change with the word, so they enter together. */}
      <span key={`w:${w.line || 'Working'}`} className="chat-work-text">
        {w.line || 'Working'}
      </span>
      {/* What it does and for how long; its steps are the conversation's to count (2.36). r07: the clock from its
          first second (a clock at 0:00 beside a present-tense state read as stopped) */}
      {/* review r08 #9: the clock enters with its word (keyed alike): the word came in from nothing while its clock stood
          at full strength, "· 0:01" alone for a moment at every change of step */}
      {now - (w.since ?? first.current) >= 1000 && (
        <span key={`c:${w.line || 'Working'}`} className="chat-work-meta num">
          {clockOf(now - (w.since ?? first.current))}
        </span>
      )}
    </>
  );
}

function ChatHead({ title, sub, status, work, wait, onWork, mark, field, onBack, race, right }: { title: string; sub?: string; status?: string; work?: React.ReactNode; wait?: string; onWork?: () => void; mark?: React.ReactNode; field?: React.ReactNode; onBack: () => void; race?: React.ReactNode; right?: React.ReactNode }) {
  return (
    <header className="chat-head">
      {field}
      <span className="head-lid" aria-hidden />
      <button type="button" className="icon-btn back-btn" aria-label="Back" onClick={() => (haptic('tap'), onBack())}>
        <Icon name="back" size={22} />
      </button>
      <div className="chat-titles">
        <div className="chat-title">
          {/* 2.36: one working mark in the head: an arc turns round the agent's mark while the chat works (the desktop's). */}
          {mark && (
            <span className="chat-mark">
              {mark}
              {work && !status && (
                <svg className="chat-arc" viewBox="0 0 26 26" width="26" height="26" aria-hidden>
                  <circle cx="13" cy="13" r="11.5" fill="none" stroke="currentColor" strokeOpacity="0.18" strokeWidth="1.4" />
                  <circle cx="13" cy="13" r="11.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" pathLength={360} strokeDasharray="96 264" />
                </svg>
              )}
            </span>
          )}
          <span>{title}</span>
        </div>
        <AnimatePresence mode={import.meta.env.SABLE_WEB ? "sync" : "popLayout"} initial={false}>
          {status ? (
            <motion.div key="status" className="chat-sub chat-status" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={SNAP}>
              <Ring size={11} /> {status}
            </motion.div>
          ) : work ? (
            // At work (its turn, or sub-agents and commands it left working): a living mark under the title, wherever the reader is;
            // a tap raises "Working now" (WorkSheet.tsx), everything of the chat at work with what each does.
            <motion.button key="work" type="button" className="chat-sub chat-work" aria-label="Working now" onClick={onWork} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={SNAP}>
              <span className="chat-work-words" role="status">
                {work}
              </span>
            </motion.button>
          ) : wait ? (
            // A limit card owes the person a decision: the desktop's words ("Waiting: 5-hour limit reached"), amber, in the place of the folder.
            <motion.div key="wait" className="chat-sub chat-wait" role="status" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={SNAP}>
              <StatusMark tone="awaiting" size={10} />
              <span className="chat-wait-text">{wait}</span>
            </motion.div>
          ) : sub ? (
            <motion.div key="sub" className="chat-sub" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={SNAP}>
              {sub}
            </motion.div>
          ) : null}
        </AnimatePresence>
      </div>
      {race}
      {right ?? (race ? null : <span className="icon-btn-spacer" />)}
    </header>
  );
}

/** The chat's changes (its folder's working tree, or its own edits): a dot while review comments wait to be sent. */
function ChangesKey({ id }: { id: string }) {
  const waiting = useComments(id).length > 0;
  return (
    <button type="button" className="icon-btn changes-key" aria-label={waiting ? 'Changes, review comments waiting' : 'Changes'} onClick={() => (haptic('tap'), nav.push({ name: 'changes', id }))}>
      <Icon name="diff" size={20} />
      {waiting && <i className="remote-dot changes-dot" />}
    </button>
  );
}

/**
 * A chat racing another (the desktop's `/race`): a quiet "Race" key in its header with the rival's
 * mark (amber dot when the rival waits on you). A tap puts the rival in its place, the two sliding
 * as the race's columns do. Gone once the race is decided.
 */
function RaceKey({ s }: { s: SessionMeta }) {
  const race = openRace(s);
  const rival = useStore((st) => (race ? st.sessions[race.rival] : undefined));
  if (!race || !rival || rival.archived) return null;
  const waits = waitsOnYou(rival);
  return (
    <button
      type="button"
      className="race-key"
      aria-label={`Race. Go to the other chat, ${PROVIDER_NAME[rival.provider]}${waits ? ', waiting for you' : ''}`}
      onClick={() => {
        haptic('select');
        swapTo(s.id, rival.id, rival.race?.side ?? (race.side === 0 ? 1 : 0));
        nav.chat(rival.id);
      }}
    >
      <span className="race-key-in">
        <RaceGlyph size={14} />
        <span>Race</span>
        <span className="race-key-rival">
          <ProviderMark provider={rival.provider} size={13} />
          {waits && <StatusMark tone="awaiting" size={8} />}
        </span>
      </span>
    </button>
  );
}

/** How long a send the desktop took stands in for its row when the row comes after the answer (ms). */
const STAND_HOLD_MS = 3000;
/** How long after the answer a send found in the queue is believed queued, not on its way through it (ms). */
const QUEUED_AFTER_MS = 500;

/**
 * The outbox entry that stands in for a message in chat `id` (lib/stand-in.ts `standingEntry`). An entry
 * the desktop took leaves the outbox with its answer, and the row for it may come a moment later: the
 * stand-in stays for that moment (at most `STAND_HOLD_MS`), so there is never a frame with neither. A
 * refused or uncertain entry stays in the outbox in another state, and one the desktop queued has its
 * row in the tray: its stand-in goes at once.
 */
function useStanding(id: string, status: SessionMeta['status'] | undefined): Submission | undefined {
  const entries = useSyncExternalStore(onOutgoing, outgoing);
  const live = standingEntry(entries, id, status);
  const last = useRef<{ entry: Submission; gone: number } | null>(null);
  const [, wake] = useState(0);
  // The entry that stands keeps standing while it is on its way, whatever the chat's state meanwhile
  // (a turn it starts may say `running` before its row is here).
  const mine = last.current ? entries.find((e) => e.packet.submitId === last.current!.entry.packet.submitId) : undefined;
  if (mine) last.current = mine.state === 'sending' ? { entry: mine, gone: 0 } : null;
  else if (last.current) {
    const was = last.current.entry.packet;
    if (!last.current.gone) last.current.gone = Date.now();
    const since = Date.now() - last.current.gone;
    // Taken into the queue after all (a turn began between the press and the answer): its row is in the
    // tray. Not at once: the desktop passes every message through its queue on the way to the agent.
    const queued = since > QUEUED_AFTER_MS && sessionData(getState(), id).queue.some((q) => q.text.trim() === was.text.trim());
    if (queued || since > STAND_HOLD_MS) last.current = null;
  }
  if (!last.current && live) last.current = { entry: live, gone: 0 };
  const gone = last.current?.gone ?? 0;
  useEffect(() => {
    if (!gone) return;
    const a = window.setTimeout(() => wake((n) => n + 1), QUEUED_AFTER_MS + 20);
    const b = window.setTimeout(() => wake((n) => n + 1), STAND_HOLD_MS + 20);
    return () => (window.clearTimeout(a), window.clearTimeout(b));
  }, [gone]);
  return last.current?.entry;
}

function Thread({ id, at, seq, find }: { id: string; at?: string; seq?: number; find?: string }) {
  const roots = useStore((st) => sessionData(st, id).roots);
  // One character per root (lib/turns.ts), kept by the store per changed id: the grouping is read again
  // only when that string changes, and a streamed word never walks the loaded history.
  const shape = useStore((st) => sessionData(st, id).shape);
  const status = useStore((st) => st.sessions[id]?.status);
  const cursor = useStore((st) => sessionData(st, id).cursor);
  // Opened around a message far back: the pages stop before the newest, the rest comes as you read on.
  const gapped = useStore((st) => !!sessionData(st, id).next);
  const epoch = useStore((st) => sessionData(st, id).epoch ?? 0);
  const busy = status === 'running' || status === 'starting' || status === 'awaiting';
  // A message this phone sends at rest stands in the conversation from the press (lib/stand-in.ts),
  // until the desktop's row for it is there: no blank while the desktop answers.
  // (where the send began is recorded at the press, never when this screen first sees it: a row already here when
  // the chat mounts is found, review r07)
  const entry = useStanding(id, status);
  const standIn = useMemo(() => standInOf(entry, roots, sessionData(getState(), id).items), [entry, roots, shape, id]);
  // (cook r17: this phone's send whose row is here, while it still stands as on its way)
  const bridging = !!entry && !standIn;
  // Turns and segments that did not change keep their object, so their views do not render again.
  const kept = useRef(new Map<string, unknown>());
  const layout = useMemo(() => {
    // The turn a check belongs to never changes, so reading it once per shape is enough.
    const items = sessionData(getState(), id).items;
    const checkOf = (x: string) => (items[x] as ToolItem | undefined)?.check?.turn;
    // A message sent at rest heads the turn it starts as soon as its row is there, also before the
    // desktop says the chat works: its live line says "Starting" (the desktop's `startingTurn`).
    // cook r17: and once its row is there as sent while the desktop has not said the chat works yet (the row and
    // the state come in two frames), the turn it heads is the running one: its "Starting" line stands in the commit
    // that takes the stand-in's place. It stood without it for a frame, 54 px shorter (critic r35 m120__M06-tiles:
    // "the live row is unmounted for one frame").
    return stabilize(startingTurn(groupTurns(roots, shape, busy || bridging, checkOf), roots, shape, busy || !!entry), kept.current);
  }, [roots, shape, busy, id, !!entry, bridging]);
  const turns = layout.groups;
  const keys = useMemo(() => turns.map((g) => g.key), [turns]);
  const [older, setOlder] = useState(false);
  const olderBusy = useRef(false);
  const newerBusy = useRef(false);
  // The newest few turns first (the chat opens at once), the rest of the page right after it has opened.
  const [count, setCount] = useState(FIRST);
  // Or a window of them (lib/window.ts): opened at a message far back, or scrolled past what may be
  // mounted at once; above and below it stand spacers of the height the groups had.
  const [win, setWin] = useState<Win | null>(null);
  useEffect(() => {
    const t = window.setTimeout(() => setCount((c) => Math.max(c, PAGE)), 520);
    return () => clearTimeout(t);
  }, []);
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const [showJump, setShowJump] = useState(false);
  const anchor = useRef<{ h: number; top: number } | null>(null);
  const range = rangeOf(keys, win, count);
  const start = range.lo;
  const shown = turns.slice(range.lo, range.hi);
  // The groups' heights with the spacers' sums kept over them (summed again only when the groups or a height change, never per scroll frame).
  const [heights] = useState(() => new SpacerSums());
  const space = win ? heights.of(keys, range) : { top: 0, bottom: 0 };
  const groupsRef = useRef(turns);
  groupsRef.current = turns;
  const countRef = useRef(count);
  countRef.current = count;
  const rangeRef = useRef(range);
  rangeRef.current = range;
  const winRef = useRef(win);
  winRef.current = win;
  const keysRef = useRef(keys);
  keysRef.current = keys;
  const gappedRef = useRef(gapped);
  gappedRef.current = gapped;

  /** The mounted groups' heights, read before the window moves: one that leaves becomes a spacer that tall (nothing on screen moves). */
  const record = () => {
    const c = content.current;
    if (!c) return;
    for (const el of c.querySelectorAll<HTMLElement>(':scope > [data-turn]')) if (el.dataset.turn) heights.set(el.dataset.turn, el.offsetHeight);
  };

  // cook r12: told of every offset the conversation writes itself (the stream's head lays its edge for it, no read)
  const headHook = useRef<(pos: number) => void>(() => {});
  const toBottom = useCallback((smooth = false) => {
    const el = scroller.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
    // (a jump is the conversation's own scroll: the bar keeps its glass, r09 review #1)
    if (!smooth) {
      travel.current.wrote = el.scrollTop;
      headHook.current(travel.current.wrote);
    }
  }, []);

  // While a turn writes, the view follows the newest line at the stream's own pace (lib/follow.ts
  // `followTick`, cook r09): one speed that tracks how fast the conversation grows, eased, never more than
  // 7 px a frame, so the line being written stays where it is read and everything above rises evenly. A
  // reader who scrolled away or growth too large to travel ends it, and a finger down holds it (`cut`: it
  // goes on when the finger lifts, review r04 #2). At rest the view is simply at the end; a follow still
  // under way when the turn ends comes to rest at the end on its own pace (a jump there was the last step).
  const busyRef = useRef(busy);
  busyRef.current = busy;
  // `run` carries where the follow wants the view as a float (lib/follow.ts `followTick`): a WebView that rounds or
  // truncates a written offset never leaves it short of the end or its frames running (r09 review #2). `wrote` is the
  // offset the conversation's own writes left (every one, the jumps too), so the bar knows its own scroll (#1).
  const travel = useRef({ raf: 0, last: 0, cut: false, h: 0, wrote: -1, run: { pos: 0, pace: followPace() } });
  /** The conversation's own scroll write: the offset it leaves is remembered, so it never sheds the bar's glass. */
  const put = useCallback((sc: HTMLElement, top: number) => {
    sc.scrollTop = top;
    travel.current.wrote = sc.scrollTop;
    headHook.current(travel.current.wrote);
  }, []);
  const followEnd = useCallback(() => {
    const el = scroller.current;
    const c = content.current;
    if (!el || !c) return;
    const tr = travel.current;
    // 0.3.2 review #1: a finger down, or a drag's momentum (either way), holds every write of the follow's, the
    // immediate one too (under reduced motion each new line snapped the view back under the finger); it goes on once
    // the gesture is over (`cut`).
    if (gestureHolds(touch.current)) {
      tr.cut = true;
      return;
    }
    const left = el.scrollHeight - el.clientHeight - el.scrollTop;
    if ((!busyRef.current && !tr.raf) || left > FOLLOW_JUMP || reduced()) {
      cancelAnimationFrame(tr.raf);
      tr.raf = 0;
      if (left > 0.5) put(el, el.scrollHeight);
      return;
    }
    if (tr.raf) return;
    tr.last = performance.now();
    tr.h = c.offsetHeight;
    tr.run = { pos: el.scrollTop, pace: followPace() };
    const tick = (t: number) => {
      tr.raf = 0;
      const sc = scroller.current;
      const cc = content.current;
      travel.current.cut = gestureHolds(touch.current);
      if (!sc || !cc || !atBottom.current || gestureHolds(touch.current)) return;
      const dt = Math.min(48, Math.max(1, t - tr.last));
      tr.last = t;
      const h = cc.offsetHeight;
      const grew = h - tr.h;
      tr.h = h;
      const { to, stop } = followTick(tr.run, sc.scrollHeight - sc.clientHeight, sc.scrollTop, grew, dt);
      if (to !== null) put(sc, to);
      if (!stop) tr.raf = requestAnimationFrame(tick);
    };
    tr.raf = requestAnimationFrame(tick);
  }, [put]);
  useEffect(() => () => cancelAnimationFrame(travel.current.raf), []);
  /**
   * cook r11, part two (lib/follow.ts `clearBar`): in the frame the conversation grows (the content's observer runs
   * after the layout and before the paint) the newest line is never left under the prompt bar: the view moves at once
   * by just what stands it `FOLLOW_CLEAR` over the bar's top. Not under a finger or a drag's momentum, not while a
   * reader is away from the end. The newest line ends where the last turn's own room begins (`.thread-foot`, less the
   * turn's 22 px under its last line).
   */
  const keepClear = useCallback(() => {
    const sc = scroller.current;
    const c = content.current;
    if (!sc || !c || !busyRef.current || gestureHolds(touch.current)) return;
    const end = c.querySelector<HTMLElement>(':scope > .thread-foot');
    const bar = sc.parentElement?.querySelector<HTMLElement>('.composer-dock') ?? sc.parentElement?.querySelector<HTMLElement>('.chat-foot');
    if (!end || !bar) return;
    // while the agent writes in view its live line steps back but keeps its room under the words (chat.css
    // `.work[data-quiet]`): the newest line is then the last text's own bottom
    const turns = c.getElementsByClassName('turn');
    const last = turns[turns.length - 1];
    const quiet = last?.querySelector('.work[data-live][data-quiet]');
    const texts = quiet ? last.getElementsByClassName('md') : null;
    const line = texts && texts.length ? texts[texts.length - 1].getBoundingClientRect().bottom : end.getBoundingClientRect().top - TURN_FOOT;
    const left = sc.scrollHeight - sc.clientHeight - sc.scrollTop;
    const by = clearBar(line, bar.getBoundingClientRect().top, left);
    if (by > 0.5) put(sc, sc.scrollTop + by);
  }, [put]);

  // Stays at the newest line while it grows, unless you scrolled up to read.
  useLayoutEffect(() => {
    const el = content.current;
    if (!el) return;
    toBottom();
    const ro = new ResizeObserver(() => {
      if (anchor.current && scroller.current) {
        // (an older page came in above: this write keeps the reader's place, it is no follow and holds under a finger too)
        const sc = scroller.current;
        put(sc, anchor.current.top + (sc.scrollHeight - anchor.current.h));
        anchor.current = null;
        return;
      }
      // review r10 M2: the laid edge under the head is dropped only when the view will move (the follow); a reader
      // scrolled up sees nothing move when a line arrives below, so the measure is only asked for again
      if (atBottom.current) {
        followEnd();
        keepClear();
        // (cook r12: while a turn streams the stream's head keeps the edge; only the foot's measure waits for rest)
        if (linesApi.current.stream()) linesApi.current.rest();
        else linesApi.current.settle();
      } else linesApi.current.rest();
      // A short page that does not fill the screen: the one before it (or after it, opened far back) comes at once.
      const sc = scroller.current;
      if (sc && sc.scrollHeight < sc.clientHeight + 400) {
        olderRef.current();
        if (gappedRef.current) newerRef.current();
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [toBottom, followEnd, keepClear, put]);

  // The keyboard: the room it takes is added under the newest line, and (when reading the newest)
  // the conversation glides up with it on its curve instead of jumping.
  useEffect(
    () =>
      onKeyboard((lift, prev, ms) => {
        const sc = scroller.current;
        const c = content.current;
        if (!sc || !c) return;
        c.style.paddingBottom = lift ? `${lift + 28}px` : '';
        // review r10 S3: the bar rides the keyboard for `ms`; the ink over it and the head's edge are measured again
        // once that glide has ended (read mid-glide they stayed off by the rest of the lift until the next scroll)
        linesApi.current.after(ms + 40);
        // (never under a finger or a flick's momentum: 0.3.2 review #1)
        if (!atBottom.current || gestureHolds(touch.current)) return;
        const before = sc.scrollTop;
        put(sc, sc.scrollHeight);
        const d = sc.scrollTop - before;
        if (d && ms > 0) c.animate([{ transform: `translate3d(0, ${d}px, 0)` }, { transform: 'none' }], { duration: ms, easing: `cubic-bezier(${IME_EASE.join(',')})` });
        void prev;
      }),
    [],
  );

  // Something opened by a tap (a turn's line, a checkpoint's steps) stays where it is: the
  // conversation stops following the newest line until you scroll back to it.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const onHold = () => (atBottom.current = false);
    el.addEventListener('sable:hold', onHold);
    return () => el.removeEventListener('sable:hold', onHold);
  }, []);

  // Only your own scrolling lets go of the newest line (a smooth jump, the travel or a growing answer never
  // does: lib/follow.ts `keepsEnd`).
  const touch = useRef(gesture());
  const lastTop = useRef(0);
  const settle = useRef(0);
  const pressed = (e: React.TouchEvent) => {
    cancelAnimationFrame(settle.current);
    touch.current = { ...touch.current, down: true, settling: false, from: scroller.current?.scrollTop ?? 0 };
    // cook r12: the lift is heard on the touch's own target too (lib/follow.ts `liftTarget`). A touch's every event goes
    // to the element it began on; when the stream replaced that element meanwhile (the answer's words under the finger)
    // its end reached nothing above it, so the conversation never heard the lift, held the follow for ever and stood
    // 475 px short of the end (M06f at 120 Hz, where the reveal replaces words twice as often).
    liftTarget(e.target, onLift);
  };
  const lifted = () => {
    const now = performance.now();
    const g = touch.current;
    // (heard twice when the target is still in place: on it, and as the event reaches the conversation)
    if (!g.down) return;
    // A drag let go (either way): its momentum is the reader's own scroll. Nothing of the follow's is written until it
    // has settled (0.3.2 review #1: restarted a frame after the lift, the follow could win against a flick's first
    // frames; 0.3.3 review #2: a flick toward the end re-armed the follow in the last 48 px and was written under).
    const waits = liftWaits(g.from, scroller.current?.scrollTop ?? g.from);
    touch.current = { ...g, down: false, at: now, settling: waits, moved: now };
    cancelAnimationFrame(settle.current);
    const resume = () => {
      // A travel a finger held goes on once it lifts (after this frame's measure: a drag upward let go there).
      if (!travel.current.cut) return;
      travel.current.cut = false;
      if (atBottom.current && !gestureHolds(touch.current)) followEnd();
    };
    if (!waits) return void (settle.current = requestAnimationFrame(resume));
    const wait = () => {
      if (touch.current.down) return;
      if (!momentumSettled(touch.current, performance.now())) return void (settle.current = requestAnimationFrame(wait));
      touch.current = { ...touch.current, settling: false };
      resume();
    };
    settle.current = requestAnimationFrame(wait);
  };
  const liftRef = useRef(lifted);
  liftRef.current = lifted;
  // (one function for the life of the conversation: added to a target again it is the same listener, never a second)
  const [onLift] = useState(() => (e: Event) => {
    if (!liftEnds(e)) return;
    liftRef.current();
  });
  useEffect(() => () => cancelAnimationFrame(settle.current), []);
  // cook r10: at rest the fades end on whole lines (lib/whole-lines.ts): the line the head's edge cuts is covered
  // whole, and so is the line the ink over the bar would cut; while the jump key shows that ink is tall enough to
  // hold it. Read once the conversation has stood still, written to the head and the cover themselves (no inherited
  // value on the conversation).
  const cover = useRef<HTMLElement>(null);
  const jumpShown = useRef(false);
  const lines = useRef(0);
  const late = useRef(0);
  // The pane's top above the screen's end, as last read at rest (null: not read yet), and the cover's height as written.
  const footBase = useRef<number | null>(null);
  const covered = useRef(0);
  const putCover = (h: number) => {
    if (h === covered.current || !cover.current) return;
    covered.current = h;
    cover.current.style.height = `${h}px`;
  };
  const laid = useRef<HTMLElement | null>(null);
  const dropHead = () => {
    stream.current.on = false;
    if (!laid.current) return;
    laid.current.removeAttribute('data-lines');
    laid.current = null;
  };
  /** The column's probes: its text edge, a list's indent, its middle, its far side (the content's box less its own gutters, which on a tablet hold the column's margins). */
  const columnXs = (sc: HTMLElement) => {
    const c = content.current ?? sc;
    const cr = c.getBoundingClientRect();
    const pad = parseFloat(getComputedStyle(c).paddingLeft) || 20;
    return probeXs(cr.left + pad - 20, cr.width - 2 * (pad - 20));
  };
  // cook r12: the head's whole-line edge while a turn streams under a following view (lib/whole-lines.ts `readStream`,
  // `streamInk`): lines read after a frame, at most once a frame and only when the view has travelled through them; the
  // ink written from them whenever the conversation writes its offset (`put`), with no read. It leads: the next line is
  // wiped from its top in the moment before it reaches the edge, at the view's own pace (`streamLead`).
  const stream = useRef({ on: false, s: null as Stream | null, head: null as HTMLElement | null, hx: 0, ask: 0, raf: 0, readAt: 0, ink: { from: 0, to: 0, since: 0 } as Ink, v: 0, wroteAt: 0, wrotePos: 0, fresh: false, shown: -1, fade: -1, lid: '' });
  const streamLive = () => busyRef.current && atBottom.current && !gestureHolds(touch.current);
  const streamAsk = () => {
    const st = stream.current;
    if (st.ask) return;
    // (after the frame: the layout is there then, and reading it costs no layout of its own)
    st.ask = requestAnimationFrame(() => void window.setTimeout(streamRead, 0));
  };
  const streamRead = () => {
    const st = stream.current;
    st.ask = 0;
    const sc = scroller.current;
    const head = sc?.parentElement?.querySelector<HTMLElement>('.chat-head');
    if (!sc || !head || !streamLive()) return;
    const pos = sc.scrollTop;
    const xs = columnXs(sc);
    const hb = head.getBoundingClientRect();
    st.s = readStream(sc, xs.slice(0, 3), xs[2], hb.bottom, pos);
    st.head = head;
    st.hx = hb.left;
    st.readAt = performance.now();
    // (turned on again: the ink starts at the edge, never at a line's foot from before)
    if (!st.on) {
      st.ink = { from: hb.bottom + pos, to: hb.bottom + pos, since: 0 };
      st.v = 0;
      st.wroteAt = 0;
      st.fresh = true;
    }
    st.on = true;
    streamWrite(pos);
  };
  const streamWrite = (pos: number) => {
    const st = stream.current;
    const s = st.s;
    const head = st.head;
    if (!st.on || !s || !head || !streamLive()) return;
    if (pos <= 2) s.lines = [];
    const now = performance.now();
    // the view's pace (px a ms) from its own writes, for the lead; a write after a pause starts it again. A jump past any
    // lead (a block landing) and the first write once the stream turns on lay the ink at once, as the view itself changes
    let jumped = false;
    if (pos !== st.wrotePos) {
      const dt = now - st.wroteAt;
      jumped = pos - st.wrotePos > LEAD_MAX && dt < PACE_GAP_MS;
      st.v = dt > 0 && dt < PACE_GAP_MS ? st.v * 0.6 + (Math.max(0, pos - st.wrotePos) / dt) * 0.4 : 0;
      st.wroteAt = now;
      st.wrotePos = pos;
    }
    const fresh = st.fresh;
    st.fresh = false;
    const want = streamInk(st.ink, s, pos, streamLead(st.v), now, reduced() || jumped || fresh);
    const cover = want.cover;
    // a card the ink cuts keeps its rim (at rest the same, `cardLid`)
    const c = s.card;
    const lid = c && cardLid(s.edge + cover, { top: c.top - pos, bottom: c.bottom - pos }) ? (c.table ? 'table' : 'code') : '';
    const fade = lid ? 0 : want.fade;
    if (lid !== st.lid) {
      st.lid = lid;
      if (lid && c) {
        head.style.setProperty('--lid-x', `${c.x - st.hx}px`);
        head.style.setProperty('--lid-w', `${c.w}px`);
        head.dataset.lid = lid;
      } else head.removeAttribute('data-lid');
    }
    if (cover !== st.shown) head.style.setProperty('--head-cover', `${(st.shown = cover)}px`);
    if (fade !== st.fade) head.style.setProperty('--head-fade', `${(st.fade = fade)}px`);
    if (laid.current !== head) {
      head.toggleAttribute('data-lines', true);
      laid.current = head;
    }
    // the ink still on its way goes on by the clock when nothing writes the offset meanwhile
    if (now - st.ink.since < WIPE_MS && !st.raf)
      st.raf = requestAnimationFrame(() => {
        st.raf = 0;
        streamWrite(travel.current.wrote);
      });
    if (streamStale(s, pos) || now - st.readAt > STREAM_READ_MS) streamAsk();
  };
  /** While a turn streams under a following view the stream's head owns the edge: true, and its lines are read when due. */
  const streamOwns = () => {
    if (!streamLive()) return false;
    const st = stream.current;
    if (!st.on || !st.s || streamStale(st.s, scroller.current?.scrollTop ?? 0) || performance.now() - st.readAt > STREAM_READ_MS) streamAsk();
    return true;
  };
  headHook.current = streamWrite;
  useEffect(() => () => {
    cancelAnimationFrame(stream.current.ask);
    cancelAnimationFrame(stream.current.raf);
  }, []);
  const wholeLines = () => {
    lines.current = 0;
    const sc = scroller.current;
    const chat = sc?.parentElement;
    if (!sc || !chat) return;
    const box = chat.getBoundingClientRect();
    const xs = columnXs(sc);
    const head = chat.querySelector<HTMLElement>('.chat-head');
    // review r10 M2: never laid at rest while a turn streams under a following view: a line passes every moment there,
    // and the stillness between two lines laid the edge and dropped it again; cook r12: the stream's head owns it then
    if (head && !headMayLay({ busy: busyRef.current, following: atBottom.current })) {
      if (!streamOwns()) dropHead();
    } else if (head) {
      stream.current.on = false;
      stream.current.shown = stream.current.fade = -1;
      stream.current.lid = '';
      const edge = head.getBoundingClientRect().bottom;
      const h = headCover(edge, sc.scrollTop > 2 ? lineAt(sc, xs, edge + 1) : null);
      // cook r11, part two: a card the ink cuts keeps its rim: a lid on the ink's lower edge (`cardLid`, `.head-lid`)
      const ink = edge + h.cover;
      const card = sc.scrollTop > 2 ? document.elementFromPoint(xs[2], ink + 1)?.closest<HTMLElement>('.md-code, .md-table') : null;
      const cut = card && sc.contains(card) ? card.getBoundingClientRect() : null;
      if (card && cut && cardLid(ink, cut)) {
        const hb = head.getBoundingClientRect();
        head.style.setProperty('--lid-x', `${cut.left - hb.left}px`);
        head.style.setProperty('--lid-w', `${cut.width}px`);
        head.dataset.lid = card.classList.contains('md-table') ? 'table' : 'code';
        // (the rim is the edge: no fade under it over the next line)
        h.fade = 0;
      } else head.removeAttribute('data-lid');
      head.style.setProperty('--head-cover', `${h.cover}px`);
      head.style.setProperty('--head-fade', `${h.fade}px`);
      head.toggleAttribute('data-lines', true);
      laid.current = head;
    }
    const foot = chat.querySelector<HTMLElement>('.chat-foot');
    if (foot && cover.current) {
      const pane = foot.getBoundingClientRect().top;
      footBase.current = box.bottom - pane;
      const gap = sc.scrollHeight - sc.scrollTop - sc.clientHeight;
      // at the end nothing passes under the bar: the last line stands clear of it
      const zone = plainZone({ gap, jump: jumpShown.current, following: atBottom.current });
      putCover(coverHeight(footBase.current, zone ? footCover(pane, zone, lineAt(sc, xs, pane - zone)) : 0));
    }
  };
  /** The measure, asked for again: the laid edge stays as it is meanwhile. */
  const restLines = (ms = 180) => {
    window.clearTimeout(lines.current);
    lines.current = window.setTimeout(wholeLines, ms);
  };
  const settleLines = () => {
    // While the conversation moves (a scroll, a stream's follow) no line stands still to end on: the head keeps its
    // soft fade, under which a passing line dims whole (a clean edge there sliced glyphs in two as they passed).
    dropHead();
    restLines();
  };
  /**
   * review r10 M3: while the view moves the ink over the bar is its plain zone, written here once a frame with no
   * probe and no layout read: gone at the end (after the jump key it cut the newest line until the view had stood
   * still), the key's zone from the key's first frame (S2: the key never stands on words). The extension to a line's
   * edge is the at-rest measure's alone.
   */
  const moveCover = (gap: number) => {
    if (footBase.current === null) return;
    putCover(coverHeight(footBase.current, plainZone({ gap, jump: jumpShown.current, following: atBottom.current })));
  };
  const linesApi = useRef({ settle: settleLines, rest: () => restLines(), after: (_ms: number) => {}, stream: () => false as boolean });
  linesApi.current = {
    stream: streamOwns,
    settle: settleLines,
    rest: () => restLines(),
    after: (ms: number) => {
      // (the pane's place is stale until then)
      window.clearTimeout(late.current);
      late.current = window.setTimeout(wholeLines, ms);
    },
  };
  useEffect(() => () => window.clearTimeout(late.current), []);
  // (a turn that ended under a following view: the edge it was not given while it streamed is laid now)
  useEffect(() => {
    if (!busy) linesApi.current.rest();
  }, [busy]);
  useEffect(() => () => window.clearTimeout(lines.current), []);
  const frame = useRef(0);
  // While the person moves the conversation, the prompt bar drops its blur (drawn again every frame otherwise); at rest it is
  // glass again. The follow's own scroll never sheds it (cook r09): only the field lies under the bar then, so the pane
  // kept its blur at no extra cost, and the swap to an opaque grey slab mid-stream read as a change of material.
  const moving = useRef(0);
  const onScroll = () => {
    if (!frame.current) frame.current = requestAnimationFrame(measure);
    const own = Math.abs((scroller.current?.scrollTop ?? 0) - travel.current.wrote) < 1;
    // (cook r12: the conversation's own scroll while a turn streams under it: the stream's head keeps the edge)
    if (own && streamOwns()) restLines();
    else settleLines();
    const chat = scroller.current?.parentElement;
    if (!chat) return;
    // (r09 review #1: whatever `moving` says: after a touch the follow's own scroll kept the bar opaque for the stream)
    if (own) return;
    // (the reader's own scroll, a momentum's too: when it last moved the view)
    touch.current.moved = performance.now();
    if (!moving.current) chat.setAttribute('data-moving', '');
    clearTimeout(moving.current);
    moving.current = window.setTimeout(() => {
      moving.current = 0;
      chat.removeAttribute('data-moving');
    }, 200);
  };
  // Read once per frame, not once per scroll event.
  const measure = () => {
    frame.current = 0;
    const el = scroller.current;
    if (!el) return;
    const r = rangeRef.current;
    const w = winRef.current;
    const ks = keysRef.current;
    const sp = w ? heights.of(ks, r) : { top: 0, bottom: 0 };
    const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
    const byHand = touch.current.down || performance.now() - touch.current.at < 1200;
    // At the newest only where the newest is: the window reaches it and nothing waits after it.
    const newest = r.hi >= ks.length && !gappedRef.current;
    atBottom.current = keepsEnd(atBottom.current, { gap, newest, byHand, top: el.scrollTop, lastTop: lastTop.current });
    lastTop.current = el.scrollTop;
    jumpShown.current = gap > 600 || !newest;
    setShowJump(jumpShown.current);
    moveCover(gap);
    if (el.scrollTop - sp.top < 600 && !anchor.current) {
      if (r.lo > 0) {
        anchor.current = { h: el.scrollHeight, top: el.scrollTop };
        if (!w && countRef.current + PAGE <= MOUNT_MAX) setCount((c) => c + PAGE);
        else {
          record();
          setWin(growUp(ks, r));
        }
      } else olderRef.current();
    } else if (gap - sp.bottom < 600) {
      if (w && r.hi < ks.length) {
        record();
        setWin(growDown(ks, r));
      } else {
        // At the end of what is here: the next page comes (opened far back), and the oldest turns give way past the cap.
        if (gappedRef.current) newerRef.current();
        const t = w ? trimTop(ks, r) : null;
        if (t) {
          record();
          setWin(t);
        }
      }
    }
  };

  // Scrolling up past what the phone holds asks the desktop for the page before (kept in place: no jump).
  const loadOlder = () => {
    if (olderBusy.current || !cursor || start > 0) return;
    olderBusy.current = true;
    setOlder(true);
    void fetchOlder(id)
      .then((pages) => {
        const sc = scroller.current;
        if (!pages.length || !sc) return;
        const a = (anchor.current = { h: sc.scrollHeight, top: sc.scrollTop });
        let added = 0;
        for (const r of pages) {
          applyOlder(id, r);
          added += r.page.items.length;
        }
        if (!winRef.current) setCount((c) => Math.min(MOUNT_MAX, c + added));
        // Steps that went into a folded line add no height: then nothing moves and the next scroll may ask again.
        requestAnimationFrame(() => requestAnimationFrame(() => anchor.current === a && (anchor.current = null)));
      })
      .catch(() => {})
      .finally(() => {
        olderBusy.current = false;
        setOlder(false);
      });
  };
  const olderRef = useRef(loadOlder);
  olderRef.current = loadOlder;

  // Read on toward the newest from a message far back: the page after the last one here (below: nothing on screen moves).
  const loadNewer = () => {
    if (newerBusy.current || !gappedRef.current) return;
    // What is mounted stays where it is while pages land after it (without a window it would follow the newest of them).
    if (!winRef.current) {
      const r = rangeRef.current;
      const ks = keysRef.current;
      if (ks.length) setWin({ lo: ks[r.lo], hi: r.hi >= ks.length ? null : ks[r.hi] });
    }
    newerBusy.current = true;
    void fetchNewer(id)
      .catch(() => {})
      .finally(() => (newerBusy.current = false));
  };
  const newerRef = useRef(loadNewer);
  newerRef.current = loadNewer;

  // Sending scrolls to the newest (not while a window far back is being read: sending closes it first).
  const newestTurn = useMemo(() => {
    for (let i = turns.length - 1; i >= 0; i--) if (turns[i].kind === 'turn') return turns[i];
    return undefined;
  }, [turns]);
  // Only a message the person sent, newer than the one followed last: a turn a notification or a
  // background tool began, or a rewind that leaves an older message last, leaves a reader scrolled up where they are.
  const sent = useMemo(() => newestSent(roots, sessionData(getState(), id).items), [roots, id]);
  const followed = useRef(sent);
  useEffect(() => {
    const prev = followed.current;
    followed.current = sent;
    if (!followSent(prev, sent)) return;
    // Only a message this phone sent or steered just now (lib/follow.ts): a queued one the desktop
    // starts, or one from another client, leaves the reader where they are.
    if (!takeSentHere(id)) return;
    if (goal.current || gappedRef.current || (winRef.current && winRef.current.hi !== null)) return;
    atBottom.current = true;
    toBottom(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sent?.id, toBottom]);

  // Opened at a place: the turns that hold it are mounted, and it comes to the top of the screen, lit
  // for a moment. Waits for the desktop's page (not the cached one); a message far back comes as a
  // page around it (never every page between) and a window of turns around it is mounted. One the chat
  // no longer has, or that cannot be reached, is said so.
  const goal = useRef<{ at: string; seq?: number; find?: string } | null>(at ? { at, seq, find } : null);
  const [aim, setAim] = useState(0);
  // The item looked for, while the folds around it open (the turn that holds it is told).
  const [reveal, setReveal] = useState<string>();
  useEffect(() => {
    if (!at) return;
    goal.current = { at, seq, find };
    setAim((n) => n + 1);
  }, [at, seq]);
  const fresh = useStore((st) => !!st.data[id] && !st.data[id].cached);
  // The whole chat replaced (the newest page again, or a page around a message): what is mounted starts over.
  const lastEpoch = useRef(epoch);
  useEffect(() => {
    if (lastEpoch.current === epoch) return;
    lastEpoch.current = epoch;
    heights.clear();
    if (goal.current) return;
    setWin(null);
    setCount(PAGE);
  }, [epoch]);
  useEffect(() => {
    const g = goal.current;
    if (!g || !fresh) return;
    let live = true;
    const frames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const missed = () => setState({ toast: { text: 'That message is no longer in this chat.', level: 'info', at: Date.now() } });
    void (async () => {
      const target = g.at;
      if (target !== 'turn' && (await openAt(id, target).catch(() => 'gone' as const)) === 'gone') {
        if (!live) return;
        goal.current = null;
        return missed();
      }
      // Two frames: the pages just added are grouped and drawn.
      await frames();
      if (!live) return;
      const all = groupsRef.current;
      const idx = target === 'turn' ? all.findLastIndex((x) => x.kind === 'turn') : all.findIndex((x) => (x.kind === 'turn' ? x.ids.includes(target) : x.id === target));
      if (idx < 0) {
        goal.current = null;
        if (target !== 'turn') missed();
        return;
      }
      const r = rangeRef.current;
      if (target !== 'turn') {
        // Only the turns around it: a few before, more after (read on toward the newest); pages that land later never move them.
        setWin(around(keysRef.current, idx));
        await frames();
        if (!live) return;
      } else if (idx < r.lo || idx >= r.hi) {
        if (!winRef.current && all.length - idx <= MOUNT_MAX) setCount(all.length - idx + 2);
        else setWin(around(keysRef.current, idx));
        await frames();
        if (!live) return;
      }
      const sc = scroller.current;
      const group = all[idx];
      const exact = () => (sc && target !== 'turn' ? sc.querySelector<HTMLElement>(`[data-id="${CSS.escape(target)}"]`) : null);
      let hitEl = exact();
      // Folded away (a note of a finished turn, a step in a checkpoint): the folds around it open, and
      // it is waited for (bounded) before anything scrolls; the turn stands in only when it never comes.
      if (target !== 'turn' && !hitEl) {
        setReveal(target);
        for (let n = 0; n < REVEAL_FRAMES && !hitEl; n++) {
          await new Promise((r) => requestAnimationFrame(r));
          if (!live) return;
          hitEl = exact();
        }
        // The steps it is in may still be unfolding: their height settles before it is measured.
        if (hitEl) await new Promise((r) => window.setTimeout(r, REVEAL_SETTLE_MS));
        if (!live) return;
      }
      const turnEl = sc?.querySelector<HTMLElement>(`[data-turn="${CSS.escape(group.key)}"]`);
      const el = hitEl || turnEl;
      goal.current = null;
      setReveal(undefined);
      if (!sc || !el) return;
      const topOf = () => el.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop;
      // The newest turn, short enough to read whole: the newest line stays in view as always.
      if (target === 'turn' && el.offsetHeight < sc.clientHeight - 140) {
        atBottom.current = true;
        return toBottom();
      }
      atBottom.current = false;
      // Turns off screen are not laid out (content-visibility): there first, then measured where it is drawn.
      sc.scrollTo({ top: Math.max(0, topOf() - 84), behavior: 'auto' });
      await frames();
      if (!live) return;
      const top = topOf();
      // The words searched for, in a long message: they come into view (a third down) and are lit.
      let hit = target !== 'turn' && g.find ? findWords(el, g.find) : null;
      let place: HTMLElement = el;
      // Not in what the phone got of it (a long text comes cut): the item is fetched whole, shown
      // whole, and the words looked for again; still not there, its top is shown as before.
      if (target !== 'turn' && g.find && wholeForFind(sessionData(getState(), id).items[target], !!hit)) {
        const whole = await fetchItem(id, target).catch(() => null);
        if (!live) return;
        if (whole) {
          applyFull(id, whole.item);
          await frames();
          if (!live) return;
          place = exact() ?? el;
          hit = findWords(place, g.find);
        }
      }
      const rect = hit?.getBoundingClientRect();
      const y = rect && rect.height ? rect.top - sc.getBoundingClientRect().top + sc.scrollTop - sc.clientHeight * 0.32 : top - 84;
      sc.scrollTo({ top: Math.max(0, Math.min(y, top - 84 + Math.max(0, place.offsetHeight - 120))), behavior: 'auto' });
      if (target !== 'turn') {
        place.setAttribute('data-flash', '');
        window.setTimeout(() => place.removeAttribute('data-flash'), 1600);
        if (hit) lightWords(hit);
      }
    })();
    return () => {
      live = false;
      setReveal(undefined);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aim, fresh, id]);

  return (
    <>
    <div
      className="thread"
      data-head-scroller
      ref={scroller}
      onScroll={onScroll}
      onTouchStart={pressed}
      onTouchEnd={(e) => onLift(e.nativeEvent)}
      onTouchCancel={(e) => onLift(e.nativeEvent)}
    >
      <div className="thread-content" ref={content}>
        {(start > 0 || cursor) && (
          <div className="thread-more" aria-busy={older || undefined}>
            {older ? <Ring size={13} /> : <span className="thread-more-line" />}
          </div>
        )}
        {space.top > 0 && <div className="thread-space" style={{ height: space.top }} aria-hidden />}
        {turns.length === 0 && !standIn && <p className="empty thread-empty">Send a message to start.</p>}
        {shown.map((g) =>
          g.kind === 'turn' ? (
            <TurnGuard key={g.key} id={g.key} turn={g}>
              <TurnView sid={id} turn={g} newest={g === newestTurn && !standIn} reveal={reveal && g.ids.includes(reveal) ? reveal : undefined} />
            </TurnGuard>
          ) : (
            <TurnGuard key={g.key} id={g.key} turn={g}>
              <div data-turn={g.key}>
                <ItemRow sid={id} id={g.id} />
              </div>
            </TurnGuard>
          ),
        )}
        {space.bottom > 0 && <div className="thread-space" style={{ height: space.bottom }} aria-hidden />}
        {gapped && (
          <div className="thread-more" aria-hidden>
            <span className="thread-more-line" />
          </div>
        )}
        {!gapped &&
          range.hi >= keys.length &&
          layout.queued.map((q) => (
            <TurnGuard key={q} id={q} turn={q}>
              <ItemRow sid={id} id={q} queued />
            </TurnGuard>
          ))}
        {!gapped && range.hi >= keys.length && standIn && <StandIn key={standIn.packet.submitId} text={standIn.packet.text} images={standIn.packet.attachments ?? []} />}
        {!gapped && range.hi >= keys.length && !busy && !standIn && <BackgroundLine id={id} />}
        {/* The prompt bar lies over the conversation (2.21): this much room after the last line, so it can scroll out from under the glass. */}
        <div className="thread-foot" aria-hidden />
      </div>
    </div>
      {/* cook r10: the ink over the bar, laid to a whole line's edge at rest (lib/whole-lines.ts) */}
      <i className="thread-cover" ref={cover} aria-hidden />
      {/* The jump key has its own lane: over the foot's light, above the prompt bar's right end (2.35). */}
      <AnimatePresence>
        {showJump && (
          <motion.button
            type="button"
            className="jump glass-liquid"
            aria-label="Jump to the newest"
            initial={{ opacity: 0, y: 10, scale: 0.85 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.85 }}
            transition={SNAP}
            whileTap={{ scale: 0.9 }}
            onClick={() => {
              haptic('tap');
              atBottom.current = true;
              // From a window far back: the newest again (the pages after it fetched as one newest page).
              if (gappedRef.current) void closeGap(id).catch(() => {});
              else if (winRef.current) {
                setWin(null);
                setCount(PAGE);
              }
              toBottom(true);
            }}
          >
            <Icon name="down" size={18} />
          </motion.button>
        )}
      </AnimatePresence>
    </>
  );
}

/**
 * Since when a chat's background work runs, and how many of its running commands are monitors: read
 * from the loaded steps when the chat's own counts change, and again every few seconds (the steps of
 * an older page load later). Never in a store selector: a selector runs on every write to the store,
 * and both readings walk every loaded step. As selectors they made three such walks per streamed
 * event while a chat with background work was open (2.22's first build: about twice 2.21's script
 * time on opening such a chat, in the profiles of 27 Nov).
 */
function useBackground(id: string): { since?: number; monitors: number } {
  // The chat's own counts as one short string: what the readings below depend on, at no cost per write.
  const key = useStore((st) => {
    const s = st.sessions[id];
    return s ? `${s.status}|${s.background ?? 0}|${s.commands ?? 0}|${s.tracked ?? 0}|${s.trackedSince ?? 0}` : '';
  });
  const tick = Math.floor(useNow() / BACKGROUND_EVERY_MS);
  return useMemo(() => {
    const st = getState();
    const s = st.sessions[id];
    if (!key || !s) return { monitors: 0 };
    const items = sessionData(st, id).items;
    return { since: backgroundSince(s, items), monitors: s.commands ? runningMonitors(items) : 0 };
    // `key` and `tick` say when to read again; the store is read as it stands then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, key, tick]);
}
/** How often the loaded steps are read again for `useBackground` with nothing else changed (ms). */
const BACKGROUND_EVERY_MS = 5000;

/** Under the conversation once the chat's own turn has ended while sub-agents or background commands it started still work. */
function BackgroundLine({ id }: { id: string }) {
  // The desktop's last line (timeline/Tail.tsx), in the shared words (`tailLabel`): "2 sub-agents
  // working", "Waiting for 1 background command", a single tracked job by its own title, with how long
  // the oldest of it has run where that is known (a job's start is the bridge's; the phone has the
  // commands' and sub-agents' own steps only when they are loaded).
  const s = useStore((st) => st.sessions[id]);
  const { since, monitors } = useBackground(id);
  // The header's own clock (`WorkWords`) and a job's row tick by the second: on a slower tick this line
  // stood a minute behind them ("18m" under a row that said "19m").
  const now = useSecond(true);
  const serving = servingLabel(s ?? {});
  if (!s) return null;
  const c = workCounts(s);
  const label = s.until?.phase === 'checking' ? 'Running the check' : tailLabel({ agents: c.agents, commands: c.commands, monitors, jobs: c.jobs, jobTitle: s.trackedTitle });
  if (!label) return serving ? <ServingLine label={serving} since={s.servingSince} /> : null;
  const ran = since && now - since >= 1000 ? waited(now - since) : '';
  return (
    <button type="button" className="bg-line" aria-label={`${label}${ran ? `, ${ran}` : ''}. What works now`} onClick={() => (haptic('tap'), openWorkSheet(id))}>
      <span className="work-ind">
        <Tiles size={13} />
      </span>
      <span className="bg-line-text">{label}</span>
      {ran && <span className="bg-line-time num">{ran}</span>}
    </button>
  );
}

function ServingLine({ label, since }: { label: string; since?: number }) {
  const now = useNow();
  return <div className="bg-line" role="status">{label}{since && now - since >= 1000 ? ` · ${waited(now - since)}` : ''}</div>;
}

/** The first place in a message where a searched word stands (a range over it, in the text's own offsets: lib/find.ts), or null. */
function findWords(el: HTMLElement, find: string): Range | null {
  const words = searchWords(find);
  if (!words.length) return null;
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const [hit] = matchRanges(n.nodeValue ?? '', words);
    if (!hit) continue;
    const r = document.createRange();
    r.setStart(n, hit[0]);
    r.setEnd(n, hit[1]);
    return r;
  }
  return null;
}

/** The words lit for a moment (the CSS highlight API: nothing in the page changes). */
function lightWords(r: Range) {
  const reg = (globalThis as { CSS?: { highlights?: Map<string, unknown> } }).CSS?.highlights;
  const H = (globalThis as { Highlight?: new (...r: Range[]) => unknown }).Highlight;
  if (!reg || !H) return;
  reg.set('sable-hit', new H(r));
  window.setTimeout(() => reg.delete('sable-hit'), 2600);
}

function ThreadSkeleton() {
  return (
    <div className="thread-skel-body" aria-hidden>
      <span className="skel skel-bubble" />
      <span className="skel skel-line" style={{ width: '42%' }} />
      <span className="skel" style={{ width: '88%' }} />
      <span className="skel" style={{ width: '76%' }} />
      <span className="skel" style={{ width: '82%' }} />
      <span className="skel" style={{ width: '54%' }} />
    </div>
  );
}

/** A link as a person reads it: the host bright, the rest quiet (and cut, never wrapped). */
function linkParts(url: string) {
  try {
    const u = new URL(url);
    return { host: u.host.replace(/^www\./, ''), rest: `${u.pathname === '/' ? '' : u.pathname}${u.search}` };
  } catch {
    return { host: url, rest: '' };
  }
}

/**
 * Claude's Remote Control for this chat: the agent's mark in its well, the switch, where it stands
 * (a dot in the state's tone), and once there is a link: the link as one row (a tap copies it) and the
 * ivory key that opens it in Claude.
 */
function RemoteSheet({ id, open, onClose }: { id: string; open: boolean; onClose: () => void }) {
  const s = useStore((st) => st.sessions[id]);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(t);
  }, [copied]);
  if (!s) return null;
  const on = !!s.options?.remoteControl;
  const r = s.remote;
  const toggle = async () => {
    setBusy(true);
    haptic('select');
    try {
      await conn.call('session.setOptions', { sessionId: id, options: { remoteControl: !on } });
    } catch (err) {
      haptic('deny');
      setState({ toast: { text: (err as Error).message, level: 'error', at: Date.now() } });
    } finally {
      setBusy(false);
    }
  };
  const tone = !on ? 'off' : (r?.tone ?? 'waiting');
  const status = !on ? 'Off' : (r?.status ?? 'Starting');
  const link = r?.url ? linkParts(r.url) : null;
  return (
    <Sheet open={open} onClose={onClose} label="Remote control">
      <div className="rc">
        <div className="rc-head">
          <span className="rc-mark" data-on={on || undefined}>
            <ProviderMark provider={s.provider} size={24} />
          </span>
          <div className="rc-titles">
            <h2 className="rc-title">Remote control</h2>
            <p className="rc-status" data-tone={tone}>
              {on && !r ? <Ring size={11} /> : <i className="rc-dot" />}
              <span>{status}</span>
            </p>
          </div>
          <button type="button" className="rc-switch switch-row" onClick={() => void toggle()} disabled={busy} role="switch" aria-checked={on} aria-label="Remote control">
            <span className="switch" data-on={on || undefined}>
              <i />
            </span>
          </button>
        </div>
        <AnimatePresence initial={false}>
          {on && link && (
            <motion.div key="link" className="rc-body" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} transition={SNAP}>
              <button
                type="button"
                className="rc-link"
                aria-label={copied ? 'Link copied' : 'Copy the link'}
                onClick={() =>
                  void navigator.clipboard?.writeText(r!.url!).then(() => {
                    haptic('success');
                    setCopied(true);
                  })
                }
              >
                <Icon name="link" size={18} className="rc-link-glyph" />
                <span className="rc-url">
                  <span className="rc-host">{link.host}</span>
                  <span className="rc-rest">{link.rest}</span>
                </span>
                <span className="rc-copy" data-done={copied || undefined}>
                  {copied ? <Icon name="check" size={16} weight="bold" /> : <Icon name="copy" size={18} />}
                  <span>{copied ? 'Copied' : 'Copy'}</span>
                </span>
              </button>
              {r?.code && <div className="rc-code num">{r.code}</div>}
              <button type="button" className="btn btn-primary btn-lg btn-block" onClick={() => (haptic('tap'), openExternal(r!.url!))}>
                <Icon name="external" size={18} /> {s.provider === 'claude' ? 'Open in Claude' : 'Open link'}
              </button>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </Sheet>
  );
}
