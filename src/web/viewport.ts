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

export function startViewport() {
  const vv = window.visualViewport;
  const root = document.documentElement;
  let frame = 0;
  const apply = () => {
    frame = 0;
    const h = vv ? vv.height : window.innerHeight;
    root.style.setProperty('--vvh', `${Math.round(h)}px`);
    root.style.setProperty('--vvt', `${Math.round(Math.max(0, vv?.offsetTop ?? 0))}px`);
    root.style.setProperty('--web-sab', keyboardUp(h, window.innerHeight) ? '0px' : 'env(safe-area-inset-bottom, 0px)');
  };
  const soon = () => {
    if (!frame) frame = requestAnimationFrame(apply);
  };
  vv?.addEventListener('resize', soon);
  vv?.addEventListener('scroll', soon);
  window.addEventListener('resize', soon);
  apply();
}
