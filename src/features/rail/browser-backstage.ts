import { createElement, type ComponentType, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import type { Root } from 'react-dom/client';
import { uiZoom } from '@/lib/motion';
import { useStore } from '@/state/store';
import { deckEntry, evictable, placedBox, type DeckEntry } from './deck-model';

/**
 * Every chat's Browser tab, kept alive for the chat's whole life in the desktop app: its pages are
 * never made again by a change of chat.
 *
 * A <webview> loses its page whenever it leaves the document or moves in it (measured in Electron
 * 45: `moveBefore` too), and the side panel is made anew for each chat, so a page that lived in the
 * panel was loaded again on every switch: what was typed, scrolled or opened in it was gone. Here
 * each chat's Browser tab (the whole tab: its bar, its pages, the agent's pointer) is mounted once,
 * in a box of its own at the end of the document, and only PLACED: over the chat's pane in the
 * panel while it shows (`placeStage`, from `BrowserSlot`), and otherwise behind the window, at the
 * panel's size, under everything and at no opacity, where the agent's tools still work it and a
 * picture can be taken (a view outside the window, or `visibility: hidden`, is never painted).
 *
 * Over the pane the box follows the pane's place (a resize, the panel's own motion, a veil that
 * resolves the panel's contents: the same veil is laid over the page). At most `BROWSER_LIVE_MAX`
 * chats keep pages alive; beyond that the one unused longest is let go, its addresses kept, and its
 * agent is told the page was loaded again when it next works it (browser-agent.ts).
 */

interface Stage {
  el: HTMLDivElement;
  root: Root;
  usedAt: number;
  /** The chat's pane while its panel is mounted, and whether the pane shows. */
  slot?: HTMLElement;
  active: boolean;
  /** The last box the pane had, in layout pixels: a page behind the window keeps that size. */
  size?: { w: number; h: number };
  raf: number;
  watch?: () => void;
  /** Veils of the panel laid over the page too, by the veil they copy. */
  veils: Map<Element, HTMLElement>;
  fades: Animation[];
}

/** How many chats keep their pages alive at once; the one unused longest goes first. */
export const BROWSER_LIVE_MAX = 4;

/** Over everything in the window but floating layers (menus 50, dialogs 60, toasts 70, the launch 64). */
const PLACED_Z = 20;

type TabComponent = ComponentType<{ sessionId: string; active: boolean }>;
let Tab: TabComponent | undefined;
type Tips = ComponentType<{ children: ReactNode }>;
let TipProvider: Tips | undefined;
let createRoot: ((el: HTMLElement) => Root) | undefined;

const stages = new Map<string, Stage>();
let host: HTMLDivElement | undefined;
let sweeper: ReturnType<typeof setInterval> | undefined;

function hostEl(): HTMLDivElement {
  if (host?.isConnected) return host;
  host = document.createElement('div');
  // No box of its own: each stage is fixed to the window by itself.
  host.className = 'bw-deck';
  document.body.append(host);
  return host;
}

/** Whether the chat's pages are behind the window right now (alive, but not over its pane). */
export const inBackstage = (sessionId: string): boolean => {
  const s = stages.get(sessionId);
  return !!s && !(s.slot && s.active);
};

/** A tool asked for the chat's pages: they stay. */
export function touchBackstage(sessionId: string) {
  const s = stages.get(sessionId);
  if (s) s.usedAt = Date.now();
}

/** The chats whose pages are alive (tests, diagnosis). */
export const backstageChats = (): string[] => [...stages.keys()];

async function load(): Promise<void> {
  if (Tab && TipProvider && createRoot) return;
  const [tab, dom, ui] = await Promise.all([import('./BrowserTab'), import('react-dom/client'), import('@/ui')]);
  Tab ??= tab.BrowserTab;
  createRoot ??= dom.createRoot;
  TipProvider ??= ui.TipProvider;
}

/** The panel hands over what it already has loaded, so its first frame does not wait for an import. */
export function provideTab(tab: TabComponent, tips: Tips, make: (el: HTMLElement) => Root) {
  Tab ??= tab;
  TipProvider ??= tips;
  createRoot ??= make;
}

function render(id: string, s: Stage, sync: boolean) {
  if (!Tab || !TipProvider) return;
  const node = createElement(TipProvider, { children: createElement(Tab, { sessionId: id, active: !!s.slot && s.active }) });
  if (sync) flushSync(() => s.root.render(node));
  else s.root.render(node);
}

/** The chat's stage, made (behind the window) when it has none. */
function stageFor(id: string): Stage | undefined {
  const have = stages.get(id);
  if (have) return have;
  if (!Tab || !createRoot) return undefined;
  for (;;) {
    const out = evictable(entries(), BROWSER_LIVE_MAX - 1);
    if (!out) break;
    releaseBackstage(out);
  }
  const el = document.createElement('div');
  el.className = 'app-rail-probe bw-stage';
  hostEl().append(el);
  const s: Stage = { el, root: createRoot(el), usedAt: Date.now(), active: false, raf: 0, veils: new Map(), fades: [] };
  stages.set(id, s);
  hide(s);
  sweeper ??= setInterval(sweep, 60_000);
  return s;
}

const entries = (): DeckEntry[] => {
  const { sessions, ui } = useStore.getState();
  return [...stages].map(([id, s]) => deckEntry(id, s.usedAt, { overPane: !!s.slot && s.active, onScreen: ui.activeSessionId === id, status: sessions[id]?.status, background: sessions[id]?.background }));
};

const isWorking = (status: string | undefined) => status === 'running' || status === 'awaiting' || status === 'starting';

/** Brings the chat's Browser tab up behind the window (once), and notes that it is in use. */
export async function ensureBackstage(sessionId: string): Promise<void> {
  const have = stages.get(sessionId);
  if (have) {
    have.usedAt = Date.now();
    return;
  }
  await load();
  const s = stageFor(sessionId);
  if (!s) return;
  s.usedAt = Date.now();
  render(sessionId, s, false);
}

/**
 * The chat's pane in the panel (`BrowserSlot`): while it shows, the chat's Browser tab is laid over
 * it; while it does not (another pane, the panel closed), the tab waits behind the window. Returns
 * what the pane calls when it goes.
 */
export function placeStage(sessionId: string, slot: HTMLElement, active: boolean): () => void {
  const s = stageFor(sessionId);
  if (!s) return () => {};
  s.slot = slot;
  s.active = active;
  s.usedAt = Date.now();
  // After the commit that made the pane, before its frame: the panel's own layout effects (its veil) are done by then.
  queueMicrotask(() => {
    if (stages.get(sessionId) !== s || s.slot !== slot) return;
    render(sessionId, s, true);
    if (s.active) show(s);
    else hide(s);
  });
  return () => {
    if (stages.get(sessionId) !== s || s.slot !== slot) return;
    s.slot = undefined;
    s.active = false;
    s.usedAt = Date.now();
    hide(s);
    render(sessionId, s, false);
  };
}

/** Over the pane: placed, followed, and veiled as the panel is. */
function show(s: Stage) {
  const { el } = s;
  el.removeAttribute('inert');
  el.removeAttribute('aria-hidden');
  el.dataset.placed = '';
  el.style.cssText = `position:fixed;z-index:${PLACED_Z};display:flex;flex-direction:column;overflow:hidden`;
  place(s);
  watch(s);
  // What already covers the pane (a veil the panel resolves through) covers the page from its first frame.
  for (const v of veilsOver(s.slot!)) mirrorVeil(s, v);
  mirrorFades(s);
  follow(s);
}

/** Behind the window: painted (so the agent can take a picture) but never seen or reached. */
function hide(s: Stage) {
  const { el } = s;
  cancelAnimationFrame(s.raf);
  s.raf = 0;
  s.watch?.();
  s.watch = undefined;
  for (const v of s.veils.values()) v.remove();
  s.veils.clear();
  for (const a of s.fades) a.cancel();
  s.fades = [];
  el.inert = true;
  el.setAttribute('aria-hidden', 'true');
  delete el.dataset.placed;
  // At the pane's own size when it had one, so the page is laid out as the person will see it.
  const size = s.size ? `width:${s.size.w}px;height:${s.size.h}px` : 'width:calc(var(--rail-fit, 420px) - var(--gap, 10px));bottom:0';
  el.style.cssText = `position:fixed;top:74px;right:0;${size};z-index:-1;opacity:0;pointer-events:none;display:flex;flex-direction:column;overflow:hidden;contain:strict`;
}

/** Puts the box over the pane; whether it moved. */
function place(s: Stage): boolean {
  if (!s.slot) return false;
  const z = uiZoom();
  const b = placedBox(s.slot.getBoundingClientRect(), z);
  if (b.w < 1 || b.h < 1) return false;
  s.size = { w: b.w, h: b.h };
  const st = s.el.style;
  const next = [`${b.x}px`, `${b.y}px`, `${b.w}px`, `${b.h}px`];
  if (st.left === next[0] && st.top === next[1] && st.width === next[2] && st.height === next[3]) return false;
  st.left = next[0];
  st.top = next[1];
  st.width = next[2];
  st.height = next[3];
  return true;
}

/** Ancestors of the pane, nearest first, up to the window's body. */
function chain(slot: HTMLElement): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (let el = slot.parentElement; el && el !== document.body; el = el.parentElement) out.push(el);
  return out;
}

