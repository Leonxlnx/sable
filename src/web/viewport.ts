import { useStore } from '../state/store';
import { isDrawer, keyboardForDrawer } from './drawer';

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
 * The sidebar while the keyboard is up (a touch tablet held wide, the drawer's width or more): the keys leave
 * about 500 px of height, and the sidebar beside the chat took a third of the width from the composer and the
 * turn being written. It folds as the keyboard comes up and comes back as the keyboard goes, only if it was
 * the keyboard that folded it (`folded`). Never while the focus is inside the sidebar (`inside`: a name being
 * edited there raised the keys, and folding would hide the field being typed in), and never without touch
 * (`touch`: a desktop browser's pinch zoom also shrinks the visible page). Pure; a change the person makes
 * while the keys stay up clears `folded` (startViewport's subscription), so it is never undone.
 * The restore is owed until it can be paid: with the keys down below the drawer's width (`drawer`: the tablet
 * turned to portrait meanwhile) the sidebar is a drawer that stays closed, so `folded` is kept and the sidebar
 * comes back once the page is wide again (a resize runs this too). The person's own toggle cancels it.
 * The drawer hands over the other way round too: a sidebar it closed for portrait, turned wide while the keys are
 * up, is owed here as a fold (`keyboardForDrawer`; web/drawer.ts `turned`), so it comes back as the keys go.
 */
export function keysSidebar(up: boolean, wasUp: boolean, open: boolean, folded: boolean, inside = false, touch = true, drawer = false): { open: boolean; folded: boolean } {
  if (up && !wasUp && open && touch && !inside && !drawer) return { open: false, folded: true };
  if (up) return { open, folded: folded && !open };
  if (folded && !open) return drawer ? { open: false, folded: true } : { open: true, folded: false };
  return { open, folded: false };
}

export function startViewport() {
  const vv = window.visualViewport;
  const root = document.documentElement;
  let frame = 0;
  let wasUp = false;
  let folded = false;
  // The sidebar's state as this code last set it: any other change is the person's, and ends the fold.
  let ours: boolean | null = null;
  useStore.subscribe((st) => {
    if (ours === null || st.ui.sidebarOpen === ours) return;
    ours = null;
    folded = false;
  });
  // The drawer, turned wide while the keys are up, leaves the sidebar it kept closed and owes it here: a fold.
  keyboardForDrawer({
    up: () => wasUp && 'touch' in root.dataset,
    owe: () => {
      folded = true;
      ours = useStore.getState().ui.sidebarOpen;
    },
  });
  const apply = () => {
    frame = 0;
    const h = vv ? vv.height : window.innerHeight;
    const up = keyboardUp(h, window.innerHeight);
    root.style.setProperty('--vvh', `${Math.round(h)}px`);
    root.style.setProperty('--vvt', `${Math.round(Math.max(0, vv?.offsetTop ?? 0))}px`);
    root.style.setProperty('--web-sab', up ? '0px' : 'env(safe-area-inset-bottom, 0px)');
    if (up) root.dataset.keys = '';
    else delete root.dataset.keys;
    // Below the drawer's width the sidebar is a drawer that is closed anyway (web/drawer.ts): a restore waits.
    const s = useStore.getState();
    const inside = !!document.activeElement?.closest?.('.app-side');
    const next = keysSidebar(up, wasUp, s.ui.sidebarOpen, folded, inside, 'touch' in root.dataset, isDrawer());
    wasUp = up;
    folded = next.folded;
    if (next.open !== s.ui.sidebarOpen) {
      ours = next.open;
      s.setUi({ sidebarOpen: next.open });
    } else if (!folded) ours = null;
  };
  const soon = () => {
    if (!frame) frame = requestAnimationFrame(apply);
  };
  vv?.addEventListener('resize', soon);
  vv?.addEventListener('scroll', soon);
  window.addEventListener('resize', soon);
  apply();
}
