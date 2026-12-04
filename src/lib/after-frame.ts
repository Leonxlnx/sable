/**
 * A task right behind the frame under way, ahead of timers.
 *
 * `soon` is for a frame callback: what it is given runs once that frame is rendered. A timer of 0 ms
 * did not: after an input the page serves frames first (a title rolling, a pill gliding ask for one
 * every 16 ms), and the timer that was to build the new view after the veil's first frame ran two
 * frames late, 20 to 40 ms into a change of chat (N27, traced in the packaged app). `postTask` at
 * `user-blocking` runs before the next frame; a message is the fallback, a timer the last one.
 * Returns its cancel.
 */
export function soon(fn: () => void): () => void {
  let live = true;
  const run = () => {
    if (!live) return;
    live = false;
    fn();
  };
  const sch = (globalThis as { scheduler?: { postTask?: (f: () => void, o: { priority: 'user-blocking' }) => Promise<unknown> } }).scheduler;
  if (typeof sch?.postTask === 'function') sch.postTask(run, { priority: 'user-blocking' }).catch(() => {});
  else if (typeof MessageChannel === 'function') {
    const ch = new MessageChannel();
    ch.port1.onmessage = () => {
      ch.port1.close();
      run();
    };
    ch.port2.postMessage(0);
  } else setTimeout(run, 0);
  return () => void (live = false);
}

/** How long `afterFrame` waits for a frame at most (ms): a window that draws none goes on all the same. */
export const FRAME_CAP_MS = 120;

/**
 * Runs `fn` once the next frame is rendered (what was put in the page before the call is on its way
 * to the screen), or after `FRAME_CAP_MS` in a window that draws no frame (hidden, minimised).
 * Returns its cancel.
 */
export function afterFrame(fn: () => void, cap = FRAME_CAP_MS): () => void {
  let live = true;
  let stop = () => {};
  const run = () => {
    if (!live) return;
    live = false;
    clearTimeout(timer);
    fn();
  };
  const timer = setTimeout(run, cap);
  // (No frames at all, outside a page: the next task.)
  const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(() => (stop = soon(run))) : 0;
  if (!raf) stop = soon(run);
  return () => {
    live = false;
    clearTimeout(timer);
    if (raf) cancelAnimationFrame(raf);
    stop();
  };
}
