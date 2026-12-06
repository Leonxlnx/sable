import { isRemote, mayCall } from '@/lib/remote';
import { lazy, memo, startTransition, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ComponentType, type ReactNode, type RefObject } from 'react';
import { AnimatePresence, cancelFrame, frame, motion, MotionConfig, useMotionValue, usePresence, type MotionValue, type Variants } from 'motion/react';
import { Launch, launchPlays } from '@/art/LaunchLayer';
import { LogoMark } from '@/art/Logo';
import { veil, veilCover, veilFramed, veilHeld, veilReveal, viewRise, type VeilRun } from '@/art/veil';
import { anchorCorrection, reducedMotion, uiZoom } from '@/lib/motion';
import { Home } from '@/features/home/Home';
import { handoffActive, handoffPhase, subscribeHandoff } from '@/features/home/handoff';
import { afterSend } from '@/features/composer/settle';
import { useOnboarding } from '@/features/onboarding/useOnboarding';
import { Sidebar } from '@/features/sidebar/Sidebar';
import { AgentWorkMark } from '@/features/session/WorkMark';
import { Icon } from '@/icons';
import { windowShell } from '@/lib/desktop';
import { baseName, formatTokens } from '@/lib/format';
import { clickIntent, keepsSelection, useClickChain } from '@/lib/click-chain';
import { goHome, openSettings, renameSession, toggleTriage } from '@/state/actions';
import { useActiveProvider, useHotkey } from '@/state/hooks';
import { SessionAccount } from '@/features/accounts';
import { WaitingCount } from '@/features/triage/WaitingCount';
import { watchLimitWarnings } from '@/features/usage/near-limit';
import { LaneMark } from '@/features/session/LaneMark';
import { ReviewMark } from '@/features/session/ReviewMark';
import { RaceMark, RaceTitle } from '@/features/race/RaceMark';
import { raceKey } from '@/features/race/race';
import { ChatMenu } from '@/features/export/ChatMenu';
import { shallow } from 'zustand/shallow';
import { useShallow } from 'zustand/react/shallow';
import { useLaggedStore } from '@/lib/lagged';
import { useTitleRoll } from './title-roll';
import { railTabAt } from '@/features/rail/tabs';
import { railOf } from '@/state/rail-memory';
import { isNarrow, onNarrowInputs } from '@/lib/narrow';
import { useStore } from '@/state/store';
import { IconButton, Tip, TipProvider, Toasts } from '@/ui';
import { CapabilitiesButton } from './Capabilities';
import { WebMark } from '@/features/web/WebMark';
import { AheadCtx, aheadWanted, mayBuildAhead, onAhead } from './ahead';
import { onOpenCue } from './open-cue';
import { soon } from '@/lib/after-frame';
import { loadSessionView, sessionViewNow } from './views';
import { WindowControls } from './WindowControls';
import { SideResize } from '@/features/sidebar/Resize';
import './app.css';

// Surfaces that are not part of the first paint load on demand (and are prefetched once idle).
/**
 * A surface that loads on demand. Once its chunk has loaded (it is warmed in idle time) the surface
 * mounts in the same render: through React.lazy its first render would suspend even then, and a
 * suspended boundary is revealed about 300 ms later, so the first Ctrl+K, Settings, History or side
 * panel of a run opened a third of a second after the key. Decided once per mount, so a surface
 * never switches between the two.
 */
function onDemand<M, P extends object>(load: () => Promise<M>, pick: (m: M) => ComponentType<P>) {
  let mod: M | null = null;
  let pending: Promise<M> | null = null;
  const get = () =>
    (pending ??= load().then(
      (m) => (mod = m),
      (err) => {
        pending = null;
        throw err;
      },
    ));
  const Later = lazy(() => get().then((m) => ({ default: pick(m) as ComponentType<object> }))) as unknown as ComponentType<P>;
  function Part(props: P) {
    const [now] = useState(() => mod);
    if (now) {
      const Now = pick(now);
      return <Now {...props} />;
    }
    return <Later {...props} />;
  }
  return { load: get, Part };
}
const palette = onDemand(() => import('@/features/palette/Palette'), (m) => m.Palette);
const history = onDemand(() => import('@/features/history/History'), (m) => m.History);
const settings = onDemand(() => import('@/features/settings/Settings'), (m) => m.Settings);
const picker = onDemand(() => import('@/features/projects/ProjectPicker'), (m) => m.ProjectPicker);
const rail = onDemand(() => import('@/features/rail/Rail'), (m) => m.Rail);
const triage = onDemand(() => import('@/features/triage/Triage'), (m) => m.Triage);
const loadPalette = palette.load;
const loadHistory = history.load;
const loadSettings = settings.load;
const loadPicker = picker.load;
const loadRail = rail.load;
const loadTriage = triage.load;
const Palette = palette.Part;
const History = history.Part;
const Settings = settings.Part;
const ProjectPicker = picker.Part;
const Rail = rail.Part;
const Triage = triage.Part;
const loadRace = () => import('@/features/race/RaceView');
const RaceView = lazy(() => loadRace().then((m) => ({ default: m.RaceView })));
const LAZY_PART = {
  SessionView: lazy(() => loadSessionView().then((m) => ({ default: m.SessionView }))),
  SessionDock: lazy(() => loadSessionView().then((m) => ({ default: m.SessionDock }))),
  SessionLight: lazy(() => loadSessionView().then((m) => ({ default: m.SessionLight }))),
};

/**
 * A part of the session view. Its chunk is warmed on home, and once it has loaded the part mounts
 * in the same render: through React.lazy its first render would suspend even then, and a suspended
 * boundary is revealed up to 300 ms later (the first message from home would wait for it). Decided
 * once per mount, so a part never switches between the two.
 */
function SessionPart({ part, sessionId }: { part: keyof typeof LAZY_PART; sessionId: string }) {
  const [mod] = useState(sessionViewNow);
  if (mod) {
    const Now = mod[part];
    return <Now sessionId={sessionId} />;
  }
  const Later = LAZY_PART[part];
  return (
    <Suspense fallback={null}>
      <Later sessionId={sessionId} />
    </Suspense>
  );
}
const Onboarding = lazy(() => import('@/features/onboarding/Onboarding').then((m) => ({ default: m.Onboarding })));

/**
 * A window too narrow for three columns (about 1060 CSS px) keeps two: while the side panel is open there,
 * the sidebar steps aside without forgetting that it was open, and comes back when the panel closes.
 * Showing it again from the top bar closes the panel instead.
 */
function useNarrow(): boolean {
  const zoom = useStore((s) => s.settings.fontScale);
  const railOpen = useStore((s) => s.ui.railOpen);
  const [narrow, setNarrow] = useState(isNarrow);
  useEffect(() => {
    // A crossing by the window (a resize, the Interface size) snaps; one by the sidebar's own width eases.
    const on = (snap: boolean) => {
      const now = isNarrow();
      if (snap && lastNarrow !== null && now !== lastNarrow) snapSide();
      lastNarrow = now;
      setNarrow(now);
    };
    on(true);
    return onNarrowInputs((cause) => on(cause === 'window'));
  }, [zoom]);
  // Every input of `isNarrow` is followed above, so this state is what the live readers
  // (freezeForRail, railSteps, the sidebar's toggle) read; read once more as the panel opens or closes.
  useEffect(() => {
    lastNarrow = isNarrow();
    setNarrow(lastNarrow);
  }, [railOpen]);
  return narrow;
}

