import { createContext, memo, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type Dispatch, type KeyboardEvent, type ReactNode, type SetStateAction } from 'react';
import { may, mayCall } from '@/lib/remote';
import { ContextMenu as RC, DropdownMenu as RM } from 'radix-ui';
import { DEFAULT_ACCOUNT, type SessionMeta } from '@shared/protocol';
import { accountWord, sameShown, statusLabel, statusTone } from './status';
import { PROVIDER_NAME, ProviderMark, StatusGlyph } from '@/art/Logo';
import { fieldBeat } from '@/art/events';
import { SpareClock, spareLine } from '@/features/composer/SpareStrip';
import { Icon, type IconName } from '@/icons';
import { clickIntent, keepsSelection, markClickOpen, takeClickOpen } from '@/lib/click-chain';
import { timeAgo } from '@/lib/format';
import { reducedMotion, spring } from '@/lib/motion';
import { interrupt, openSession, prefetchSession, renameSession, updateSession } from '@/state/actions';
import { accountName } from '@/state/hooks';
import { useStore } from '@/state/store';
import { AHEAD_REST_MS, dropAhead, releaseAhead, wantAhead } from '@/app/ahead';
import { onOpenWait, openCued } from '@/app/open-cue';
import { cx } from '@/ui';
import type { Mix } from './groups';
import { leaveRow, liftRow } from './leave';
import { NameField } from './NameField';
import { hasReview, reviewFigure, reviewLabel } from '../session/review-word';
import { holdFocus, onCloseAutoFocus, ownName, rowClickOpens } from './rename';
import { resume, useStopped } from '@/features/stopall/stopped';

// ── shared row state (rename / delete confirm) ──

export interface RowCtx {
  setRenaming: (id: string | null) => void;
  askDelete: (id: string) => void;
}

/** Which row is being renamed, outside React state so only the two rows involved re-render. */
let renamingId: string | null = null;
const renameListeners = new Set<() => void>();
export function setRenaming(id: string | null) {
  if (id === renamingId) return;
  renamingId = id;
  for (const l of renameListeners) l();
}
const subscribeRename = (l: () => void) => {
  renameListeners.add(l);
  return () => renameListeners.delete(l);
};
const useRenaming = (id: string) => useSyncExternalStore(subscribeRename, () => renamingId === id);

export const SidebarRowContext = createContext<RowCtx>({ setRenaming, askDelete: () => {} });



// ── what each row shows, from one store subscription for the whole list ──

/**
 * Every store update (a streamed token is one) would otherwise run two selectors per row: a few
 * hundred rows made the sidebar the largest script cost while text streamed. Instead one listener
 * looks at the two things rows read, the sessions map and the open session; when neither changed
 * (the usual case while streaming) it returns at once. When one did, only rows whose shown fields
 * or active state changed are told.
 */
interface RowView {
  session: SessionMeta | undefined;
  active: boolean;
}

type StoreState = ReturnType<typeof useStore.getState>;

const rowListeners = new Map<string, Set<() => void>>();
const rowViews = new Map<string, RowView>();
let hubOff: (() => void) | null = null;

function viewOf(id: string, s: StoreState, prev: RowView | undefined): RowView {
  const session = s.sessions[id];
  const active = s.ui.activeSessionId === id;
  if (prev && prev.active === active && (prev.session === session || (prev.session && session && sameShown(prev.session, session)))) return prev;
  return { session, active };
}

function startHub() {
  if (hubOff) return;
  hubOff = useStore.subscribe((s, p) => {
    const activeMoved = s.ui.activeSessionId !== p.ui.activeSessionId;
    if (s.sessions === p.sessions && !activeMoved) return;
    for (const [id, subs] of rowListeners) {
      if (s.sessions[id] === p.sessions[id] && (!activeMoved || (id !== s.ui.activeSessionId && id !== p.ui.activeSessionId))) continue;
      const prev = rowViews.get(id);
      const next = viewOf(id, s, prev);
      if (next === prev) continue;
      rowViews.set(id, next);
      for (const fn of subs) fn();
    }
  });
}