/** Whether the pane or anything around it is moving (a slide, a fade, the panel's own spring). */
function moving(slot: HTMLElement): boolean {
  for (const el of [slot, ...chain(slot)]) {
    for (const a of el.getAnimations()) if (a.playState === 'running' || a.pending) return true;
  }
  return false;
}

/**
 * Follows the pane frame by frame while anything moves it, and stops three still frames after
 * (nothing runs at rest). The box is placed in the same frame the pane's layout is read.
 */
function follow(s: Stage) {
  if (s.raf || !s.slot || !s.active) return;
  let still = 0;
  const tick = () => {
    s.raf = 0;
    if (!s.slot || !s.active) return;
    const moved = place(s);
    still = moved || moving(s.slot) ? 0 : still + 1;
    if (still < 3) s.raf = requestAnimationFrame(tick);
  };
  s.raf = requestAnimationFrame(tick);
}

/** What around the pane can move it or veil it: its size, the window's, the panel's attributes and the veils put into it. */
function watch(s: Stage) {
  s.watch?.();
  const slot = s.slot!;
  const ro = new ResizeObserver(() => {
    place(s);
    follow(s);
  });
  ro.observe(slot);
  const mo = new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === 'childList') {
        for (const n of r.addedNodes) if (n instanceof HTMLElement && n.classList.contains('veil')) mirrorVeil(s, n);
        for (const n of r.removedNodes) {
          const copy = s.veils.get(n as Element);
          if (copy) {
            copy.remove();
            s.veils.delete(n as Element);
          }
        }
      }
    }
    place(s);
    mirrorFades(s);
    follow(s);
  });
  for (const el of chain(slot)) mo.observe(el, { attributes: true, childList: true });
  const onMove = (e: Event) => {
    if (e.target instanceof Node && e.target.contains(slot)) {
      mirrorFades(s);
      follow(s);
    }
  };
  const onResize = () => {
    place(s);
    follow(s);
  };
  document.addEventListener('animationstart', onMove, true);
  document.addEventListener('transitionrun', onMove, true);
  window.addEventListener('resize', onResize);
  s.watch = () => {
    ro.disconnect();
    mo.disconnect();
    document.removeEventListener('animationstart', onMove, true);
    document.removeEventListener('transitionrun', onMove, true);
    window.removeEventListener('resize', onResize);
  };
}

