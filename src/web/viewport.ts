import { useStore } from '../state/store';
import { isDrawer } from './drawer';

/**
 * The visible part of the page in a paired browser (`window.visualViewport`): its height and how far the
 * browser panned it, as `--vvh` and `--vvt` on the root, so the window stands exactly in it (web.css). An
 * on-screen keyboard (iPad Safari lays it over the page and pans to the focused field) shortens the window,
 * and the composer stays on its foot right above the keys, lifted once. While the keyboard is up the home
 * indicator's inset is not counted (`--web-sab`): the keys cover it.
 */
export function keyboardUp(viewportHeight: number, windowHeight: number): boolean {
  return windowHeight - viewportHeight > 120;
}

/**
 * The sidebar while the keyboard is up (a tablet held wide, the drawer's width or more): the keys leave about
 * 500 px of height, and the sidebar beside the chat took a third of the width from the composer and the turn
 * being written. It folds as the keyboard comes up and comes back as the keyboard goes, only if it was the
 * keyboard that folded it (`folded`; a fold or an open by the person meanwhile is theirs). Pure.
 */
export function keysSidebar(up: boolean, wasUp: boolean, open: boolean, folded: boolean): { open: boolean; folded: boolean } {
  if (up && !wasUp) return open ? { open: false, folded: true } : { open, folded: false };
  if (!up && wasUp) return folded && !open ? { open: true, folded: false } : { open, folded: false };
  // While the keys stay up a sidebar the person opens again is theirs: it stays, and stays when the keys go.
  return { open, folded: folded && !open };
}

export function startViewport() {
  const vv = window.visualViewport;
  const root = document.documentElement;
  let frame = 0;
  let wasUp = false;
  let folded = false;
  const apply = () => {
    frame = 0;
    const h = vv ? vv.height : window.innerHeight;
    const up = keyboardUp(h, window.innerHeight);
    root.style.setProperty('--vvh', `${Math.round(h)}px`);
    root.style.setProperty('--vvt', `${Math.round(Math.max(0, vv?.offsetTop ?? 0))}px`);
    root.style.setProperty('--web-sab', up ? '0px' : 'env(safe-area-inset-bottom, 0px)');
    if (up) root.dataset.keys = '';
    else delete root.dataset.keys;
    // Below the drawer's width the sidebar is a drawer that is closed anyway (web/drawer.ts).
    const s = useStore.getState();
    const next = keysSidebar(up, wasUp, s.ui.sidebarOpen, folded);
    wasUp = up;
    folded = next.folded;
    if (next.open !== s.ui.sidebarOpen && !isDrawer()) s.setUi({ sidebarOpen: next.open });
  };
  const soon = () => {
    if (!frame) frame = requestAnimationFrame(apply);
  };
  vv?.addEventListener('resize', soon);
  vv?.addEventListener('scroll', soon);
  window.addEventListener('resize', soon);
  apply();
}