function rowView(id: string): RowView {
  let v = rowViews.get(id);
  if (!v) {
    v = viewOf(id, useStore.getState(), undefined);
    rowViews.set(id, v);
  }
  return v;
}

/** The session as the row shows it (the same object while only unshown fields change) and whether it is open. */
function useRowView(id: string): RowView {
  const subscribe = useCallback(
    (fn: () => void) => {
      startHub();
      let subs = rowListeners.get(id);
      if (!subs) rowListeners.set(id, (subs = new Set()));
      subs.add(fn);
      // A change between the first render and this subscription is caught up here.
      const fresh = viewOf(id, useStore.getState(), rowViews.get(id));
      if (fresh !== rowViews.get(id)) {
        rowViews.set(id, fresh);
        fn();
      }
      return () => {
        subs.delete(fn);
        if (!subs.size) {
          rowListeners.delete(id);
          rowViews.delete(id);
        }
        if (!rowListeners.size && hubOff) {
          hubOff();
          hubOff = null;
        }
      };
    },
    [id],
  );
  return useSyncExternalStore(subscribe, () => rowView(id));
}

// ── relative time: one minute clock; a row's time re-renders only when its label changes ──

let clockNow = Date.now();
const clockListeners = new Set<() => void>();
let clockTimer: number | undefined;
function subscribeClock(l: () => void) {
  clockListeners.add(l);
  clockTimer ??= window.setInterval(() => {
    clockNow = Date.now();
    for (const fn of clockListeners) fn();
  }, 30_000);
  return () => {
    clockListeners.delete(l);
    if (!clockListeners.size && clockTimer !== undefined) {
      window.clearInterval(clockTimer);
      clockTimer = undefined;
    }
  };
}

function RowTime({ ts }: { ts: number }) {
  // A fresh reading on mount, so a row that appears between ticks is not a minute behind.
  const label = useSyncExternalStore(subscribeClock, () => timeAgo(ts, Math.max(clockNow, ts)));
  return <span className="srow-time num">{label}</span>;
}

// ── sliding active pill ──

/**
 * The pill's way to the chat that opens, read as the open is asked for (the store's write, before
 * React draws anything of it): where the old pill is drawn (its glide included: a switch made while
 * it still travels sets off from where it stands) and where the new row stands, in one read of the
 * page as it is. The new pill glides from there in the commit that puts it in, so its first frame
 * already has it on its way, and nothing in that commit reads the layout. (It used to measure a frame
 * late from a place remembered at its last mount, which went stale: on most switches it jumped with
 * no glide, or slid in from 666 px away, and it stood hidden for that frame.)
 */
let pillMove: { to: string; dy: number; at: number } | null = null;
let pillWatched = false;

/**
 * The click's answer at the row, in the click: the open of a chat whose conversation is here waits one
 * frame for the veil (open-cue.ts `openCued`), and the row the person clicked would show nothing until
 * the conversation came. The pill that is drawn sets off for that row now, by a transform alone, from
 * where it stands; the row's own pill, when React puts it in, takes the same glide over at the point it
 * has reached (`pillLead`: one curve from the click to the row, never a second start).
 */
let pillLead: { to: string; from: number; at: number } | null = null;

function leadPill(to: string) {
  pillLead = null;
  if (reducedMotion()) return;
  const old = document.querySelector<HTMLElement>('.side-list .srow-pill');
  const row = document.querySelector(`.side-list .srow-main[data-id="${CSS.escape(to)}"]`)?.closest<HTMLElement>('.srow');
  if (!old || !row || row.contains(old) || typeof old.animate !== 'function') return;
  // Where it is drawn (a glide under way included) and where it lies: the difference is the transform it has.
  const drawn = old.getBoundingClientRect().top;
  for (const a of old.getAnimations()) a.cancel();
  const lies = old.getBoundingClientRect().top;
  const dy = row.getBoundingClientRect().top - lies;
  if (Math.abs(dy) < 0.5 || Math.abs(dy) >= window.innerHeight) return;
  const glide = old.animate([{ transform: `translateY(${(drawn - lies).toFixed(2)}px)` }, { transform: `translateY(${dy.toFixed(2)}px)` }], { duration: PILL_GLIDE.duration, easing: PILL_GLIDE.easing, fill: 'forwards' });
  // On the clock of the click, like the veil: not of the frame that first shows it.
  const at = performance.now();
  glide.startTime = at;
  pillLead = { to, from: drawn - lies - dy, at };
}