/** The veils that stand over the pane now: direct children of its ancestors. */
function veilsOver(slot: HTMLElement): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (const el of chain(slot)) for (const c of el.children) if (c instanceof HTMLElement && c.classList.contains('veil')) out.push(c);
  return out;
}

/** Lays a copy of the panel's veil over the page, on the veil's own clock (its quarters' animations, started together). */
function mirrorVeil(s: Stage, v: HTMLElement) {
  if (s.veils.has(v) || !s.active) return;
  const copy = v.cloneNode(true) as HTMLElement;
  const from = [...v.children];
  const to = [...copy.children];
  from.forEach((layer, i) => {
    const target = to[i];
    if (!(target instanceof HTMLElement)) return;
    for (const a of layer.getAnimations()) {
      const effect = a.effect as KeyframeEffect | null;
      if (!effect) continue;
      const b = target.animate(effect.getKeyframes(), effect.getTiming());
      if (a.startTime !== null) b.startTime = a.startTime;
      else if (a.currentTime !== null) b.currentTime = a.currentTime;
    }
  });
  s.el.append(copy);
  s.veils.set(v, copy);
}

/**
 * A fade of the pane or around it (the pane coming forward in the tab row) plays on the box too, on
 * the same clock; where it moves is followed by `follow`, which reads the place as drawn.
 */
function mirrorFades(s: Stage) {
  if (!s.slot || !s.active) return;
  const seen = new Set(s.fades.map((a) => (a as Animation & { from?: Animation }).from));
  for (const el of [s.slot, ...chain(s.slot)]) {
    for (const a of el.getAnimations()) {
      if (seen.has(a) || a.playState === 'finished' || !(a.effect instanceof KeyframeEffect)) continue;
      const frames = a.effect.getKeyframes();
      if (!frames.some((f) => f.opacity !== undefined)) continue;
      const only = frames.map((f) => ({ offset: f.offset, easing: f.easing, opacity: f.opacity ?? 1 }));
      const b = s.el.animate(only, a.effect.getTiming()) as Animation & { from?: Animation };
      b.from = a;
      if (a.startTime !== null) b.startTime = a.startTime;
      else if (a.currentTime !== null) b.currentTime = a.currentTime;
      s.fades.push(b);
      void b.finished.then(
        () => (s.fades = s.fades.filter((x) => x !== b)),
        () => {},
      );
    }
  }
}

/**
 * Lets the chat's pages go: the component unmounts (its views with it, their addresses kept in the
 * tab's store), off the caller's stack, since the caller may be another root in the middle of its commit.
 */
export function releaseBackstage(sessionId: string) {
  const s = stages.get(sessionId);
  if (!s) return;
  stages.delete(sessionId);
  hide(s);
  setTimeout(() => {
    s.root.unmount();
    s.el.remove();
  }, 0);
  if (!stages.size && sweeper) {
    clearInterval(sweeper);
    sweeper = undefined;
  }
}

/** A chat that is gone lets its pages go. */
function sweep() {
  const sessions = useStore.getState().sessions;
  for (const id of [...stages.keys()]) if (!sessions[id]) releaseBackstage(id);
}
