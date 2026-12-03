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
