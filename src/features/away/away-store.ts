import { create } from 'zustand';
import { awayFact, awayRows, count, emptyLedger, openedChat, readLedger, touch, type AwayLedger } from '@shared/away';
import { bridge } from '@/lib/bridge';
import { useStore } from '@/state/store';

/**
 * "While you were away", the window's part (the rule is `shared/away.ts`): it keeps the ledger, notes
 * every sign of presence, counts the two things only events tell, and holds the report until it is
 * dismissed or every chat it lists was opened. Nothing is asked of the bridge or an agent for it, and
 * nothing runs on a timer: the ledger moves only on input and on bridge events.
 */

const KEY = 'sable.away.v1';
/** The ledger is started over (and written) at most this often while the person is here. */
const TOUCH_EVERY_MS = 60_000;

const read = (): AwayLedger => {
  try {
    return readLedger(localStorage.getItem(KEY), Date.now());
  } catch {
    return emptyLedger(Date.now());
  }
};

function write(ledger: AwayLedger) {
  try {
    localStorage.setItem(KEY, JSON.stringify(ledger));
  } catch {
    /* private mode, or full: the ledger lives on in memory */
  }
}

export const useAway = create<{ ledger: AwayLedger }>(() => ({ ledger: typeof localStorage === 'undefined' ? emptyLedger(Date.now()) : read() }));

function set(ledger: AwayLedger) {
  if (ledger === useAway.getState().ledger) return;
  useAway.setState({ ledger });
  write(ledger);
}

/** A sign of presence that came before the chats were here: taken once they are. */
let owed = false;
let touched = 0;

/** The person is here (input in this window, or a sign from another device). */
export function present(now = Date.now()) {
  const s = useStore.getState();
  if (!s.ready) {
    owed = true;
    return;
  }
  owed = false;
  const { ledger } = useAway.getState();
  // Here all along: starting the ledger over once a minute is enough (it reads every chat's meta).
  if (now - touched < TOUCH_EVERY_MS && now - ledger.lastTouch < TOUCH_EVERY_MS) return;
  touched = now;
  const next = touch(ledger, Object.values(s.sessions), now);
  set(next);
  // The chat they came back to is in front of them: its row is not news.
  if (next.report && next.report !== ledger.report && s.ui.activeSessionId) opened(s.ui.activeSessionId);
}

/** Put the report away. */
export function dismissAway() {
  const { ledger } = useAway.getState();
  if (!ledger.report) return;
  const { report: _gone, ...rest } = ledger;
  set(rest);
}

/** A chat was opened: its row is gone, and the report with its last row. */
function opened(chat: string) {
  const { ledger } = useAway.getState();
  if (!ledger.report) return;
  const next = openedChat(ledger.report, chat, useStore.getState().sessions);
  if (next === ledger.report) return;
  const { report: _old, ...rest } = ledger;
  set(next ? { ...rest, report: next } : rest);
}

/** The open report's rows as they stand now; empty when there is none. */
export function useAwayRows() {
  const report = useAway((s) => s.ledger.report);
  const sessions = useStore((s) => (report ? s.sessions : undefined));
  return { report, rows: report && sessions ? awayRows(report, sessions) : [] };
}

let started = false;

/** Starts listening, once: input in this window, the bridge's events, the chat on screen. */
export function startAway() {
  if (started || typeof document === 'undefined' || typeof document.addEventListener !== 'function') return;
  started = true;
  // Input: cheap by construction (a time compare); nothing is read or written within the minute.
  let next = 0;
  const onInput = () => {
    const now = Date.now();
    if (now < next) return;
    next = now + 5000;
    present(now);
  };
  for (const type of ['pointerdown', 'pointermove', 'keydown', 'wheel'] as const) document.addEventListener(type, onInput, { capture: true, passive: true });
  window.addEventListener('focus', onInput);

  // The bridge's events, as they arrive (the store applies them a frame later, so `sessions` still
  // holds each chat as it was before the event).
  bridge.on((e) => {
    if (e.type !== 'session.updated' && e.type !== 'item.added' && e.type !== 'item.patch') return;
    const fact = awayFact(e, e.type === 'session.updated' ? useStore.getState().sessions[e.id] : undefined);
    if (!fact) return;
    if (fact.kind === 'present') present();
    else set(count(useAway.getState().ledger, fact));
  });

  // The chats arriving (the first hello) settles a sign of presence owed; a chat put on screen is opened.
  let ready = useStore.getState().ready;
  let active = useStore.getState().ui.activeSessionId;
  useStore.subscribe((s) => {
    if (s.ready && !ready) {
      ready = true;
      // Starting Sable is being here.
      if (owed || document.hasFocus()) present();
    }
    if (s.ui.activeSessionId !== active) {
      active = s.ui.activeSessionId;
      if (active) opened(active);
    }
  });
}

// Development: headless checks can look at the ledger and stand one in.
if (import.meta.env.DEV && typeof window !== 'undefined') Object.assign(window, { sableAway: useAway, sableAwayPresent: present });
