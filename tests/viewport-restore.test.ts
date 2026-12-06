import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The sidebar a tablet's keyboard folded (web/viewport.ts) and the drawer (web/drawer.ts), run as the desk
 * runs them (desk-main.tsx: the viewport first, then the drawer) against a stand-in of the page: a window
 * whose width and height turn, a visible viewport the keyboard shortens, and frames the test plays. A
 * restore owed by the keys waits through portrait (Codex's #2 on 0.3.2), and the person's own toggle
 * meanwhile cancels it (the review of desk round 10: that was tested only as source text).
 */

type Listener = () => void;

function tablet(width: number, height: number) {
  const on = new Map<object, Map<string, Listener[]>>();
  const listen = (target: object) => (type: string, f: Listener) => {
    const byType = on.get(target) ?? new Map<string, Listener[]>();
    on.set(target, byType);
    byType.set(type, [...(byType.get(type) ?? []), f]);
  };
  const emit = (target: object, type: string) => on.get(target)?.get(type)?.forEach((f) => f());
  const frames: Listener[] = [];
  const vv = { height, offsetTop: 0, addEventListener: (t: string, f: Listener) => listen(vv)(t, f) };
  const win = { innerWidth: width, innerHeight: height, visualViewport: vv, addEventListener: (t: string, f: Listener) => listen(win)(t, f) };
  const root = { style: { setProperty: () => undefined }, dataset: { touch: '' } as Record<string, string> };
  const doc = { documentElement: root, activeElement: null, addEventListener: () => undefined };
  vi.stubGlobal('window', win);
  vi.stubGlobal('document', doc);
  vi.stubGlobal('requestAnimationFrame', (f: Listener) => frames.push(f));
  const flush = () => {
    while (frames.length) frames.shift()!();
  };
  return {
    /** The on-screen keyboard comes up (the visible viewport 400 px shorter) or goes. */
    keys(up: boolean) {
      vv.height = up ? win.innerHeight - 400 : win.innerHeight;
      emit(vv, 'resize');
      flush();
    },
    /** The tablet turned: the window takes the new size, with the keys as they are. */
    turn(w: number, h: number, keysUp: boolean) {
      win.innerWidth = w;
      win.innerHeight = h;
      vv.height = keysUp ? h - 400 : h;
      emit(win, 'resize');
      emit(vv, 'resize');
      flush();
    },
  };
}

async function start(width: number, height: number) {
  vi.resetModules();
  const { useStore } = await import('../src/state/store');
  const { startViewport } = await import('../src/web/viewport');
  const { startDrawer } = await import('../src/web/drawer');
  useStore.getState().setUi({ sidebarOpen: true });
  const page = tablet(width, height);
  startViewport();
  startDrawer();
  const open = () => useStore.getState().ui.sidebarOpen;
  const toggle = (to: boolean) => useStore.getState().setUi({ sidebarOpen: to });
  return { page, open, toggle };
}

beforeEach(() => vi.unstubAllGlobals());
afterEach(() => vi.unstubAllGlobals());

describe('the sidebar the keyboard folded, through a turn of the tablet', () => {
  it('comes back once the page is wide again when nobody touched it meanwhile', async () => {
    const { page, open } = await start(1180, 820);
    expect(open()).toBe(true);
    page.keys(true);
    expect(open()).toBe(false);
    page.turn(820, 1180, true);
    page.keys(false);
    // Portrait: the sidebar is a drawer, which stays closed; the restore is owed.
    expect(open()).toBe(false);
    page.turn(1180, 820, false);
    expect(open()).toBe(true);
  });

  it('the person’s own toggle cancels the owed restore: opened and closed in portrait, it stays closed when turned back', async () => {
    const { page, open, toggle } = await start(1180, 820);
    page.keys(true);
    expect(open()).toBe(false);
    page.turn(820, 1180, true);
    // The person opens the drawer and closes it again.
    toggle(true);
    toggle(false);
    page.keys(false);
    page.turn(1180, 820, false);
    expect(open()).toBe(false);
  });

  it('a toggle while the keys are still up, wide, is the person’s too: the keys going leave it as they set it', async () => {
    const { page, open, toggle } = await start(1180, 820);
    page.keys(true);
    expect(open()).toBe(false);
    toggle(true);
    toggle(false);
    page.keys(false);
    expect(open()).toBe(false);
  });
});

describe('the sidebar the drawer kept, turned wide while typing (0.3.3 review #4)', () => {
  it('turned wide with the keys still up, it waits for the keys to go', async () => {
    const { page, open } = await start(1180, 820);
    // Portrait: the drawer closes it and keeps that it stood open.
    page.turn(820, 1180, false);
    expect(open()).toBe(false);
    // Typing in portrait, then the tablet turns wide with the keys still up.
    page.keys(true);
    page.turn(1180, 820, true);
    expect(open()).toBe(false);
    page.keys(false);
    expect(open()).toBe(true);
  });

  it('the person’s own toggle while the keys are up wins over the restore owed', async () => {
    const { page, open, toggle } = await start(1180, 820);
    page.turn(820, 1180, false);
    page.keys(true);
    page.turn(1180, 820, true);
    toggle(true);
    toggle(false);
    page.keys(false);
    expect(open()).toBe(false);
  });

  it('turned wide as the keys go, or with no keys up, it comes back at once', async () => {
    const a = await start(1180, 820);
    a.page.turn(820, 1180, false);
    a.page.keys(true);
    a.page.turn(1180, 820, false);
    expect(a.open()).toBe(true);
    const b = await start(1180, 820);
    b.page.turn(820, 1180, false);
    b.page.turn(1180, 820, false);
    expect(b.open()).toBe(true);
  });

  it('turned (pure): wide with the keys up owes the restore, never opens over them', async () => {
    const { turned } = await import('../src/web/drawer');
    expect(turned(true, false, false, true, true)).toEqual({ open: false, kept: false, owed: true });
    expect(turned(true, false, false, true, false)).toEqual({ open: true, kept: false });
    expect(turned(true, false, false, false, true)).toEqual({ open: false, kept: false });
    expect(turned(false, true, true, false, true)).toEqual({ open: false, kept: true });
  });
});
