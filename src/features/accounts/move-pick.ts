import type { HeldMove, ProviderId, SessionMeta } from '@shared/protocol';
import { clock } from '@/features/usage/format';
import { setSwitchDue, switchSessionAccount } from '@/state/actions';
import { useStore } from '@/state/store';

/**
 * Moving the open chat from the account switcher: a pick of another account of the chat's agent is
 * one act. While the chat works (a turn, a start, a question to the person, sub-agents in the
 * background, a move already under way) the bridge refuses a move, so the pick waits: the row says
 * "After this turn", and the bridge makes the move once the chat is at rest, once. Picking another
 * account replaces the wait; picking the account the chat is on cancels it.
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

/** The account a chat waits to move to once it rests (the bridge's `SessionMeta.switchDue`), if any. */
export function pendingMove(m: Pick<SessionMeta, 'switchDue'> | undefined): string | undefined {
  return m?.switchDue?.kind === 'account' ? m.switchDue.accountId : undefined;
}

/** The move that waits for its account's room (`SwitchDue.held`), if the chat's pending move is one. */
export function heldMove(m: Pick<SessionMeta, 'switchDue'> | undefined): HeldMove | undefined {
  return m?.switchDue?.kind === 'account' ? m.switchDue.held : undefined;
}

/** When a held move goes, in a word or two: "at 02:30", "at Tue 02:30", or "when it has room". */
export function heldWhen(h: HeldMove, now = Date.now()): string {
  return h.until && h.until > now ? `at ${clock(h.until, now)}` : 'when it has room';
}

/**
 * The move that waits, for the session header's account: "then Work" beside the account the chat
 * runs on, and the sentence its tooltip and its name add. Before, a pick of "After this turn" showed
 * nowhere once the menu had closed: the header kept naming the old account alone until the move.
 * Nothing when no move waits, when it would go to the chat's own account, or to one that is gone.
 */
export function dueCrumb<A extends { id: string }>(m: Pick<SessionMeta, 'switchDue'> | undefined, accounts: readonly A[] | undefined, own: string, nameOf: (a: A) => string): { word: string; says: string } | undefined {
  const id = pendingMove(m);
  if (!id || id === own) return undefined;
  const to = accounts?.find((a) => a.id === id);
  if (!to) return undefined;
  const name = nameOf(to);
  const held = heldMove(m);
  if (held) {
    const when = heldWhen(held);
    return { word: `then ${name} ${when}`, says: `Moves to ${name} ${when}${held.until && held.window ? `, when its ${held.window} resets` : ''}` };
  }
  return { word: `then ${name}`, says: `Moves to ${name} after this turn` };
}

/**
 * A pick in the switcher while a chat is open: move it now, or after its turn. `own` is the chat's
 * account. The wait is the bridge's (`session.setSwitchDue`), so a reload, a second window, the phone
 * and a restart keep it. Returns what was done.
 */
export function pickForChat(sessionId: string, accountId: string, own: string): 'none' | 'now' | 'later' {
  const m = useStore.getState().sessions[sessionId];
  const act = pickAct(m, accountId, own);
  if (act === 'none') {
    if (m?.switchDue?.kind === 'account') void setSwitchDue(sessionId, null);
  } else if (act === 'later') void setSwitchDue(sessionId, { kind: 'account', accountId });
  else {
    if (m?.switchDue) void setSwitchDue(sessionId, null);
    void switchSessionAccount(sessionId, accountId);
  }
  return act;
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
  /** That move waits for the account's room (its window's reset). */
  held?: HeldMove;
  /** This window cannot move the chat (a paired browser): only a move already held is said. */
  readOnly?: boolean;
}

/**
 * What a row's end says the pick will do, in a chat, for another account of its agent: "Move this
 * chat", or "After this turn" while the chat works and for the account it waits to move to.
 */
export function rowAct(chat: ChatPick | undefined, provider: ProviderId, accountId: string): { words: string; pending: boolean } | undefined {
  if (!chat || chat.provider !== provider || chat.accountId === accountId) return undefined;
  if (chat.pending === accountId) return { words: chat.held ? capital(heldWhen(chat.held)) : 'After this turn', pending: true };
  if (chat.readOnly) return undefined;
  return { words: chat.busy ? 'After this turn' : 'Move this chat', pending: false };
}

const capital = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