let lastNarrow: boolean | null = null;
let snapTimer = 0;

/**
 * The window crossed the line for three columns (a resize, the Interface size): the sidebar steps
 * aside or comes back in the frame of the resize, with no transition of its own (`.app[data-snap]`,
 * app.css). Eased, its column took a third of a second to go while the panel already had its wider
 * width back: the conversation stood 330 px wide meanwhile. The window's own change is the motion.
 */
function snapSide() {
  const app = document.querySelector<HTMLElement>('.app');
  if (!app) return;
  app.dataset.snap = '';
  window.clearTimeout(snapTimer);
  // Longer than the column's transition, so nothing eases after the commit lands.
  snapTimer = window.setTimeout(() => delete app.dataset.snap, 600);
}

/** Whether the sidebar is shown: open, and not stepped aside for the panel in a narrow window. */
export function useSidebarShown(): boolean {
  const open = useStore((s) => s.ui.sidebarOpen);
  const squeezed = useStore((s) => s.ui.railOpen && !!s.ui.activeSessionId && !!s.sessions[s.ui.activeSessionId]);
  const narrow = useNarrow();
  return open && !(narrow && squeezed);
}

/** Mounts a lazy surface the first time it is asked for, then keeps it (so its exit animations run). */
function Deferred({ when, children }: { when: boolean; children: ReactNode }) {
  const [seen, setSeen] = useState(when);
  if (when && !seen) setSeen(true);
  return seen ? <Suspense fallback={null}>{children}</Suspense> : null;
}

/**
 * How the stage changes views:
 * - `swap` (session to session, session to home, home to a session from the list): the old view
 *   dissolves into the ground through the dither veil, the new one resolves out of it and rises a
 *   few pixels. The veil starts covering in the frame of the input, before the new view is built
 *   (`useShownView`); the views switch when it is solid, by animations on the veil's own clock
 *   (`veilReveal`), never by this file's script: nothing here animates them in a swap.
 * - `handoff` (the first message sent from home): the composer flies to the dock (handoff.ts), the
 *   conversation fades in around it, and the home field lingers just long enough for the send's
 *   wave to cross it.
 * - `enter` (the first view, under the launch): no fade here; the launch and Home compose the arrival.
 * - `fade` (reduced motion, in place of a swap): a short crossfade, nothing moves.
 */
type ViewMode = 'swap' | 'handoff' | 'enter' | 'fade';
const EASE = [0.16, 1, 0.3, 1] as const;
const STILL = { opacity: 1, y: 0, transition: { duration: 0 } } as const;
const VIEW: Variants = {
  initial: (m: ViewMode) => (m === 'handoff' || m === 'fade' ? { opacity: 0 } : { opacity: 1 }),
  animate: (m: ViewMode) =>
    m === 'fade'
      ? { opacity: 1, y: 0, transition: { duration: 0.14 } }
      : m === 'swap'
      ? STILL
      : m === 'handoff'
        ? { opacity: 1, y: 0, transition: { duration: 0.32, delay: 0.08, ease: EASE } }
        : { opacity: 1, y: 0, transition: { duration: 0 } },
  exit: (m: ViewMode) =>
    m === 'fade'
      ? { opacity: 0, transition: { duration: 0.14 } }
      : m === 'swap'
      ? // Kept in the page by `HoldForVeil` until the veil is solid; the veil's clock hides it.
        STILL
      : m === 'handoff'
        ? // Holds while the wave from the send key crosses the field, then lets go: long enough
          // that its last light is still going down as the session's horizon starts to come up
          // (the stage is never plain black between the two).
          { opacity: 0, transition: { duration: 0.9, ease: [0.45, 0, 0.6, 0.6] } }
        : { opacity: 0, transition: { duration: 0.16 } },
};

/**
 * The window's first frame is the launch over an empty frame; the sidebar and the stage's view
 * mount right after it. On a large profile their first render and layout hold the page for a moment,
 * and the launch's light (drawn in a worker) is on screen meanwhile instead of after it. Without the
 * launch (automated development pages) everything mounts at once, as before.
 */
function useBuilt(): boolean {
  const [built, setBuilt] = useState(() => !launchPlays());
  useEffect(() => {
    if (built) return;
    const go = () => setBuilt(true);
    // After the frame that shows the launch; the timer in case no frame comes (a window not drawn).
    const raf = requestAnimationFrame(() => window.setTimeout(go, 0));
    const t = window.setTimeout(go, 150);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(t);
    };
  }, [built]);
  return built;
}

/** What the stage shows: a chat, a race or home (no key before the app is there). */
interface StageView {
  key: string | null;
  sessionId: string | null;
  raceId: string | null;
}

/** The veil's run for the change of view under way: what leaves stays in the page until it is solid. */
let swapRun: VeilRun | null = null;
/** The longest a view on its way out waits for the veil to be solid (ms): a cover is solid in about 80. */
const HOLD_CAP_MS = 1500;

/**
 * What stands on the solid veil when a chat takes long to be there (a long one read from disk, a
 * first open while the view's code loads): the shape of a conversation in the column's own
 * measures, quiet, never a spinner. Unseen for the first 150 ms after the veil is solid (veil.ts).
 */
function waitingChat(): HTMLElement {
  const el = document.createElement('div');
  el.className = 'stage-wait';
  // A message, an answer of a few lines, a message, an answer.
  // Widths through the CSSOM, never a style attribute: a page under a strict style policy (the desktop's
  // interface in a paired browser, web access) refuses those.
  const lines = (widths: number[]) => `<div class="stage-wait-text">${widths.map((w) => `<i class="skel" data-w="${w}"></i>`).join('')}</div>`;
  el.innerHTML = `<div class="stage-wait-col"><i class="skel stage-wait-card"></i>${lines([92, 86, 64])}<i class="skel stage-wait-card" data-short></i>${lines([88, 94, 79, 46])}</div>`;
  for (const i of el.querySelectorAll<HTMLElement>('[data-w]')) i.style.width = `${i.dataset.w}%`;
  return el;
}

/**
 * A chat whose conversation is in the window (kept, or its snapshot already here): its view is
 * built in one task, so the change to it is the quick one (veil.ts `VEIL_QUICK`): the old chat
 * shows through the dither while the new one is built, the two switch the frame it is there, and
 * the stage is never blank. Everything else (a chat still to be read, home, a race) keeps the full
 * cover and its waiting state.
 */
const warmChat = (id: string | null | undefined) => !!id && !!useStore.getState().data[id]?.loaded;

/** The veil has gone and no other is on its way: the dock is no longer held above it. */
function settle(el: HTMLElement) {
  if (!veilHeld(el)) el.removeAttribute('data-session-swap');
}

/** A cover that has nothing to switch (the change it began for never came) opens again. */
function lift(el: HTMLElement | null) {
  if (el) void veilReveal(el).done.then(() => settle(el));
}

/**
 * Inside a stage view: once it is on its way out, keeps it in the page until the veil of the change
 * that sends it away is solid (the veil's own clock has hidden it by then). In the other modes it
 * holds nothing: the view's own exit decides.
 */
