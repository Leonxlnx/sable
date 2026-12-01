import { useStore } from '../state/store';

/** Below this width the sidebar is a drawer over the stage (web.css), closed when a chat opens or the stage is touched. */
export const DRAWER_MAX = 899;

export const isDrawer = (width = window.innerWidth) => width <= DRAWER_MAX;

/**
 * The sidebar as a drawer in a narrow browser window: it starts closed, a chat picked in it closes it, and a
 * press on the stage beside it closes it (and does nothing else). Wider, the desktop's own sidebar.
 */
export function startDrawer() {
  const root = document.documentElement;
  const mark = () => {
    if (isDrawer()) root.dataset.drawer = '';
    else delete root.dataset.drawer;
  };
  mark();
  window.addEventListener('resize', mark);
  if (isDrawer()) useStore.getState().setUi({ sidebarOpen: false });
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
