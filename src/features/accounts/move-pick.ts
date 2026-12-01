import { create } from 'zustand';
import { DEFAULT_ACCOUNT, type ProviderId, type SessionMeta } from '@shared/protocol';
import { switchSessionAccount } from '@/state/actions';
import { useStore } from '@/state/store';

/**
 * Moving the open chat from the account switcher: a pick of another account of the chat's agent is
 * one act. While the chat works (a turn, a start, a question to the person, sub-agents in the
 * background, a move already under way) the bridge refuses a move, so the pick waits: the row says
 * "After this turn", and the move goes once the chat is at rest, once. Picking another account
 * replaces the wait; picking the account the chat is on cancels it.
 */

/** The chat cannot move now; a pick waits for it to rest. Background commands do not hold a move the person asks for. */
export function chatBusy(m: Pick<SessionMeta, 'status' | 'background' | 'moving'> | undefined): boolean {
  if (!m) return false;
  return m.status === 'running' || m.status === 'starting' || m.status === 'awaiting' || (m.background ?? 0) > 0 || !!m.moving;
}

/** What a pick of `accountId` in the chat does: nothing (its own account), a move now, or a move after the turn. */
export function pickAct(m: Pick<SessionMeta, 'status' | 'background' | 'moving' | 'accountId'> | undefined, accountId: string, own: string): 'none' | 'now' | 'later' {
  if (!m || accountId === own) return 'none';
  return chatBusy(m) ? 'later' : 'now';
}

interface Pending {
  /** Per chat: the account it moves to once it rests. */
  moves: Record<string, string>;
}

export const usePendingMoves = create<Pending>(() => ({ moves: {} }));

let unsubscribe: (() => void) | undefined;

function setMove(sessionId: string, accountId: string | undefined) {
  usePendingMoves.setState((s) => {
    const moves = { ...s.moves };
    if (accountId) moves[sessionId] = accountId;
    else delete moves[sessionId];
    return { moves };
  });
  watch();
}

/** Starts (or stops) the one watcher: on every store write, a chat with a pending move that rests now moves, once. */
function watch() {
  const any = Object.keys(usePendingMoves.getState().moves).length > 0;
  if (!any) {
    unsubscribe?.();
    unsubscribe = undefined;
    return;
  }
  if (unsubscribe) return;
  unsubscribe = useStore.subscribe((s) => {
    const { moves } = usePendingMoves.getState();
    for (const [sid, to] of Object.entries(moves)) {
      const m = s.sessions[sid];
      // The chat is gone, or was moved there meanwhile: nothing left to do.
      if (!m || (m.accountId ?? DEFAULT_ACCOUNT) === to) {
        setMove(sid, undefined);
        continue;
      }
      if (chatBusy(m)) continue;
      setMove(sid, undefined);
      void switchSessionAccount(sid, to);
    }
  });
}

/**
 * A pick in the switcher while a chat is open: move it now, or after its turn. `own` is the chat's
 * account. Returns what was done.
 */
export function pickForChat(sessionId: string, accountId: string, own: string): 'none' | 'now' | 'later' {
  const m = useStore.getState().sessions[sessionId];
  const act = pickAct(m, accountId, own);
  if (act === 'none') setMove(sessionId, undefined);
  else if (act === 'later') setMove(sessionId, accountId);
  else {
    setMove(sessionId, undefined);
    void switchSessionAccount(sessionId, accountId);
  }
  return act;
}

/** Test seam: drops every pending move and the watcher. */
export function resetPendingMoves() {
  usePendingMoves.setState({ moves: {} });
  watch();
}

/** The open chat, for what a pick in the switcher does to it. */
export interface ChatPick {
  id: string;
  provider: ProviderId;
  accountId: string;
  /** It works now: a move waits for its turn to end. */
  busy: boolean;
  /** The account it moves to once its turn ends. */
  pending?: string;
}

/**
 * What a row's end says the pick will do, in a chat, for another account of its agent: "Move this
 * chat", or "After this turn" while the chat works and for the account it waits to move to.
 */
export function rowAct(chat: ChatPick | undefined, provider: ProviderId, accountId: string): { words: string; pending: boolean } | undefined {
  if (!chat || chat.provider !== provider || chat.accountId === accountId) return undefined;
  if (chat.pending === accountId) return { words: 'After this turn', pending: true };
  return { words: chat.busy ? 'After this turn' : 'Move this chat', pending: false };
}
