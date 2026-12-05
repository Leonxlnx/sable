/**
 * How high above the dock's bottom edge what it holds begins (the farthest strip of the composer's
 * stack, or a prompt card above it), read from the layout, never from a drawn box: the composer may
 * be gliding in. The conversation ends there (timeline.css `.tl-scroll` clip, `--dock-cut`): no word
 * of it stands behind the pane, its strips or a card, where the glass showed it half through; the
 * pane is glass over the field alone. 0 when there is no composer (a race keeps its whole
 * conversation).
 */
export function dockTop(dock: HTMLElement): number {
  const inner = dock.querySelector<HTMLElement>('.dock-inner');
  if (!inner || !inner.querySelector('.cmp-card')) return 0;
  return Math.max(0, dock.offsetHeight - inner.offsetTop);
}

/**
 * How high above the dock's bottom edge its own composer pane begins (the card's top), from the layout
 * as `dockTop` is (offsets up to the dock, no transform counts): the pane's edge can stand a few px above
 * what the cut names. 0 without a card.
 */
export function cardTop(dock: HTMLElement): number {
  const card = dock.querySelector<HTMLElement>('.cmp-card');
  if (!card) return 0;
  let y = 0;
  for (let n: HTMLElement | null = card; n && n !== dock; n = n.offsetParent as HTMLElement | null) y += n.offsetTop;
  return Math.max(0, dock.offsetHeight - y);
}
