/**
 * Touch in the browser's desktop interface: `data-touch` on the root while the pointer is coarse (an iPad
 * without a trackpad), read by web.css for the larger targets. Changes with the input in use.
 */
export function startTouch() {
  const root = document.documentElement;
  const coarse = window.matchMedia?.('(pointer: coarse)');
  const mark = () => {
    if (coarse?.matches) root.dataset.touch = '';
    else delete root.dataset.touch;
  };
  coarse?.addEventListener('change', mark);
  mark();
}
