import { afterFrame } from '@/lib/after-frame';

/**
 * "This chat is about to open": said in the click, before anything is known about how long the
 * chat takes to be here. A chat not in memory is fetched first (`openSession` holds the view for
 * up to 160 ms), and until the view changed the click had no answer on the stage. The stage
 * listens and starts its veil at once (`useShownView` in App.tsx); the open itself goes on as ever.
 *
 * A listener that answers `true` has put something in the page that is to be on screen before the
 * open's own work begins (the stage, for a chat whose conversation is in the window: its veil).
 * `openCued` then opens one frame later: the click's task ends with nothing but the veil, which is
 * on screen within a frame, and the sidebar, the top bar and the conversation follow in one commit
 * under it. Opened in the click's own task, that task rendered the sidebar and the top bar first, the
 * frame after it painted them, and the conversation was built a third step later: 50 to 80 ms of a
 * change of chat went by before its view was begun (N27).
 */
type Listener = (sessionId: string) => boolean | void;

const listeners = new Set<Listener>();

/** Says it; `true` when a listener wants a frame before the open. */
export function cueOpen(sessionId: string): boolean {
  let frame = false;
  for (const l of listeners) if (l(sessionId) === true) frame = true;
  return frame;
}

/** Opens that wait for their frame, in the order they were asked. */
const waiting: (() => void)[] = [];

/**
 * Says it and opens: at once, or behind the frame a listener asked for. An open asked for while
 * another still waits goes behind it, in the same task: the order of two quick clicks is kept.
 */
export function openCued(sessionId: string, open: (sessionId: string) => void) {
  const frame = cueOpen(sessionId);
  if (!frame && !waiting.length) return open(sessionId);
  // The open is a frame away: what answers the click at once does so now (the sidebar's pill).
  if (frame) for (const l of waits) l(sessionId);
  waiting.push(() => open(sessionId));
  if (waiting.length > 1) return;
  afterFrame(() => {
    for (const go of waiting.splice(0)) go();
  });
}

const waits = new Set<(sessionId: string) => void>();

/**
 * Told in the click whose open waits for its frame: the click's own answer outside the stage is given
 * here, without React (the sidebar moves its pill to the row: SessionRow.tsx `leadPill`), so it is on
 * screen with the veil's first frame and not with the conversation, 150 to 250 ms later.
 */
export function onOpenWait(l: (sessionId: string) => void): () => void {
  waits.add(l);
  return () => void waits.delete(l);
}

export function onOpenCue(l: Listener): () => void {
  listeners.add(l);
  return () => void listeners.delete(l);
}
