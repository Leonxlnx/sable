/**
 * The widget frames on screen, and the one thing the conversation asks of them while it scrolls:
 * to let the pointer through. A frame is another process; a wheel that lands on it is routed there
 * first, and a busy widget (a renderer still computing, a large picture) holds the scroll on the
 * spot. While the reader scrolls, every frame ignores the pointer, so the wheel stays with the
 * conversation; a moment after the scroll rests they take it again. Only the frames are touched
 * (a handful, the ones near the view), never the conversation's root: a style change there
 * restyles every row.
 */

const frames = new Set<HTMLIFrameElement>();
let scrolling = false;
let timer = 0;

/** How long after the last scroll the frames take the pointer again. */
export const SCROLL_REST_MS = 280;

/** A frame mounted (WidgetFrame); the returned function forgets it. */
export function trackFrame(el: HTMLIFrameElement): () => void {
  frames.add(el);
  if (scrolling) el.style.pointerEvents = 'none';
  return () => {
    frames.delete(el);
  };
}

/** The reader scrolls the conversation (Timeline: a wheel over it, a scroll it did not cause itself). */
export function readerScrolls() {
  if (!scrolling) {
    scrolling = true;
    for (const f of frames) f.style.pointerEvents = 'none';
  }
  clearTimeout(timer);
  timer = window.setTimeout(rest, SCROLL_REST_MS);
}

function rest() {
  scrolling = false;
  for (const f of frames) f.style.pointerEvents = '';
}

/** Who hears of a wheel over a frame (the conversations on screen). */
const wheelers = new Set<(frame: HTMLIFrameElement, dir: number) => void>();

/**
 * Hears of every wheel over a widget's frame (host.ts): the frame that took it and the way it turned
 * (-1 up, 1 down). The wheel itself never reaches the app (the frame is another document); the
 * conversation scrolls by it all the same, and reads that scroll as the reader's by this word
 * (Timeline.tsx). The returned function stops listening.
 */
export function onFrameWheel(fn: (frame: HTMLIFrameElement, dir: number) => void): () => void {
  wheelers.add(fn);
  return () => {
    wheelers.delete(fn);
  };
}

/** A frame said it heard a wheel (host.ts, inside the frame's message budget). */
export function frameWheeled(frame: HTMLIFrameElement, dir: unknown) {
  const d = typeof dir === 'number' && dir < 0 ? -1 : 1;
  for (const fn of wheelers) fn(frame, d);
}

/** For tests: whether frames ignore the pointer now. */
export const framesPassThrough = () => scrolling;