function HoldForVeil() {
  const [present, safeToRemove] = usePresence();
  useEffect(() => {
    if (present) return;
    let live = true;
    const go = () => live && safeToRemove?.();
    void (swapRun?.solid ?? Promise.resolve()).then(go);
    // Never held for good: AnimatePresence lets every view on its way out go only once all of them may,
    // so one that waited for ever would keep each view after it in the page (each a whole conversation).
    const cap = window.setTimeout(go, HOLD_CAP_MS);
    return () => {
      live = false;
      window.clearTimeout(cap);
    };
  }, [present, safeToRemove]);
  return null;
}

/**
 * The view the stage shows, which in a swap is one frame behind the view that was asked for.
 *
 * Building a conversation takes the page a while (tens of ms at best, some hundred for a long one),
 * and a veil started with it only begins once that work is over: the click had no answer until then,
 * and the views (switched by a script clock that had been running meanwhile) showed under the cover
 * while it was still closing. So a swap is two commits: the first changes nothing on the stage and
 * starts the cover, which is on screen in the next frame; the new view is built in a task after that
 * frame, under the cover, and the reveal follows on the cover's own clock (`veilReveal`).
 * A chat's row does the first of the two itself (open-cue.ts `openCued`): its click starts the cover
 * and asks for the chat one frame later, so a chat whose conversation is in the window is built in the
 * render that asks for it (`veilFramed`: the cover is on its way to the screen), the sidebar and the
 * top bar in the same commit. One task and one frame from the veil to the view, not three steps.
 * Every other change (the first view, a send from home, reduced motion, a chat that is gone) is
 * shown in the render that asks for it, as before.
 */
function useShownView(live: StageView, body: RefObject<HTMLElement | null>): { shown: StageView; mode: ViewMode } {
  const [shown, setShown] = useState(live);
  const mode = useRef<ViewMode>('enter');
  // The chat on the stage was removed (from another window, the phone): nothing to dissolve from.
  const gone = useStore((s) => !!shown.sessionId && !s.sessions[shown.sessionId]);
  if (live.key !== shown.key && (shown.key == null || live.key == null || gone || handoffActive() || reducedMotion())) {
    mode.current = shown.key == null ? 'enter' : handoffActive() ? 'handoff' : 'fade';
    setShown(live);
  } else if (live.key !== shown.key && !!shown.sessionId && warmChat(live.sessionId) && veilFramed(body.current)) {
    // The cover began a frame ago (a row's click) and the conversation is in the window: built now, under it.
    mode.current = 'swap';
    setShown(live);
  } else if (live.key === shown.key && (live.sessionId !== shown.sessionId || live.raceId !== shown.raceId)) {
    // The same view under another name of its parts (before the app is there): no change of view.
    setShown(live);
  }

  // The new view is in the page: the veil uncovers it, and switches the views when it is solid.
  const last = useRef(shown);
  useLayoutEffect(() => {
    const was = last.current;
    last.current = shown;
    if (was.key === shown.key) return;
    const el = body.current;
    if (mode.current !== 'swap' || !el) {
      swapRun = null;
      // A cover a row's press had started, and the view changed another way (its chat was removed): it lifts.
      if (veilHeld(el)) lift(el);
      return;
    }
    // The dock and the band of light outlive a change between chats: they come and go with home only.
    const chat = (v: StageView) => !!v.sessionId;
    // (A view built ahead of another chat's click is neither what goes nor what comes.)
    const parts = [...el.querySelectorAll<HTMLElement>(':scope > [data-view]:not([data-ahead])')];
    const side = (v: HTMLElement) => v.dataset.view === 'dock' || v.dataset.view === 'light';
    const show = parts.filter((v) => (side(v) ? !chat(was) && chat(shown) : v.dataset.view === shown.key));
    const hide = parts.filter((v) => (side(v) ? chat(was) && !chat(shown) : v.dataset.view !== shown.key));
    // A chat still being read shows its own skeleton (Timeline.tsx `Reading`): the veil's waiting state goes
    // with the veil as ever. (0.2.38 kept the veil's on top for the view's to take over; never proven in a
    // film, it is out again: a plain skeleton that comes and is replaced by the conversation is enough.)
    // A conversation resolves in its place, never rising: its text stands still from its first frame (veil.ts `viewRise`).
    // One that opens on a widget drawn for the first time keeps the cover until the widget has its height (veil.ts `veilHold`).
    const run = veilReveal(el, { hide, show, rise: viewRise(shown.key), waiting: shown.sessionId ? waitingChat : undefined });
    swapRun = run;
    void run.done.then(() => swapRun === run && settle(el));
  }, [shown, body]);

  // Another view was asked for: the cover starts now, the view is built after the frame that shows it.
  useLayoutEffect(() => {
    const el = body.current;
    if (live.key === shown.key) {
      // Asked for and taken back before it was built: the cover lifts off what is still there.
      if (veilHeld(el)) lift(el);
      return;
    }
    if (shown.key == null || live.key == null) return;
    mode.current = 'swap';
    // Session to session: the dock stays above the veil, so only the conversation dissolves.
    el?.toggleAttribute('data-session-swap', shown.key !== 'home' && live.key !== 'home');
    // (Already on when the row's press started it, open-cue below.)
    if (!veilHeld(el)) veilCover(el, { waiting: live.sessionId ? waitingChat : undefined, quick: !!shown.sessionId && warmChat(live.sessionId) });
    // Behind the frame that shows the cover, ahead of timers (after-frame.ts).
    let stop = () => {};
    const raf = requestAnimationFrame(() => {
      stop = soon(() => setShown(live));
    });
    // A window that draws no frame (hidden, minimised) changes its view all the same.
    const cap = window.setTimeout(() => setShown(live), 150);
    return () => {
      cancelAnimationFrame(raf);
      stop();
      window.clearTimeout(cap);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live.key, shown.key, body]);
  // A chat's row was pressed: the cover starts in that frame, whatever the chat needs before the
  // view can change (open-cue.ts). Should the view never change, the cover lifts again.
  const state = useRef({ live, shown });
  state.current = { live, shown };
  useEffect(() => {
    let timer = 0;
    const off = onOpenCue((id) => {
      const el = body.current;
      const now = state.current;
      if (!el || now.shown.key == null || now.live.key !== now.shown.key || id === now.shown.sessionId || reducedMotion() || handoffActive()) return;
      el.toggleAttribute('data-session-swap', now.shown.key !== 'home');
      const quick = !!now.shown.sessionId && warmChat(id);
      veilCover(el, { waiting: waitingChat, quick });
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const s = state.current;
        if (s.live.key === s.shown.key && veilHeld(el)) lift(el);
      }, 700);
      // A conversation in the window: the open waits for this cover's frame and builds the view under it.
      return quick;
    });
    return () => {
      off();
      window.clearTimeout(timer);
    };
  }, [body]);
  return { shown, mode: mode.current };
}

/**
 * The stage's views: the one it shows and, beside it, the view of the chat whose row the pointer
 * rests on, built ahead (ahead.ts). Both are children of one keyed list, so the view built ahead IS
 * the view once its chat opens: the same element, nothing mounted again. A component of its own, so a
 * view asked for ahead renders this list and nothing else of the app, in a transition: React yields
 * to input while it renders, and a pointer that has moved on by then abandons it.
 */
