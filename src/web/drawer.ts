import { useStore } from '../state/store';

/** Below this width the sidebar is a drawer over the stage (web.css), closed when a chat opens or the stage is touched. */
export const DRAWER_MAX = 899;

export const isDrawer = (width = window.innerWidth) => width <= DRAWER_MAX;

/**
 * What a change of width does to the sidebar (a tablet turned, a window dragged). Turned narrow, the sidebar
 * becomes a drawer over the chat: it closes, and that it stood open is kept. Turned wide again, it comes back
 * if it stood open. Pure: `kept` travels with the caller.
 *
 * Turned wide while the on-screen keyboard is up (`keys`: typing in portrait, then the tablet turned), it does
 * not come back over the composer being typed in: the restore is `owed` to the keyboard (web/viewport.ts), which
 * brings it back as the keys go, as a sidebar the keys folded, and lets the person's own toggle meanwhile win
 * (0.3.3 review #4: the drawer restored it while typing, and the keyboard folds only as the keys come up).
 */
export function turned(wasDrawer: boolean, nowDrawer: boolean, open: boolean, kept: boolean, keys = false): { open: boolean; kept: boolean; owed?: boolean } {
  if (wasDrawer === nowDrawer) return { open, kept };
  if (nowDrawer) return { open: false, kept: open };
  if (kept && !open && keys) return { open: false, kept: false, owed: true };
  return { open: open || kept, kept: false };
}

/**
 * The keyboard as web/viewport.ts tells the drawer: whether it is up on a touch screen (as last read), and taking a
 * restore the drawer owes until the keys go (`turned`'s `owed`). Registered by `startViewport`; none, no keyboard.
 */
let keyboard: { up: () => boolean; owe: () => void } | null = null;
export function keyboardForDrawer(k: { up: () => boolean; owe: () => void } | null) {
  keyboard = k;
}

/**
 * The sidebar as a drawer in a narrow browser window: it starts closed, a chat picked in it closes it, and a
 * press on the stage beside it closes it (and does nothing else). Wider, the desktop's own sidebar. A turn
 * of the tablet to portrait closes it (it lay over the chat that was being read) and the turn back brings it back
 * (once the keyboard is down, when it is up: `turned`).
 */
export function startDrawer() {
  const root = document.documentElement;
  let drawer = false;
  let kept = false;
  const mark = () => {
    const now = isDrawer();
    if (now) root.dataset.drawer = '';
    else delete root.dataset.drawer;
    const s = useStore.getState();
    const next = turned(drawer, now, s.ui.sidebarOpen, kept, !!keyboard?.up());
    drawer = now;
    kept = next.kept;
    if (next.owed) keyboard?.owe();
    if (next.open !== s.ui.sidebarOpen) s.setUi({ sidebarOpen: next.open });
  };
  mark();
  window.addEventListener('resize', mark);
  let active = useStore.getState().ui.activeSessionId;
  useStore.subscribe((s) => {
    if (s.ui.activeSessionId === active) return;
    active = s.ui.activeSessionId;
    if (isDrawer() && s.ui.sidebarOpen) s.setUi({ sidebarOpen: false });
  });
  document.addEventListener(
    'pointerdown',
    (e) => {
      const s = useStore.getState();
      if (!isDrawer() || !s.ui.sidebarOpen) return;
      const t = e.target as Element | null;
      if (!t?.closest('.stage') || t.closest('.topbar-home, [aria-label="Show sidebar"], [aria-label="Hide sidebar"]')) return;
      e.preventDefault();
      e.stopPropagation();
      s.setUi({ sidebarOpen: false });
    },
    true,
  );
}