function watchPill() {
  if (pillWatched || typeof document === 'undefined') return;
  pillWatched = true;
  onOpenWait(leadPill);
  useStore.subscribe((s, p) => {
    const to = s.ui.activeSessionId;
    if (!to || to === p.ui.activeSessionId) return;
    pillMove = null;
    const old = document.querySelector<HTMLElement>('.side-list .srow-pill');
    const row = document.querySelector(`.side-list .srow-main[data-id="${CSS.escape(to)}"]`)?.closest<HTMLElement>('.srow');
    if (!old || !row) return;
    pillMove = { to, dy: old.getBoundingClientRect().top - row.getBoundingClientRect().top, at: performance.now() };
  });
}

/** The list's spring (the sidebar's folders, moves and closes travel on it). */
const PILL_GLIDE = spring(440, 40);

function ActivePill({ id }: { id: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  watchPill();
  useLayoutEffect(() => {
    const el = ref.current;
    // The pill set off for this row in the click (`leadPill`): the same glide, from where it has got to.
    const lead = pillLead;
    if (el && lead && lead.to === id) {
      pillLead = null;
      pillMove = null;
      if (performance.now() - lead.at < PILL_GLIDE.duration && typeof el.animate === 'function') {
        const glide = el.animate([{ transform: `translateY(${lead.from.toFixed(2)}px)` }, { transform: 'translateY(0px)' }], { duration: PILL_GLIDE.duration, easing: PILL_GLIDE.easing });
        glide.startTime = lead.at;
      }
      return;
    }
    const move = pillMove;
    if (!el || !move || move.to !== id) return;
    pillMove = null;
    // Within a window's height (no read of the list's own: nothing here reads the layout).
    if (performance.now() - move.at > 400 || reducedMotion() || Math.abs(move.dy) < 0.5 || Math.abs(move.dy) >= window.innerHeight) return;
    el.animate([{ transform: `translateY(${move.dy.toFixed(2)}px)` }, { transform: 'translateY(0px)' }], { duration: PILL_GLIDE.duration, easing: PILL_GLIDE.easing });
  }, [id]);
  return <span ref={ref} className="srow-pill" />;
}

// ── status mark ──

// The rule is one, in status.ts (pure, so the grouping and the tests read it too).
export { statusLabel, statusTone } from './status';

export function StatusMark({ session }: { session: SessionMeta }) {
  return <StatusGlyph tone={statusTone(session)} />;
}

type RowMix = Mix;

/** A chat waiting to start by itself (Spare), as its row's tooltip says it: "Continues at 14:00 on Ultra2". */
function spareLabel(s: SessionMeta): string | null {
  const wait = s.spare;
  if (!wait) return null;
  const accounts = useStore.getState().providers[s.provider]?.accounts;
  const account = wait.accountId && accounts && accounts.length > 1 ? accountName(accounts.find((a) => a.id === (wait.accountId ?? DEFAULT_ACCOUNT))) : undefined;
  const line = spareLine(wait, Date.now(), account);
  return [line.lead, line.at, line.on && `on ${line.on}`].filter(Boolean).join(' ');
}

/**
 * When a chat that waited starts by itself, the field answers from its row once. Only a start
 * counts: the wait has to end with the chat working (a cancelled wait ends idle).
 */
function useStartBeat(row: { current: HTMLElement | null }, waiting: boolean, working: boolean) {
  const waited = useRef(waiting);
  useEffect(() => {
    if (waiting) {
      waited.current = true;
      return;
    }
    if (!waited.current) return;
    waited.current = false;
    if (working) fieldBeat('pulse', row.current, 0.8);
  }, [waiting, working, row]);
}

// ── row menu (dropdown and context menu share one list) ──

interface MenuAction {
  icon: IconName;
  label: string;
  tone?: 'danger';
  run: () => void;
  sepBefore?: boolean;
}

/** Pinned or let go: the row lifts out of its place (or sinks from Pinned) in the frame of the click (`leave.ts`). */
function togglePin(s: SessionMeta) {
  const row = document.querySelector<HTMLElement>(`.side-list .srow[data-row="${CSS.escape(s.id)}"]`);
  const back = row ? liftRow(row, s.pinned ? 'down' : 'up') : undefined;
  // An archived chat that is pinned comes out of the archive (Pinned lists no archived chat: it would
  // be pinned and nowhere to be seen). A row that is still in the page a moment after the answer was
  // not moved by the list (the bridge refused, or its place did not change): it shows again.
  void updateSession(s.id, { pinned: !s.pinned, ...(s.archived && !s.pinned ? { archived: false } : {}) }).then(() => back && window.setTimeout(back, 500));
}
/**
 * Archived from the list: the row is put away in the frame of the click (`leave.ts`). Brought back
 * from the archive it lifts out of the archived rows, as a pinned row does. Back if the bridge refuses.
 */
function toggleArchive(s: SessionMeta) {
  const row = document.querySelector<HTMLElement>(`.side-list .srow[data-row="${CSS.escape(s.id)}"]`);
  const back = !row ? undefined : s.archived ? liftRow(row, 'up') : leaveRow(row, 'archive');
  const was = !!s.archived;
  void updateSession(s.id, { archived: !s.archived, ...(s.archived ? {} : { pinned: false }) }).then(() => back && window.setTimeout(() => !!useStore.getState().sessions[s.id]?.archived === was && back(), 500));
}

function rowActions(s: SessionMeta, ctx: RowCtx): MenuAction[] {
  const running = s.status === 'running' || s.status === 'starting' || s.status === 'awaiting';
  const mark = useStopped.getState();
  const stopped = !!mark.stopped[s.id]?.settled && !mark.resuming[s.id] && statusTone(s) !== 'working' && !running;
  const list: MenuAction[] = [
    // Stopped by "Stop all chats" and at rest: the way back leads the menu.
    ...(stopped ? [{ icon: 'play', label: 'Resume', run: () => void resume(s.id) } as MenuAction] : []),
    { icon: 'pencil', label: 'Rename', run: () => ctx.setRenaming(s.id) },
    { icon: s.pinned ? 'pin-off' : 'pin', label: s.pinned ? 'Unpin' : 'Pin', run: () => togglePin(s) },
  ];
  if (!s.unread) list.push({ icon: 'dot', label: 'Mark unread', run: () => void updateSession(s.id, { unread: true }) });
  // Muting (the desktop's notifications) and deleting are the desktop's in a paired browser (src/lib/remote.ts).
  if (may('mute')) list.push(s.muted ? { icon: 'bell', label: 'Unmute', run: () => void updateSession(s.id, { muted: false }) } : { icon: 'bell-off', label: 'Mute notifications', run: () => void updateSession(s.id, { muted: true }) });
  list.push({ icon: 'archive', label: s.archived ? 'Unarchive' : 'Archive', run: () => toggleArchive(s) });
  if (running) list.push({ icon: 'stop', label: 'Stop', run: () => void interrupt(s.id), sepBefore: true });
  if (mayCall('session.close')) list.push({ icon: 'trash', label: 'Delete', tone: 'danger', run: () => ctx.askDelete(s.id), sepBefore: !running });
  return list;
}

function DropdownItems({ actions }: { actions: MenuAction[] }) {
  return (
    <>
      {actions.map((a) => (
        <Frag key={a.label}>
          {a.sepBefore && <RM.Separator className="menu-sep" />}
          <RM.Item className="menu-item" data-tone={a.tone} onSelect={a.label === 'Rename' ? holdFocus(a.run) : a.run}>
            <Icon name={a.icon} size={16} />
            <span className="grow truncate">{a.label}</span>
          </RM.Item>
        </Frag>
      ))}
    </>
  );
}

function ContextItems({ actions }: { actions: MenuAction[] }) {
  return (
    <>
      {actions.map((a) => (
        <Frag key={a.label}>
          {a.sepBefore && <RC.Separator className="menu-sep" />}
          <RC.Item className="menu-item" data-tone={a.tone} onSelect={a.label === 'Rename' ? holdFocus(a.run) : a.run}>
            <Icon name={a.icon} size={16} />
            <span className="grow truncate">{a.label}</span>
          </RC.Item>
        </Frag>
      ))}
    </>
  );
}

const Frag = ({ children }: { children: ReactNode }) => <>{children}</>;

// ── rename field ──

/**
 * The chat's title in place (NameField: what ends the edit). An empty field keeps the old title.
 * `onGiven`: the new name, for the row to show until the bridge has said it (taken away again once
 * it has answered, `ownName`): between the field going and the answer the old title stood again for
 * two frames.
 */
/** A double click (or the second click of a triple) on the row's name: the rename opens, and the next click of the triple keeps it open. */
function renameByClicks(ctx: RowCtx, id: string) {
  if (renamingId === id) return;
  markClickOpen();
  ctx.setRenaming(id);
}

function RenameField({ session, title: shown, onGiven, onDone }: { session: SessionMeta; title: string; onGiven: Dispatch<SetStateAction<string | null>>; onDone: () => void }) {
  // Read once, as the field opens: whether clicks opened it, and when.
  const [clickedAt] = useState(takeClickOpen);
  return (
    <NameField
      clickedAt={clickedAt}
      value={shown}
      label="Session title"
      className="srow-rename"
      onDone={(title, back) => {
        if (title && title !== shown) {
          onGiven(title);
          void renameSession(session.id, title).finally(() => onGiven(ownName(title)));
        }
        onDone();
        // Ended from the keyboard: back to the row, so the keys carry on from where they were.
        if (back) requestAnimationFrame(() => document.querySelector<HTMLElement>(`.srow[data-row="${CSS.escape(session.id)}"] .srow-main`)?.focus());
      }}
    />
  );
}

// ── the row ──

/** Who a row's session runs as, for the tooltip and screen readers, when its folder mixes them. */
function whoLabel(s: SessionMeta, mix: RowMix): string | null {
  if (mix === 'agent') return PROVIDER_NAME[s.provider];
  if (mix === 'account') {
    const a = useStore.getState().providers[s.provider]?.accounts?.find((x) => x.id === (s.accountId ?? 'default'));
    return a ? accountName(a) : null;
  }
  return null;
}

/**
 * The account the chat runs on, a dim word leading the row's hover tools ("Ultra4"): built with the
 * tools when the row is first pointed at, read from the store then (no subscription of its own), so
 * nothing about it shows or costs at rest.
 */
function RowAccount({ session }: { session: SessionMeta }) {
  const word = accountWord(useStore.getState().providers[session.provider]?.accounts, session.accountId);
  return word ? <span className="srow-acct truncate">{word}</span> : null;
}

/**
 * The pointer (or focus) resting on a row this long fetches its chat ahead (`prefetchSession`), so
 * the click finds the conversation here. Passing over rows on the way elsewhere fetches nothing.
 * One timer for the whole list: one row is under the pointer at a time.
 */
export const REST_MS = 70;
let restTimer: ReturnType<typeof setTimeout> | undefined;
/** A little later the stage builds its view ahead (app/ahead.ts), so the click only has to show it. */
let aheadTimer: ReturnType<typeof setTimeout> | undefined;
let restId = '';
function restOn(id: string) {
  if (restId === id) return;
  clearTimeout(restTimer);
  clearTimeout(aheadTimer);
  restId = id;
  restTimer = setTimeout(() => prefetchSession(id), REST_MS);
  aheadTimer = setTimeout(() => wantAhead(id), AHEAD_REST_MS);
}
function restOff(id: string) {
  dropAhead(id);
  if (restId !== id) return;
  clearTimeout(restTimer);
  clearTimeout(aheadTimer);
  restId = '';
}

/**
 * A sidebar row: one line, the agent's mark at the folder icon's column, the title, and at the
 * right end a quiet time, or the session's state in its place (a ring while it works, a dot when
 * it wants you), both of which the hover actions cover. It reads its own session and active state
 * from the store, so a status change in one session re-renders only that row. `enter` is read
 * once: rows added after the list first drew rise in (plain CSS), the first paint does not animate.
 */
export const SessionRow = memo(function SessionRow({ id, enter, mix }: { id: string; enter?: boolean; mix?: RowMix }) {
  const { session, active } = useRowView(id);
  const renaming = useRenaming(id);
  // Whether the name was being edited when the row's latest press began (`rowClickOpens`).
  const renamedAtDown = useRef(false);
  const ctx = useContext(SidebarRowContext);
  const [menuOpen, setMenuOpen] = useState(false);
  // The hover actions are built the first time the row is pointed at or focused, the dropdown the
  // first time it is asked for: a menu per row is most of a row's cost.
  const [armed, setArmed] = useState(false);
  const [menuArmed, setMenuArmed] = useState(false);
  const [animateIn] = useState(!!enter);
  // A name just given, shown until the bridge has answered (its answer comes after the store has it).
  const [given, setGiven] = useState<string | null>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  useStartBeat(rowRef, !!session?.spare, !!session && statusTone(session) === 'working');
  const stoppedMark = useStopped((s) => !!s.stopped[id]?.settled && !s.resuming[id]);
  if (!session) return null;
  const tone = statusTone(session);
  const title = given ?? session.title;
  // Waiting to start by itself (Spare): a small clock where the time or the status mark sits. A chat
  // that stopped at a limit and now waits for its reset shows the wait, not the limit's error.
  const waits = !!session.spare && tone !== 'working' && tone !== 'awaiting';
  // Stopped by "Stop all chats" and at rest since (features/stopall): a quiet pause where the time
  // stands, and Resume leading the row's tools. The row's own state decides "at rest": no second
  // subscription to the chats per row.
  const stopped = stoppedMark && tone !== 'working' && tone !== 'awaiting';
  const review = hasReview(session.review, session.reviewMany);
  const reviewFig = reviewFigure(session.review, session.reviewMany);
  const reviewText = reviewLabel(session.review, session.reviewMany);
  const label = waits ? spareLabel(session) : stopped ? 'Stopped' : statusLabel(session);
  const who = whoLabel(session, mix);
  const arm = armed ? undefined : () => setArmed(true);
  const openMenu = () => {
    setArmed(true);
    setMenuArmed(true);
    setMenuOpen(true);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'F2') {
      e.preventDefault();
      ctx.setRenaming(session.id);
    } else if (e.key === 'Delete') {
      e.preventDefault();
      ctx.askDelete(session.id);
    }
  };

  const more = (
    <button type="button" className="srow-act" tabIndex={-1} aria-label={`More actions for ${title}`} aria-haspopup="menu" onClick={menuArmed ? undefined : openMenu}>
      <Icon name="dots" size={15} />
    </button>
  );

  return (
    <div
      ref={rowRef}
      className={cx('srow', session.archived && 'srow-archived')}
      role="listitem"
      data-flip={id}
      data-row={id}
      data-enter={animateIn || undefined}
      data-active={active || undefined}
      data-menu={menuOpen || undefined}
      data-status={session.status}
      data-unread={session.unread || undefined}
      // A moving pointer, not an entering one: rows passing under a still pointer while the list
      // scrolls must not each build their tools.
      onPointerMove={() => {
        arm?.();
        restOn(id);
      }}
      onPointerLeave={() => restOff(id)}
      onFocus={() => {
        arm?.();
        restOn(id);
      }}
      onBlur={() => restOff(id)}
      // Pressed before it rested: the fetch starts with the press, not with the click a moment later.
      // And its view is asked for ahead: a press held for a moment finds part of the work done at the click.
      // One built already stops being inert here, not in the click (ahead.ts `releaseAhead`).
      onPointerDown={(e) => e.button === 0 && (prefetchSession(id), wantAhead(id), releaseAhead())}
    >
      {active && <ActivePill id={session.id} />}
      {/* The hover strip takes the pointer while it shows (its fade and the account's word lie over the
          title: up to half the row with several accounts), and a press that began on the title can end
          on the strip as it appears. A click in the row that is on no control of it is a click on the
          row: it opens the chat. */}
      <div
        className="srow-in"
        onPointerDownCapture={() => (renamedAtDown.current = renaming)}
        onClick={(e) => {
          const renamingAtDown = renamedAtDown.current;
          renamedAtDown.current = false;
          if (!rowClickOpens({ renamingAtDown, renaming, onControl: !!(e.target as Element).closest('button, input, [role="menu"]') })) return;
          openCued(session.id, openSession);
        }}
      >
        <span className="srow-mark">
          <ProviderMark provider={session.provider} size={12} className="srow-agent" />
        </span>
        {renaming ? (
          <RenameField session={session} title={title} onGiven={setGiven} onDone={() => ctx.setRenaming(null)} />
        ) : (
          <button
            type="button"
            className="srow-main"
            data-nav
            tabIndex={-1}
            data-id={session.id}
            aria-current={active ? 'page' : undefined}
            title={[label, who, reviewText].filter(Boolean).join(' · ') || undefined}
            // The press of a second or third click selects no word of the name on its way to the field.
            onMouseDown={(e) => keepsSelection(e.detail) && e.preventDefault()}
            onClick={(e) => {
              // A double or triple click renames (below); its later clicks open nothing again.
              if (clickIntent(e.detail) === 'rename') return renameByClicks(ctx, session.id);
              // The stage answers in this frame, also when the chat has to be fetched first.
              openCued(session.id, openSession);
            }}
            onDoubleClick={() => renameByClicks(ctx, session.id)}
            onKeyDown={onKeyDown}
          >
            <span className="srow-title truncate">{title}</span>
            <span className="sr-only">{[who ?? PROVIDER_NAME[session.provider], label, reviewText].filter(Boolean).join(', ')}</span>
          </button>
        )}
        {/* Kept while the title is edited, only hidden: the menu Rename came from closes as any menu does. */}
        <span className="srow-end" hidden={renaming}>
          {waits ? (
            <span className="srow-state" data-tone="spare">
              <SpareClock size={12} />
            </span>
          ) : stopped ? (
            <span className="srow-state" data-tone="spare">
              <Icon name="pause" size={11} weight="fill" />
            </span>
          ) : tone === 'idle' && review ? (
            // Changed files not looked at since they changed: the Changes tab's mark and their count, where the time stands.
            <span className="srow-time srow-review num">
              <Icon name="diff" size={11} />
              {reviewFig}
            </span>
          ) : tone === 'idle' ? (
            <RowTime ts={session.updatedAt} />
          ) : (
            <span className="srow-state" data-tone={tone}>
              <StatusGlyph tone={tone} />
            </span>
          )}
          {armed && (
            <span className="srow-acts">
              <RowAccount session={session} />
              {stopped && (
                <button type="button" className="srow-act" tabIndex={-1} aria-label="Resume" title="Resume" onClick={() => void resume(session.id)}>
                  <Icon name="play" size={13} />
                </button>
              )}
              <button type="button" className="srow-act" tabIndex={-1} aria-label={session.pinned ? 'Unpin' : 'Pin'} onClick={() => togglePin(session)}>
                <Icon name={session.pinned ? 'pin-off' : 'pin'} size={14} />
              </button>
              <button type="button" className="srow-act" tabIndex={-1} aria-label={session.archived ? 'Unarchive' : 'Archive'} onClick={() => toggleArchive(session)}>
                <Icon name="archive" size={14} />
              </button>
              {menuArmed ? (
                <RM.Root modal={false} open={menuOpen} onOpenChange={setMenuOpen}>
                  <RM.Trigger asChild>{more}</RM.Trigger>
                  <RM.Portal>
                    <RM.Content className="pop side-pop" align="start" side="right" sideOffset={6} collisionPadding={10} style={{ minWidth: 188 }} onCloseAutoFocus={onCloseAutoFocus}>
                      <DropdownItems actions={rowActions(session, ctx)} />
                    </RM.Content>
                  </RM.Portal>
                </RM.Root>
              ) : (
                more
              )}
            </span>
          )}
        </span>
      </div>
    </div>
  );
}, (a, b) => a.id === b.id && a.mix === b.mix);

