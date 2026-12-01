import { createElement } from 'react';
import type { Root } from 'react-dom/client';
import { useStore } from '@/state/store';

/**
 * A chat's Browser tab behind the window. The side panel belongs to the chat on screen, so a page of
 * any other chat has no view: an agent working there found its browser tools refused the moment the
 * person looked at another chat. Its pages are loaded here instead, in the same Browser tab component,
 * mounted where nobody sees it: inside the window (a view outside it is never painted and gives no
 * picture), at the panel's own width, under everything and at no opacity, inert. Every tool works such
 * a page as it would in the panel, pictures included.
 *
 * A page has one home at a time. When the chat's own panel shows its Browser tab, that tab takes the
 * pages over (`releaseBackstage`, called before it makes its views) and loads the address each tab
 * is on: a <webview> cannot be moved between two places in the document without losing its page,
 * so what was typed into a page does not travel, and the agent is told when that happened
 * (browser-agent.ts). Measured in the packaged app: a view at `opacity: 0` inside the window runs
 * its frames at the display's rate and is captured in about 15 ms; one outside the window or with
 * `visibility: hidden` is never captured.
 */

interface Stage {
  el: HTMLDivElement;
  root: Root;
  /** Disposes the tab's views at once (the component says how). */
  dispose?: () => void;
  usedAt: number;
}

/** How many chats keep pages behind the window at once; the one unused longest goes first. */
export const BACKSTAGE_MAX = 3;
/** A chat's pages behind the window are let go when no tool asked for them this long. */
export const BACKSTAGE_IDLE_MS = 10 * 60_000;

const stages = new Map<string, Stage>();
let host: HTMLDivElement | undefined;
let sweeper: ReturnType<typeof setInterval> | undefined;

function hostEl(): HTMLDivElement {
  if (host?.isConnected) return host;
  host = document.createElement('div');
  // `app-rail-probe` gives the box the panel's own width (`--rail-fit`, app.css), so a page lays out as it does in the panel.
  host.className = 'app-rail-probe bw-backstage';
  host.setAttribute('aria-hidden', 'true');
  host.inert = true;
  // About the panel's own box (its gap to the stage and its row of tabs left out), so a page is as wide and as tall as the person will see it.
  host.style.cssText = 'position:fixed;top:74px;right:0;bottom:0;width:calc(var(--rail-fit, 420px) - var(--gap, 10px));z-index:-1;opacity:0;pointer-events:none;overflow:hidden;contain:strict';
  document.body.append(host);
  return host;
}

/** Whether the chat's pages are behind the window right now. */
export const inBackstage = (sessionId: string): boolean => stages.has(sessionId);

/** A tool asked for the chat's pages: they stay. */
export function touchBackstage(sessionId: string) {
  const s = stages.get(sessionId);
  if (s) s.usedAt = Date.now();
}

/** The chats with pages behind the window (tests, diagnosis). */
export const backstageChats = (): string[] => [...stages.keys()];

/** Brings the chat's Browser tab up behind the window (once), and notes that it is in use. */
export async function ensureBackstage(sessionId: string): Promise<void> {
  const have = stages.get(sessionId);
  if (have) {
    have.usedAt = Date.now();
    return;
  }
  // Loaded on first use: the component, and what it needs around it (the panel has them from the app).
  const [{ BrowserTab }, { createRoot }, { TipProvider }] = await Promise.all([import('./BrowserTab'), import('react-dom/client'), import('@/ui')]);
  const again = stages.get(sessionId);
  if (again) {
    again.usedAt = Date.now();
    return;
  }
  while (stages.size >= BACKSTAGE_MAX) {
    const oldest = [...stages.entries()].sort((a, b) => a[1].usedAt - b[1].usedAt)[0];
    releaseBackstage(oldest[0]);
  }
  const el = document.createElement('div');
  el.style.cssText = 'position:absolute;inset:0;display:flex;flex-direction:column';
  hostEl().append(el);
  const root = createRoot(el);
  stages.set(sessionId, { el, root, usedAt: Date.now() });
  root.render(createElement(TipProvider, { children: createElement(BrowserTab, { sessionId, active: false, backstage: true }) }));
  sweeper ??= setInterval(sweep, 60_000);
}

/** The Browser tab behind the window says how its views are disposed; returns the undo for its unmount. */
export function backstageViews(sessionId: string, dispose: () => void): () => void {
  const s = stages.get(sessionId);
  if (s) s.dispose = dispose;
  return () => {
    const now = stages.get(sessionId);
    if (now && now.dispose === dispose) now.dispose = undefined;
  };
}

/**
 * Lets the chat's pages behind the window go: their views at once (the caller may be about to make
 * its own for the same tabs), the component a moment later, off the caller's stack, since the caller
 * may be another root in the middle of its commit.
 */
export function releaseBackstage(sessionId: string) {
  const s = stages.get(sessionId);
  if (!s) return;
  stages.delete(sessionId);
  try {
    s.dispose?.();
  } catch {
    /* the views are gone with the element below */
  }
  setTimeout(() => {
    s.root.unmount();
    s.el.remove();
  }, 0);
  if (!stages.size && sweeper) {
    clearInterval(sweeper);
    sweeper = undefined;
  }
}

function sweep() {
  const sessions = useStore.getState().sessions;
  for (const [id, s] of [...stages]) {
    const status = sessions[id]?.status;
    // A chat still at work keeps its pages: its agent may come back to them after a long step.
    const working = status === 'running' || status === 'awaiting' || status === 'starting';
    if (!sessions[id] || (!working && Date.now() - s.usedAt > BACKSTAGE_IDLE_MS)) releaseBackstage(id);
  }
}