const StageViews = memo(function StageViews({ viewKey, sessionId, raceId, mode, swapping, opening }: { viewKey: string | null; sessionId: string | null; raceId: string | null; mode: ViewMode; swapping: boolean; opening: string | null }) {
  const [asked, setAsked] = useState<string | null>(aheadWanted);
  useEffect(() => onAhead((id) => startTransition(() => setAsked(id))), []);
  const ahead = useStore((s) =>
    asked && mayBuildAhead({ target: asked, shown: sessionId, opening, swapping, loaded: !!s.data[asked]?.loaded, status: s.sessions[asked]?.status, reduced: reducedMotion(), handoff: handoffActive() }) ? asked : null,
  );
  // One shape for both, whatever the view holds: the element built ahead stays as it becomes the view.
  // Built ahead it is inert: no key, no Tab and no pointer reaches it, and it is hidden from a screen
  // reader. The row's press takes the inertness off ahead of the click (ahead.ts `releaseAhead`).
  const view = (key: string, sid: string | null, rid: string | null, isAhead: boolean) => (
    <motion.div key={key} className="stage-view" data-view={key} data-ahead={isAhead || undefined} aria-hidden={isAhead || undefined} inert={isAhead} custom={mode} variants={VIEW} initial="initial" animate="animate" exit="exit">
      <HoldForVeil />
      <AheadCtx.Provider value={isAhead}>
        {sid ? (
          <SessionPart part="SessionView" sessionId={sid} />
        ) : rid ? (
          <Suspense fallback={null}>
            <RaceView raceId={rid} />
          </Suspense>
        ) : (
          <Home />
        )}
      </AheadCtx.Provider>
    </motion.div>
  );
  return (
    <AnimatePresence mode="popLayout" initial={false} custom={mode}>
      {viewKey == null ? null : view(viewKey, sessionId, raceId, false)}
      {ahead && ahead !== viewKey && view(ahead, ahead, null, true)}
    </AnimatePresence>
  );
});