/** The context menu's target when it opened on the list's empty space. */
const LIST = ':list';

/** What a long press at `el` opens the menu for: a chat's id, the list's empty space, or null (nothing of this menu's). */
export function pressTarget(el: HTMLElement, background: boolean): string | null {
  const row = el.closest<HTMLElement>('.srow[data-row]');
  if (row) return row.dataset.row ?? null;
  return background && !el.closest('.sgroup-head, .sarchived, input') ? LIST : null;
}

/**
 * One context menu for every row in the list (a context menu per row costs more than the row).
 * The row under the pointer is found from the event; a renaming row keeps the native menu.
 * The keyboard's menu key and Shift+F10 reach it too: the browser sends the focused row the event.
 */
export function RowContextMenu({ children, background }: { children: ReactNode; /** What the list's empty space offers. */ background?: ReactNode }) {
  const ctx = useContext(SidebarRowContext);
  const [target, setTarget] = useState<string | null>(null);
  const session = useStore((s) => (target ? s.sessions[target] : undefined));
  const mark = (id: string | null, on: boolean) => {
    if (id) document.querySelector(`.srow[data-row="${CSS.escape(id)}"]`)?.toggleAttribute('data-menu', on);
  };
  // A finger's long press opens the menu with no `contextmenu` event (the trigger's own timer, and iPad
  // Safari sends none at all): what it was pressed on is read when the finger comes down.
  const pressed = useRef<string | null>(null);
  return (
    <RC.Root
      onOpenChange={(open) => {
        if (open) mark(pressed.current, true);
        else mark(target, false);
        pressed.current = null;
      }}
    >
      <RC.Trigger
        asChild
        onPointerDown={(e) => {
          pressed.current = null;
          if (e.pointerType === 'mouse') return;
          const at = pressTarget(e.target as HTMLElement, !!background);
          // Nothing of the list's to offer there (a folder's header has its own): no long press opens an empty menu.
          if (at === null) return e.preventDefault();
          pressed.current = at === LIST ? null : at;
          setTarget(at);
        }}
        onContextMenu={(e) => {
          const row = (e.target as HTMLElement).closest<HTMLElement>('.srow[data-row]');
          // A folder header handled it already: no menu from here.
          if (e.defaultPrevented) return;
          // The list's empty space: what can be added to it.
          if (!row) {
            if (!background || (e.target as HTMLElement).closest('.sgroup-head, .sarchived, input')) return e.preventDefault();
            setTarget(LIST);
            return;
          }
          setTarget(row.dataset.row!);
          mark(row.dataset.row!, true);
        }}
      >
        {children}
      </RC.Trigger>
      <RC.Portal>
        <RC.Content className="pop side-pop" collisionPadding={10} style={{ minWidth: 188 }} onCloseAutoFocus={onCloseAutoFocus}>
          {target === LIST ? background : session && <ContextItems actions={rowActions(session, ctx)} />}
        </RC.Content>
      </RC.Portal>
    </RC.Root>
  );
}
