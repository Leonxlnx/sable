import { createContext, useContext } from 'react';
import type { SessionStatus } from '@shared/protocol';

/**
 * A chat's view built ahead of its click.
 *
 * Building a conversation and drawing it the first time is most of a change of chat: 90 to 150 ms of
 * React, styles and layout and another 70 to 100 ms for the frame that paints it, in the packaged app,
 * whatever the veil does meanwhile (N27). Nothing after the click can take that away; it can only be
 * done before it. The pointer resting on a chat's row (or the row's press, or keyboard focus resting
 * there) says which chat is likely next: the stage then builds that chat's view beside the one on
 * screen, in the page, laid out and painted, unseen and inert (`.stage-view[data-ahead]`, app.css).
 * The click finds it there: the change of chat is the sidebar, the top bar and the dock, and the veil
 * switches two views that both exist.
 *
 * It is one view at most and a guess: built in a transition (React yields to input while it renders,
 * and a pointer that moves on abandons it), only for a chat whose conversation is in the window and
 * that is at rest, only from a chat (home and a race change by the full cover), and it goes when the
 * pointer leaves the row. A view built ahead hears no key and shows no map or find bar until it is
 * the one on screen (`useAhead`).
 */

/** How long the pointer (or focus) rests on a row before its view is built ahead (ms): passing over rows builds nothing. */
export const AHEAD_REST_MS = 150;

type Listener = (sessionId: string | null) => void;

let wanted: string | null = null;
const listeners = new Set<Listener>();

/** The chat whose row the pointer rests on, if any. */
export const aheadWanted = () => wanted;

/** The pointer rests on this chat's row (or pressed it): its view may be built ahead. */
export function wantAhead(sessionId: string) {
  if (wanted === sessionId) return;
  wanted = sessionId;
  for (const l of listeners) l(wanted);
}

/** The pointer left the row (`sessionId`: only if it is still the one wanted). */
export function dropAhead(sessionId?: string) {
  if (wanted === null || (sessionId !== undefined && wanted !== sessionId)) return;
  wanted = null;
  for (const l of listeners) l(null);
}

export function onAhead(l: Listener): () => void {
  listeners.add(l);
  return () => void listeners.delete(l);
}

export interface AheadCase {
  /** The chat asked for. */
  target: string;
  /** The chat the stage shows (null: home, a race, nothing yet). */
  shown: string | null;
  /** The chat that was asked to open and is not shown yet (a change of view under way), if any. */
  opening: string | null;
  /** A change of view is under way. */
  swapping: boolean;
  /** The target's conversation is in the window. */
  loaded: boolean;
  status: SessionStatus | undefined;
  reduced: boolean;
  /** A first message is on its way from home to the dock. */
  handoff: boolean;
}

/**
 * Whether the stage builds `target`'s view ahead. Only beside a chat, only a conversation that is
 * here, never one that works (its view would stream unseen and its turn could be stopped by a key),
 * and during a change of view only when it is the chat being opened (it stays, and becomes the view).
 */
export function mayBuildAhead(c: AheadCase): boolean {
  if (!c.shown || c.target === c.shown) return false;
  if (c.swapping && c.opening !== c.target) return false;
  if (!c.loaded || c.reduced || c.handoff) return false;
  return c.status === 'idle' || c.status === 'awaiting' || c.status === 'error';
}

/** Whether the view this is in was built ahead and is not on screen yet. */
export const AheadCtx = createContext(false);
export const useAhead = () => useContext(AheadCtx);
