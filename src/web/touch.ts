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
  document.addEventListener('pointerdown', (e) => e.pointerType === 'touch' && touched(e.target as Element | null), { capture: true, passive: true });
}

/**
 * The pieces whose tools the desktop shows under the pointer (web.css gives each its rule): a message and
 * its row of acts, a turn and its figures, a row of the side panel, a step with a server's Stop.
 */
export const TOUCH_HOSTS = '.tl-item, .tg, .rail-row-host, .agx-row, .agx-card, .tool[data-server]';

let last: Element[] = [];

/**
 * A finger came down on `target`: every such piece round it is marked `data-touched` (a message inside its
 * turn marks both), and what was marked before and is not touched now lets go. One attribute on at most a
 * few elements, written only when the touch lands somewhere else: nothing is listened for per frame.
 */
export function touched(target: Element | null) {
  const now: Element[] = [];
  for (let el = target?.closest?.(TOUCH_HOSTS) ?? null; el; el = el.parentElement?.closest(TOUCH_HOSTS) ?? null) now.push(el);
  for (const el of last) if (!now.includes(el)) el.removeAttribute('data-touched');
  for (const el of now) if (!el.hasAttribute('data-touched')) el.setAttribute('data-touched', '');
  last = now;
}