export function App() {
  const ready = useStore((s) => s.ready);
  const conn = useStore((s) => s.conn);
  const activeId = useStore((s) => s.ui.activeSessionId);
  const sidebarOpen = useSidebarShown();
  const fontScale = useStore((s) => s.settings.fontScale);
  const setUi = useStore((s) => s.setUi);
  // The open session's id and title only: the shell must not re-render on every usage tick.
  const liveSession = useStore((s) => (activeId && s.sessions[activeId] ? activeId : null));
  const title = useStore((s) => (activeId ? s.sessions[activeId]?.title : undefined));
  const provider = useActiveProvider();
  // The launch (art/LaunchLayer.tsx) plays over the app from the window's first frame. The app itself
  // mounts the moment the bridge is ready, under it: nothing waits for the piece.
  const [launching, setLaunching] = useState(launchPlays);
  const endLaunch = useCallback(() => setLaunching(false), []);
  const launched = useRef(launching);
  const built = useBuilt();
  const booting = !ready;
  // First run: the welcome takes over the window; the app behind it waits, inert.
  const onboarding = useOnboarding(!booting);
  const stageBody = useRef<HTMLDivElement>(null);
  // The race view (features/race): both chats of a race side by side, while no session is open.
  const liveRace = useOpenRace(liveSession);
  const liveKey = booting || onboarding || !built ? null : (liveSession ?? (liveRace ? `race:${liveRace}` : 'home'));
  // What the stage shows: in a swap the view asked for is built one frame later, under the veil (useShownView).
  const { shown, mode: viewMode } = useShownView({ key: liveKey, sessionId: liveSession, raceId: liveRace }, stageBody);
  const { key: viewKey, sessionId, raceId } = shown;
  // The panel is the chat's own (state/rail-memory.ts), read for the chat the stage SHOWS: in a change
  // of view it changes with the view, under the veil, never a frame ahead of it.
  const railOpen = useStore((s) => railOf(s.ui, sessionId).open);
  // The panel waits while the first message's composer glides to the dock: the session mounts
  // first, the panel opens once the card has landed (only read while the panel is meant to be open).
  const handingOff = useSyncExternalStore(subscribeHandoff, () => railOpen && handoffPhase() === 'flying');
  const railShown = railOpen && !!sessionId && !handingOff;
  // Where the column cannot keep its width the panel slides over the conversation's edge and the
  // conversation takes its new width once, at the end (`railSteps`). Decided as the panel is
  // asked to open or close, from the page as it is then.
  // A change of chat puts the panel in that chat's state at once (`jump`): no spring, no slide, the
  // stage laid out once, with the view the veil brings. Only the person's own open or close moves.
  const [railMode, setRailMode] = useState({ shown: railShown, step: false, session: sessionId, jump: false });
  if (railMode.shown !== railShown || railMode.session !== sessionId) {
    const jump = railMode.session !== sessionId;
    setRailMode({ shown: railShown, step: !jump && railMode.shown !== railShown && railSteps(railShown), session: sessionId, jump });
  }
  const railStep = railMode.step;
  const railJump = railMode.jump;
  // The column's width as motion holds it: `slideRail` sets it in the frame of the press, so
  // motion's own next render writes that width and not the one before it.
  const railWidth = useMotionValue<number | string>(0);
  railWidthValue = railWidth;
  useRailMotion(railShown, railStep, railJump);
  // A closed panel keeps its contents while the session stays (inert, zero wide, its panes told
  // they are hidden): opening it again mounts nothing, and the Browser's pages are not loaded again.
  // Another session drops it; its own panel mounts when first opened.
  const [railKept, setRailKept] = useState<string | null>(null);
  if (railShown && sessionId && railKept !== sessionId) setRailKept(sessionId);
  const railMounted = !!sessionId && (railShown || railKept === sessionId);

  useEffect(() => {
    document.title = title ? `${title} · Sable` : 'Sable';
  }, [title]);

  // A toast as an account nears or reaches its plan limit (Claude Code and Codex alike).
  useEffect(() => watchLimitWarnings(), []);

  // Interface size scales everything (type, spacing, icons) the way browser zoom does.
  // Floating layers are positioned in unzoomed pixels and undo it (see `--ui-zoom` in ui.css).
  useEffect(() => {
    const root = document.documentElement.style;
    root.zoom = fontScale === 1 ? '' : String(fontScale);
    root.setProperty('--ui-zoom', String(fontScale));
  }, [fontScale]);

  const paletteOpen = useStore((s) => s.ui.paletteOpen);
  const historyOpen = useStore((s) => s.ui.historyOpen);
  const settingsOpen = useStore((s) => s.ui.settings !== null);
  const pickerOpen = useStore((s) => s.ui.projectPicker);
  const triageOpen = useStore((s) => !!s.ui.triageOpen);

  // Warm the on-demand chunks once the app is idle, so the first open is instant. The session view
  // first and soon (a send from home needs it), the rest when the window has nothing else to do.
  // Not while the launch plays: its release is the moment the window must not be busy.
  useEffect(() => {
    if (!ready || launching) return;
    // Right after the launch has gone (it ends on home at rest), else a moment after the bridge answered.
    const t = window.setTimeout(() => void loadSessionView().catch(() => {}), launched.current ? 150 : 600);
    const warm = () => void Promise.all([loadPalette(), loadRail(), loadSettings(), loadHistory(), loadPicker(), loadTriage(), loadRace()]).catch(() => {});
    const ric = (window as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
    if (ric) ric(warm, { timeout: 4000 });
    else window.setTimeout(warm, 1500);
    return () => window.clearTimeout(t);
  }, [ready, launching]);

  useHotkey('mod+k', useCallback((e) => (e.preventDefault(), setUi({ paletteOpen: !useStore.getState().ui.paletteOpen })), [setUi]));
  useHotkey('mod+b', useCallback((e) => (e.preventDefault(), toggleSidebar(sidebarOpen)), [sidebarOpen]));
  useHotkey('mod+j', useCallback((e) => (e.preventDefault(), setUi({ railOpen: !useStore.getState().ui.railOpen })), [setUi]));
  useHotkey('mod+,', useCallback((e) => (e.preventDefault(), openSettings()), []));
  useHotkey('mod+shift+o', useCallback((e) => (e.preventDefault(), goHome()), []));
  // (A paired browser opens no folder of the computer: the key is its browser's own there.)
  useHotkey('mod+o', useCallback((e) => mayCall('fs.list') && (e.preventDefault(), setUi({ projectPicker: true })), [setUi]));
  // Everything waiting on you across chats, as one stack of cards (features/triage).
  useHotkey('mod+i', useCallback((e) => (e.preventDefault(), toggleTriage()), []), { enabled: ready && !onboarding });
  // Alt+1 to Alt+8: the side panel's tabs in their order (features/rail/tabs.ts); opens the panel when it is closed.
  useEffect(() => {
    if (!sessionId) return;
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const tab = /^Digit[1-8]$/.test(e.code) ? railTabAt(Number(e.code.slice(5))) : undefined;
      if (!tab) return;
      e.preventDefault();
      setUi({ railOpen: true, railTab: tab });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sessionId, setUi]);

  return (
    // Under reduced motion every motion/react element keeps its fades and drops its moves and springs.
    <MotionConfig reducedMotion="user">
      <TipProvider>
        {/* data-rail: the panel's own data-open, for the top bar's rule in app.css (in place of a :has()). */}
        <div className="app" data-provider={provider} data-sidebar={sidebarOpen} data-rail={railShown || undefined}>
          <aside className="app-side" aria-hidden={!sidebarOpen || onboarding} inert={onboarding}>
            {built && <Sidebar />}
          </aside>
          {/* The sidebar's resize handle stands in the gap after it: in the DOM too, so Tab reaches it
              right after the sidebar's rows and before the stage (never after the composer and the panel). */}
          {built && <SideResize />}

          <main className="stage" inert={onboarding}>
            <Topbar panelShown={railShown} shownId={sessionId} />
            <div className="stage-body" ref={stageBody}>
              {/* Released once there is something under it: the bridge's answer and the view it opens onto. */}
              {launching && <Launch ready={ready && built} onDone={endLaunch} />}
              {/* The session's band of light, one field for every session (like the dock): a switch
                  changes its colour and pace, it is never built again. Under the conversation. */}
              <AnimatePresence initial={false} custom={viewMode}>
                {viewKey != null && sessionId && (
                  <motion.div key="light" className="stage-view stage-light" data-view="light" custom={viewMode} variants={VIEW} initial="initial" animate="animate" exit="exit">
                    <HoldForVeil />
                    <SessionPart part="SessionLight" sessionId={sessionId} />
                  </motion.div>
                )}
              </AnimatePresence>
              {/* After a send from home the conversation fades in around the docked composer, which must not move. */}
              <StageViews viewKey={viewKey} sessionId={sessionId} raceId={raceId} mode={viewMode} swapping={liveKey !== viewKey} opening={liveSession} />
              {/* The dock outlives a change of session (one key for all of them): only its contents follow.
                  Coming from or going to home it arrives and leaves with the view. */}
              <AnimatePresence initial={false} custom={viewMode}>
                {viewKey != null && sessionId && (
                  <motion.div key="dock" className="stage-dock" data-view="dock" custom={viewMode} variants={VIEW} initial="initial" animate="animate" exit="exit">
                    <HoldForVeil />
                    <SessionPart part="SessionDock" sessionId={sessionId} />
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
            {ready && conn !== 'open' && (
              <div className="offline glass-rim" role="status">
                <span className="spinner" />
                {isRemote() ? 'Reconnecting to your computer' : 'Reconnecting to the bridge'}
              </div>
            )}
          </main>

          <AnimatePresence initial={false} onExitComplete={railGone} custom={railJump}>
            {railMounted && (
              <motion.aside
                key="rail"
                className="app-rail"
                style={{ width: railWidth }}
                data-open={railShown || undefined}
                inert={!railShown}
                // The panel's contents resolve through the dither veil (and dissolve into it on close),
                // so only reduced motion fades them. A chat that opens with its panel open has it there.
                initial={railJump && railShown ? { width: 'var(--rail-fit)', opacity: 1 } : { width: 0, opacity: reducedMotion() ? 0 : 1 }}
                animate={railShown ? { width: 'var(--rail-fit)', opacity: 1 } : { width: 0, opacity: reducedMotion() ? 0 : 1 }}
                // A function of the presence's `custom`: the exit is decided when the panel leaves (a
                // change to a chat whose panel is closed leaves at once), not when it last rendered.
                variants={RAIL_EXIT}
                exit="exit"
                // Just past critical damping: the edge arrives without passing its place, so nothing
                // beside it ever moves back. Where the panel slides instead (`slideRail`), the column
                // takes its width in the frame of the press: set there, and held here at once (a
                // delayed confirmation let motion hold the old width until it came).
                transition={railStep || railJump ? { duration: 0 } : RAIL_SPRING}
                // Closed but kept: the same clean-up as when it leaves the page.
                onAnimationComplete={railShown ? releaseRail : railGone}
              >
                <div className="app-rail-inner">
                  <Suspense fallback={null}>
                    <Rail sessionId={sessionId} open={railShown} />
                  </Suspense>
                </div>
              </motion.aside>
            )}
          </AnimatePresence>

          <Deferred when={paletteOpen}>
            <Palette />
          </Deferred>
          <Deferred when={historyOpen}>
            <History />
          </Deferred>
          <Deferred when={settingsOpen}>
            <Settings />
          </Deferred>
          <Deferred when={pickerOpen}>
            <ProjectPicker />
          </Deferred>
          <Deferred when={triageOpen}>
            <Triage />
          </Deferred>
          {/* While its chunk loads, a plain sheet keeps the waiting app from showing through. */}
          <Suspense fallback={onboarding ? <div style={{ position: 'fixed', inset: 0, zIndex: 40, background: 'var(--sheet)' }} /> : null}>
            <AnimatePresence>{onboarding && <Onboarding key="onboarding" />}</AnimatePresence>
          </Suspense>
          <Toasts />
        </div>
        {/* Outside .app (an isolated stacking context) so the controls stay above dialogs and the welcome. */}
        <WindowControls />
      </TipProvider>
    </MotionConfig>
  );
}

/**
 * Opening and closing the side panel. The panel's width springs and the stage beside it narrows
 * or widens with it. What the conversation does depends on whether its column keeps its width:
 * - Room for the whole column at both ends: the view keeps one width meanwhile (the narrower of
 *   the two, through the freeze rule in app.css) and is slid each frame so its column glides
 *   exactly where the resizing stage puts it. Nothing wraps, nothing is laid out again.
 * - The column has to narrow (or widen): the view follows the stage's edge live, so the column's
 *   left edge and width change as one continuous movement and lines wrap once, in one direction.
 *   Holding one width here would wrap the text in a single frame at the start or the end, with the
 *   column jumping by half the difference: the twitch.
 * The panel's contents resolve through the dither veil on open and dissolve into it on close.
 */
const railMotion = { body: null as HTMLElement | null, total: 0, wide: 0, timer: 0, until: 0 };

function releaseRail() {
  const m = railMotion;
  window.clearTimeout(m.timer);
  if (!m.body) return;
  delete m.body.dataset.freeze;
  m.body.style.removeProperty('--freeze-w');
  for (const v of m.body.querySelectorAll<HTMLElement>(':scope > .stage-view')) v.style.removeProperty('translate');
  m.body = null;
}

/** The panel has gone: the top bar keeps the whole room for the window controls again (the exit
    reports no frames, so --rail-live would otherwise stay at the open panel's value). */
function railGone() {
  cancelFrame(railTick);
  releaseRail();
  clearRailCover();
  document.querySelector<HTMLElement>('.stage > .topbar')?.style.removeProperty('--rail-live');
}

/**
 * A cover stays in its host once played (the host normally goes with it). A panel that is closed but
 * kept keeps its host: the cover is taken off once the panel has closed, and before it opens again.
 */
function clearRailCover() {
  for (const v of document.querySelectorAll<HTMLElement>('.app-rail-inner > .veil')) v.remove();
}

function freezeForRail(opening: boolean) {
  releaseRail();
  if (opening) clearRailCover();
  if (reducedMotion()) return;
  // A narrow window trades the sidebar for the panel at the same time: the stage moves at both edges.
  if (isNarrow() && useStore.getState().ui.sidebarOpen) return;
  const body = document.querySelector<HTMLElement>('.stage > .stage-body');
  const app = document.querySelector<HTMLElement>('.app');
  if (!body || !app || body.dataset.freeze != null) return;
  const z = uiZoom();
  const now = (document.querySelector('.app-rail')?.getBoundingClientRect().width ?? 0) / z;
  // The panel's width as it will be drawn (--rail-fit: the chosen width, narrowed to what the window allows).
  const target = opening ? (document.querySelector<HTMLElement>('.app-rail-inner')?.offsetWidth ?? 396) : 0;
  const b0 = body.clientWidth;
  const b1 = b0 + now - target;
  // Contents: resolve on open (after the panel has mounted), dissolve on close.
  const inner = document.querySelector<HTMLElement>('.app-rail-inner');
  if (inner) void veil(inner, opening ? 'reveal' : 'cover', { duration: opening ? 320 : 150 });
  if (!(b1 > 0)) return;
  // The column as drawn now (the dock's is the conversation's). Holding one width is only right
  // when the narrower stage still has room for it, gutters and scrollbar included.
  const column = body.querySelector<HTMLElement>('.dock-inner')?.offsetWidth ?? 0;
  if (!(column > 0) || Math.min(b0, b1) < column + COLUMN_ROOM) return;
  railMotion.body = body;
  railMotion.total = b0 + now;
  // The narrower of the two: the conversation takes its narrow layout once (at the start when the
  // panel opens, at the end when it closes) and is never clipped by the moving edge.
  railMotion.wide = Math.min(b0, b1);
  body.style.setProperty('--freeze-w', `${railMotion.wide}px`);
  body.dataset.freeze = 'rail';
  // Placed for the first frame already (the spring reports its first value a frame later).
  for (const v of body.querySelectorAll<HTMLElement>(':scope > .stage-view')) v.style.translate = `${((railMotion.wide - b0) / 2).toFixed(2)}px 0`;
  railMotion.timer = window.setTimeout(releaseRail, 1200);
}

/** What the column needs beside itself to keep its width: 24 px gutters and the scroller's two gutters. */
const COLUMN_ROOM = 2 * 24 + 36;

/** The frozen view slides to where the stage's centre is now, for a panel `w` wide. */
function followRail(w: number) {
  const m = railMotion;
  if (!m.body) return;
  const tx = (m.wide - (m.total - w)) / 2;
  for (const v of m.body.querySelectorAll<HTMLElement>(':scope > .stage-view')) v.style.translate = `${tx.toFixed(2)}px 0`;
}

/**
 * Every frame while the panel's width is in motion, right after motion has written it and before
 * the frame is painted: the panel's width is read as drawn, and what follows it is placed for that
 * same frame. (The spring's own reports cannot be used: its target is a CSS variable, whose frames
 * are not numbers, and an exit reports none at all. A view that waited for them stood still at the
 * stage's moving edge and jumped into place at the end.)
 */
function railTick() {
  const rail = document.querySelector<HTMLElement>('.app-rail');
  const w = rail ? rail.getBoundingClientRect().width / uiZoom() : 0;
  trackRailWidth?.(w);
  followRail(w);
  if (performance.now() > railMotion.until) cancelFrame(railTick);
}

function watchRail() {
  railMotion.until = performance.now() + 1400;
  frame.postRender(railTick, true);
}

function useRailMotion(shown: boolean, step: boolean, jump: boolean) {
  const first = useRef(true);
  useLayoutEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (jump) {
      // A change of chat: the panel is in its state at once, nothing slides or freezes.
      stopRailSlide();
      releaseRail();
      clearRailCover();
      railWidthValue?.jump(shown ? 'var(--rail-fit)' : 0);
      if (!shown) document.querySelector<HTMLElement>('.stage > .topbar')?.style.removeProperty('--rail-live');
      return;
    }
    if (step) {
      releaseRail();
      if (shown) clearRailCover();
      slideRail(shown);
    } else {
      stopRailSlide();
      freezeForRail(shown);
    }
    watchRail();
    // `step` is decided in the render that changes `shown`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown]);
  useEffect(
    () => () => {
      cancelFrame(railTick);
      releaseRail();
      stopRailSlide();
    },
    [],
  );
}

const RAIL_SPRING = { type: 'spring', stiffness: 400, damping: 42 } as const;
/** The panel leaving: on its spring when the person closes it, at once when the chat changes (`custom`: the jump). */
const RAIL_EXIT: Variants = {
  exit: (jump: boolean) => ({ width: 0, opacity: reducedMotion() ? 0 : 1, transition: jump ? { duration: 0 } : RAIL_SPRING }),
};
/**
 * The slide (a compositor animation), the panel's one clock where the column changes its width.
 * In: it arrives decelerating, like the spring. Out: it leaves without a tail. The stage is at its
 * final width from the first frame either way (`slideRail`), so nothing settles after it.
 */
const RAIL_SLIDE_IN = { duration: 220, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' };
const RAIL_SLIDE_OUT = { duration: 180, easing: 'cubic-bezier(0.35, 0, 0.5, 1)' };
const railSlide = { anim: null as Animation | null, aside: null as HTMLElement | null };
/** The rail column's width as motion holds it (App), for `stepRailWidth`. */
let railWidthValue: MotionValue<number | string> | null = null;

/**
 * Whether the conversation's column has to change its width for the panel (the window has no room
 * to keep it). Following the stage's edge live there wrapped every line of the conversation again
 * on each frame of the spring. Instead the stage takes its new width in the frame of the press (one
 * wrap, with the line the reader is on kept where it is) and the panel slides by transform on the
 * compositor: into its column when it opens, over the widened stage when it closes. A window with
 * room for the column at both ends is not touched by this.
 */
function railSteps(opening: boolean): boolean {
  if (reducedMotion()) return false;
  // A narrow window trades the sidebar for the panel at the same time: the stage moves at both edges.
  if (isNarrow() && useStore.getState().ui.sidebarOpen) return false;
  const body = document.querySelector<HTMLElement>('.stage > .stage-body');
  const app = document.querySelector<HTMLElement>('.app');
  const column = body?.querySelector<HTMLElement>('.dock-inner')?.offsetWidth ?? 0;
  if (!body || !app || !(column > 0)) return false;
  const now = (document.querySelector('.app-rail')?.getBoundingClientRect().width ?? 0) / uiZoom();
  let fit = document.querySelector<HTMLElement>('.app-rail-inner')?.offsetWidth ?? 0;
  if (!fit) {
    // The panel has not been made yet: its width as the stylesheet will give it.
    const probe = document.createElement('div');
    // `--rail-fit` is set on this class (app.css: never on .app, where its change restyled everything).
    probe.className = 'app-rail-probe';
    probe.style.cssText = 'position:absolute;visibility:hidden;height:0;width:var(--rail-fit)';
    app.appendChild(probe);
    fit = probe.offsetWidth;
    probe.remove();
  }
  const b0 = body.clientWidth;
  const b1 = b0 + now - (opening ? fit : 0);
  return b1 > 0 && Math.min(b0, b1) < column + COLUMN_ROOM;
}

function stopRailSlide() {
  const { anim, aside } = railSlide;
  railSlide.anim = railSlide.aside = null;
  anim?.cancel();
  if (aside) delete aside.dataset.step;
}

/**
 * The stage takes its new width now, in the frame of the press; the panel slides on one clock.
 * Opening, it slides into its column (already its width, so the stage beside it is final); closing,
 * the column is gone at once and the panel leaves over the widened stage (`data-step`: drawn out of
 * its column of no width, with the stage's round end travelling at its edge). Waiting with the
 * stage's width until the slide had ended showed the conversation cut by the panel for a third of
 * a second and then re-laid out in one jump: "it takes a second and then reorganizes".
 */
function slideRail(opening: boolean) {
  const aside = document.querySelector<HTMLElement>('.app-rail');
  const inner = aside?.querySelector<HTMLElement>(':scope > .app-rail-inner');
  if (!aside || !inner) return stopRailSlide();
  const fit = inner.offsetWidth;
  // From where the panel is drawn now: in place, away, or part of the way (a second press).
  let from = opening ? fit : 0;
  const was = railSlide.anim;
  if (was && railSlide.aside === aside && was.playState === 'running') from = new DOMMatrixReadOnly(getComputedStyle(inner).transform).m41;
  stopRailSlide();
  stepRailWidth(aside, opening ? fit : 0);
  if (!opening) aside.dataset.step = '';
  const anim = inner.animate([{ transform: `translateX(${from.toFixed(2)}px)` }, { transform: `translateX(${opening ? 0 : fit}px)` }], { ...(opening ? RAIL_SLIDE_IN : RAIL_SLIDE_OUT), fill: 'both' });
  railSlide.anim = anim;
  railSlide.aside = aside;
  anim.finished.then(
    () => {
      if (railSlide.anim === anim) stopRailSlide();
    },
    () => {},
  );
}

/**
 * The stage's one step to its new width. The line under the reader's eyes stays where it is: what
 * stands near the top of the view is found before the step and put back there after it (a view
 * that follows the end keeps the end, Timeline.tsx).
 */
function stepRailWidth(aside: HTMLElement, width: number) {
  const scroller = document.querySelector<HTMLElement>('.stage .tl-scroll');
  let anchor: Element | null = null;
  let top = 0;
  if (scroller) {
    const r = scroller.getBoundingClientRect();
    for (const dy of [56, 96, 150, 220]) {
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + dy)?.closest('.md > *, .tl-item');
      if (hit && scroller.contains(hit)) {
        anchor = hit;
        top = hit.getBoundingClientRect().top;
        break;
      }
    }
  }
  aside.style.width = `${width}px`;
  railWidthValue?.jump(width);
  if (!anchor || !scroller) return;
  const d = anchor.getBoundingClientRect().top - top;
  if (Math.abs(d) > 0.5) scroller.scrollTop += anchorCorrection(d, scroller.currentCSSZoom || uiZoom());
}

/**
 * While the panel opens or closes, the stage's top bar hands the room kept for the window controls
 * over to the panel frame by frame (--rail-live, app.css), so its actions never pass under them.
 * Set on the top bar alone: a custom property on .app would restyle the whole tree every frame.
 */
const trackRailWidth = windowShell
  ? (w: number) => {
      const bar = document.querySelector<HTMLElement>('.stage > .topbar');
      if (bar) bar.style.setProperty('--rail-live', `${w.toFixed(1)}px`);
    }
  : undefined;

/** How full the context window is; its own subscription so usage ticks re-render only this. */
function ContextMeter({ sessionId }: { sessionId: string }) {
  // Only what the meter shows: a usage tick that changes neither the label nor the percentage renders nothing.
  const shown = useStore((s) => {
    const u = s.sessions[sessionId]?.usage;
    if (!u?.contextTokens || !u.contextWindow) return '';
    return `${Math.min(100, Math.round((u.contextTokens / u.contextWindow) * 1000) / 10)}|${formatTokens(u.contextTokens)}|${formatTokens(u.contextWindow)}`;
  });
  const setUi = useStore((s) => s.setUi);
  if (!shown) return null;
  const [p, used, max] = shown.split('|');
  const pct = Number(p);
  // The chat's context, never an account's limit: the word and the figure, so it cannot be taken for
  // the account's meter in the sidebar footer. The tooltip says it in tokens.
  return (
    <Tip label={`Context: ${used} of ${max} tokens used`}>
      <button type="button" className="ctx-meter" onClick={() => setUi({ railOpen: true, railTab: 'context' })} data-warn={pct > 80 || undefined} aria-label={`Context ${Math.round(pct)}% used. Open the Context tab`}>
        {/* A word, not a glyph that needs a guess: "Context 11%". */}
        <span className="ctx-word">Context</span>
        <span className="num">{Math.round(pct)}%</span>
      </button>
    </Tip>
  );
}

/**
 * The session's title. A double-click (or Enter on it from the keyboard) renames it in place, the
 * same rename the sidebar row offers; Enter or leaving the field saves, Escape keeps the old title.
 */
function TitleName({ id, title }: { id: string; title: string }) {
  // Not editing, or since when (`performance.now()` of the double click; -Infinity from the keyboard).
  const [editing, setEditing] = useState<number | null>(null);
  if (editing != null) return <TitleField id={id} title={title} clickedAt={editing} onDone={() => setEditing(null)} />;
  return (
    <button
      type="button"
      className="truncate topbar-name"
      aria-label={`${title}. Rename`}
      // The press of a second or third click selects no word of the title on its way to the field.
      onMouseDown={(e) => keepsSelection(e.detail) && e.preventDefault()}
      // A double click renames, and so does a triple (its third click keeps the field: lib/click-chain.ts).
      // A click from the keyboard (Enter or Space) has no pointer detail.
      onClick={(e) => clickIntent(e.detail) !== 'open' && setEditing(e.detail === 0 ? -Infinity : performance.now())}
    >
      {title}
    </button>
  );
}

function TitleField({ id, title, clickedAt, onDone }: { id: string; title: string; clickedAt: number; onDone: () => void }) {
  const ref = useRef<HTMLInputElement>(null);
  // The third click of a triple keeps the field open, the title selected, also beside the field in the title's place.
  useClickChain(ref, clickedAt, titleLine);
  const [value, setValue] = useState(title);
  const done = useRef(false);
  useLayoutEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const commit = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    const next = value.trim();
    if (save && next && next !== title) void renameSession(id, next);
    const hadFocus = ref.current === document.activeElement;
    onDone();
    // Back to the title, so the keys carry on from where they were.
    if (hadFocus) requestAnimationFrame(() => document.querySelector<HTMLElement>('.topbar .topbar-name')?.focus());
  };
  return (
    <input
      ref={ref}
      className="topbar-rename"
      value={value}
      aria-label="Session title"
      spellCheck={false}
      // Grows with the title, inside what the bar has room for.
      style={{ width: `calc(${Math.max(8, value.length + 2)}ch + 14px)` }}
      onChange={(e) => setValue(e.target.value)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') commit(true);
        else if (e.key === 'Escape') commit(false);
      }}
      onBlur={() => commit(true)}
    />
  );
}

const titleLine = (el: HTMLElement) => el.closest('.topbar-title');

/** The race the stage shows: `ui.race` while no session is open and both of its chats are there. */
function useOpenRace(sessionId: string | null): string | null {
  return useStore((s) => (!sessionId && s.ui.race && raceKey(s, s.ui.race) ? s.ui.race : null));
}

/** Shows or hides the sidebar as it is drawn now: one stepped aside for the panel comes back by closing the panel. */
function toggleSidebar(shown: boolean) {
  const { ui, setUi } = useStore.getState();
  if (shown) setUi({ sidebarOpen: false });
  else if (ui.sidebarOpen) setUi({ railOpen: false });
  else setUi({ sidebarOpen: true });
}

/** What the bar shows of a session (usage ticks while streaming change the session, not these). */
function barOf(s: ReturnType<typeof useStore.getState>, id: string | null | undefined) {
  const m = id ? s.sessions[id] : undefined;
  return m ? { id: m.id, provider: m.provider, accountId: m.accountId, title: m.title, cwd: m.cwd, branch: m.branch, laneFolder: m.lane?.folder, chat: !!m.chat } : undefined;
}

/** The open session as the bar shows it. */
const selectBarSession = (s: ReturnType<typeof useStore.getState>) => barOf(s, s.ui.activeSessionId);

/** The bar follows the stage a task behind, and after a sent message has landed (see useLaggedStore). */
const BAR_LAG = { gate: afterSend };

/**
 * `panelShown`: the side panel is on screen and carries its own toggle, in the place this one leaves.
 * `shownId`: the chat the stage shows (App's `useShownView`), which in a change of chat is the old one
 * until the new conversation is built under the veil: the bar names what is on the stage, and its
 * title and crumbs roll over to the new chat in the commit that shows it (title-roll.ts), never a frame
 * or two ahead of the conversation (they used to change with the click, over the old conversation).
 */
function Topbar({ panelShown, shownId }: { panelShown: boolean; shownId: string | null }) {
  const sidebarOpen = useSidebarShown();
  const railOpen = useStore((s) => s.ui.railOpen);
  const setUi = useStore((s) => s.setUi);
  // A session mounting does not build the bar's crumbs, account and switches in the same task, and
  // the first message from home lands before they are drawn (the meter subscribes itself).
  const lagged = useLaggedStore(selectBarSession, shallow, BAR_LAG);
  // Once the bar names a chat at all (after that lag), it names the one on the stage.
  const shown = useStore(useShallow((s) => barOf(s, shownId)));
  const session = lagged ? shown : undefined;
  const raceId = useOpenRace(session?.id ?? null);
  const line = useRef<HTMLDivElement>(null);
  useTitleRoll(line, session?.id);
  return (
    <header className="topbar">
      {/* The mark first, where the sidebar's own mark stands: closing, it stays (sidebar/brand-flight.ts
          glides it the few pixels between the two) and the toggle rides in on the stage's edge. Its slot
          is always here, closed while the sidebar shows: it opens and closes on the sidebar's own frames
          (app.css), so the toggle and the title never step by its width. */}
      <button type="button" className="topbar-home" onClick={() => goHome()} aria-label="New session" inert={sidebarOpen} aria-hidden={sidebarOpen || undefined} tabIndex={sidebarOpen ? -1 : undefined}>
        <LogoMark size={18} />
      </button>
      <IconButton icon="sidebar" label={sidebarOpen ? 'Hide sidebar' : 'Show sidebar'} keys="mod+b" onClick={() => toggleSidebar(sidebarOpen)} />

      {session ? (
        <div className="topbar-title" ref={line}>
          {/* The agent's mark, with an arc round it while the chat is at work (its turn, sub-agents, commands). */}
          <AgentWorkMark sessionId={session.id} provider={session.provider} />
          <TitleName key={session.id} id={session.id} title={session.title} />
          <span className="topbar-crumb">
            {/* A chat without a folder: its own folder is named after its first message, so the title already says it. */}
            {!session.chat && (
              <span className="topbar-crumb-item">
                <Icon name="folder" size={13} />
                {/* A chat in a lane names its folder, and its lane in place of the branch. */}
                <span className="truncate">{baseName(session.laneFolder ?? session.cwd)}</span>
              </span>
            )}
            {!session.chat && !session.laneFolder && session.branch && (
              <span className="topbar-crumb-item">
                <Icon name="branch" size={13} />
                <span className="truncate">{session.branch}</span>
              </span>
            )}
            {/* Changed files not looked at since they changed: opens the Changes tab. */}
            <ReviewMark sessionId={session.id} />
            {/* A chat that races another: opens both side by side. */}
            <RaceMark sessionId={session.id} />
            {/* The account, when its agent has several: opens "Continue with another account". */}
            <LaneMark key={session.id} sessionId={session.id} />
            <SessionAccount sessionId={session.id} />
          </span>
        </div>
      ) : raceId ? (
        <RaceTitle raceId={raceId} />
      ) : (
        <div className="grow" />
      )}

      <div className="topbar-actions">
        <WaitingCount />
        {session && <ContextMeter sessionId={session.id} />}
        {/* A browser attached through web access (nothing while none is, or while it is not built in). */}
        <WebMark />
        {session && <CapabilitiesButton sessionId={session.id} />}
        {session && <ChatMenu sessionId={session.id} />}
        {/* The sidebar's top row has the search; the bar shows it only while the sidebar is away. */}
        {/* Always in the bar: its slot folds and unfolds on the sidebar's own clock (app.css), so the
            actions beside it travel with the stage instead of jumping a slot when the sidebar toggles. */}
        <span className="topbar-search" data-away={sidebarOpen || undefined} inert={sidebarOpen}>
          <IconButton icon="search" label="Search and commands" keys="mod+k" onClick={() => setUi({ paletteOpen: true })} />
        </span>
        {/* While the panel shows, its own header carries this toggle at this same spot (beside the
            window controls), so one place opens and closes it: this one folds away meanwhile. */}
        {session && (
          <span className="topbar-panel" data-away={panelShown || undefined} inert={panelShown}>
            <IconButton
              icon="sidebar"
              label={railOpen ? 'Hide panel' : 'Show panel'}
              keys="mod+j"
              active={railOpen}
              className="flip-x"
              onClick={() => setUi({ railOpen: !railOpen })}
            />
          </span>
        )}
      </div>
    </header>
  );
}
