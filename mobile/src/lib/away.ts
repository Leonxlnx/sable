import { useSyncExternalStore } from 'react';
import type { BridgeEvent } from '@shared/protocol';
import { awayFact, awayRows, count, emptyLedger, openedChat, readLedger, touch, type AwayLedger, type AwayReport, type AwayRow } from '@shared/away';
import { conn } from './conn';
import { chatOf, nav, subscribeNav } from './nav';
import { onScreen, onScreenChange } from './screen';
import { getState, subscribeStore, useStore } from './store';

/**
 * "While you were away" on the phone (the rule is `shared/away.ts`, the desktop's too). The phone
 * keeps its own ledger: the person is here when they touch the app while it is on screen, and also
 * when the desktop shows a sign of them (a message they wrote there, a chat read there), so a night
 * at the desk is no absence for the phone. A report is made only from a list the desktop has just
 * sent (`fresh`), never from what the phone kept from its last run. Nothing is asked of the desktop
 * for it; the ledger lies in the pairing's own storage and goes with Forget (`sable.` keys).
 */

const KEY = 'sable.away.v1';
const TOUCH_EVERY_MS = 60_000;

const store = (): Storage | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
};

let ledger: AwayLedger = readLedger(store()?.getItem(KEY) ?? null, Date.now());
const listeners = new Set<() => void>();

function set(next: AwayLedger) {
  if (next === ledger) return;
  ledger = next;
  try {
    store()?.setItem(KEY, JSON.stringify(next));
  } catch {
    /* full or private: it lives on in memory */
  }
  for (const l of [...listeners]) l();
}

/** The list is the desktop's own and current: only then can "then" and "now" be told apart. */
const current = () => {
  const s = getState();
  return s.loaded && !!s.fresh && s.conn === 'open';
};

let owed = false;
let touched = 0;

/** The person is here. Before the desktop's list is in, the sign is kept and taken with it. */
export function present(now = Date.now()) {
  if (!current()) {
    owed = true;
    return;
  }
  owed = false;
  if (now - touched < TOUCH_EVERY_MS && now - ledger.lastTouch < TOUCH_EVERY_MS) return;
  touched = now;
  const before = ledger.report;
  set(touch(ledger, Object.values(getState().sessions), now));
  // A chat already open in front of them is not news.
  const open = chatOf(nav.stack[nav.stack.length - 1]);
  if (ledger.report && ledger.report !== before && open) opened(open);
}

export function dismissAway() {
  if (!ledger.report) return;
  const { report: _gone, ...rest } = ledger;
  set(rest);
}

function opened(chat: string) {
  if (!ledger.report) return;
  const next = openedChat(ledger.report, chat, getState().sessions);
  if (next === ledger.report) return;
  const { report: _old, ...rest } = ledger;
  set(next ? { ...rest, report: next } : rest);
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

/** The open report and its rows as the chats stand now. */
export function useAway(): { report: AwayReport | undefined; rows: AwayRow[] } {
  const report = useSyncExternalStore(subscribe, () => ledger.report);
  const sessions = useStore((s) => (report ? s.sessions : undefined));
  return { report, rows: report && sessions ? awayRows(report, sessions) : [] };
}

/** Whether each chat was unread when last heard of: an event says only what it is now. */
const unread = new Map<string, boolean>();

function heard(e: BridgeEvent) {
  if (e.type !== 'session.updated' && e.type !== 'item.added' && e.type !== 'item.patch') return;
  let was: boolean | undefined;
  if (e.type === 'session.updated') {
    was = unread.get(e.id);
    unread.set(e.id, !!getState().sessions[e.id]?.unread);
  }
  const fact = awayFact(e, { unread: was });
  if (!fact) return;
  // Read or written at the desk, or here: either way the person is with their chats.
  if (fact.kind === 'present') present();
  else set(count(ledger, fact));
}

let started = false;

/** Starts listening, once (the app's start calls it). */
export function startAway() {
  if (started || typeof document === 'undefined' || typeof document.addEventListener !== 'function') return;
  started = true;
  let next = 0;
  const onInput = () => {
    // The page is shown for a moment while nobody looks (PageLife): only Android's word counts.
    if (!onScreen()) return;
    const now = Date.now();
    if (now < next) return;
    next = now + 5000;
    present(now);
  };
  for (const type of ['pointerdown', 'keydown'] as const) document.addEventListener(type, onInput, { capture: true, passive: true });
  // Bringing the app to the front is being here.
  onScreenChange((on) => on && present());
  // After the store has applied each event (it listens first).
  conn.on(heard);

  let wasCurrent = current();
  let top = chatOf(nav.stack[nav.stack.length - 1]);
  subscribeStore(() => {
    const now = current();
    if (now && !wasCurrent) {
      // The desktop's list is in: what each chat's unread is, and a sign of presence owed.
      unread.clear();
      for (const s of Object.values(getState().sessions)) unread.set(s.id, !!s.unread);
      if (owed || onScreen()) {
        owed = true;
        // Not within this notification: the store is still telling its listeners.
        queueMicrotask(() => owed && present());
      }
    }
    wasCurrent = now;
  });
  subscribeNav(() => {
    const open = chatOf(nav.stack[nav.stack.length - 1]);
    if (open && open !== top) opened(open);
    top = open;
  });
}

/** For tests: the ledger as it stands, and a way to stand one in. */
export const awayLedger = () => ledger;
export function setAwayLedger(next: AwayLedger = emptyLedger(Date.now())) {
  touched = 0;
  set(next);
}
