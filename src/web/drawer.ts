import { useStore } from '../state/store';

/** Below this width the sidebar is a drawer over the stage (web.css), closed when a chat opens or the stage is touched. */
export const DRAWER_MAX = 899;

export const isDrawer = (width = window.innerWidth) => width <= DRAWER_MAX;

/**
 * What a change of width does to the sidebar (a tablet turned, a window dragged). Turned narrow, the sidebar
 * becomes a drawer over the chat: it closes, and that it stood open is kept. Turned wide again, it comes back
 * if it stood open. Pure: `kept` travels with the caller.
 */
export function turned(wasDrawer: boolean, nowDrawer: boolean, open: boolean, kept: boolean): { open: boolean; kept: boolean } {
  if (wasDrawer === nowDrawer) return { open, kept };
  return nowDrawer ? { open: false, kept: open } : { open: open || kept, kept: false };
}

/**
 * The sidebar as a drawer in a narrow browser window: it starts closed, a chat picked in it closes it, and a
 * press on the stage beside it closes it (and does nothing else). Wider, the desktop's own sidebar. A turn
 * of the tablet to portrait closes it (it lay over the chat that was being read) and the turn back brings it back.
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
    const next = turned(drawer, now, s.ui.sidebarOpen, kept);
    drawer = now;
    kept = next.kept;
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
