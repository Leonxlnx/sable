import { createContext, useContext } from 'react';
import type { SessionStatus } from '@shared/protocol';
import { onOpenCue } from './open-cue';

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
 * pointer leaves the row. A view built ahead is inert (no Tab, no pointer, nothing read out), hears no
 * key and shows no map or find bar until it is the one on screen (`useAhead`).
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

/**
 * The row is pressed: the click is a moment away. The view built ahead stops being inert now, in the
 * press. Inertness is inherited: taking it off restyles every element of the conversation (400 to 550
 * elements, 20 to 40 ms in the packaged app), which in the click's own commit was most of what that
 * commit had left to do. Between a press and its click nothing can reach the view anyway: it lies
 * under the view on screen, unseen, and the hand is on the mouse. A press that opens nothing (one the
 * system cancelled, a press on one of the row's own controls, a rename) makes it inert again as it
 * ends: a view that is hidden from a screen reader must never take Tab.
 */
export function releaseAhead() {
  if (typeof document === 'undefined') return;
  const view = document.querySelector('.stage-view[data-ahead][inert]');
  if (!view) return;
  view.removeAttribute('inert');
  inertAgainUnlessOpened(view);
}

/**
 * The press ends (its click, wherever it lands, or a cancel): unless a chat was opened in it (`cueOpen`,
 * told in the click before this hears it), the view built ahead is inert again, if it is still one.
 */
function inertAgainUnlessOpened(view: Element) {
  let opened = false;
  const offCue = onOpenCue(() => void (opened = true));
  const end = () => {
    window.removeEventListener('pointerup', later, true);
    window.removeEventListener('pointercancel', end, true);
    offCue();
    if (!opened && view.isConnected && view.hasAttribute('data-ahead')) view.setAttribute('inert', '');
  };
  // The click comes right after the press is let go, in the same input: looked at once it has run.
  const later = () => void setTimeout(end, 0);
  window.addEventListener('pointerup', later, true);
  window.addEventListener('pointercancel', end, true);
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
