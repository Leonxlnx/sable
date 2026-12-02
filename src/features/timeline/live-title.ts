/**
 * How the live line's title changes (TurnView `useCross`), pure. A title that changes crosses in
 * place: the old word fades out where it stands (a copy of it laid over the line) while the new one
 * fades in under it, on one linear clock, so the two opacities always add up to one and the line
 * never stands without a word (it used to fade through nothing: the old word out in 80 ms, then the
 * new one in, and a longer one held back another 60 ms: about 100 ms with no title, at every change;
 * "Starting" to "Thinking" read as the line going out). A line still arriving (a checkpoint just
 * closed and the next live line's words are fading in, timeline.css `next-in`) takes its first real
 * title at once, with no cross at all.
 */

/** How long the old title and the new one cross (ms). Short: the line is the turn's pulse. */
export const SWAP_CROSS_MS = 140;

/** A live line this young (ms) changes its title without the cross: it is still arriving. */
export const SWAP_FRESH_MS = 320;

/** Whether a live line born at `born` takes a new title at `now` without the cross. */
export function swapsAtOnce(born: number, now: number): boolean {
  return now - born < SWAP_FRESH_MS;
}

/**
 * Where the two titles stand `elapsed` ms into a cross: the old one's opacity and the new one's.
 * They always add up to one. `from`: the opacity the old one had when the cross began (below one
 * when it was itself still coming in, `crossFrom`); the new one then starts at what is left.
 */
export function crossAt(elapsed: number, from = 1): { old: number; now: number } {
  const p = Math.min(1, Math.max(0, elapsed / SWAP_CROSS_MS));
  const old = from * (1 - p);
  return { old, now: 1 - old };
}

/** The opacity a title has `since` ms after its own cross began: what it leaves from when the next change comes that soon. */
export function crossFrom(since: number): number {
  return Math.min(1, Math.max(0, since / SWAP_CROSS_MS));
}

/**
 * A longer title needs room: the figures after it (time, steps) glide from where the old title
 * ended to where the new one ends. The new words must not come in under them (filmed: up to 66 px
 * of the new title lay under "2 steps" for 80 ms). So the cross waits until the figures have
 * cleared all but `ROOM_CLEAR_PX` of the new words, at most `ROOM_WAIT_MAX_MS`; until then the old
 * title stands whole and the new one is unseen, so the line still never stands without a word.
 * `d`: how much longer the new title is (px); `ease`: the glide's curve over `duration` ms.
 */
export const ROOM_GLIDE_MS = 180;
export const ROOM_GLIDE_EASE = 'cubic-bezier(0.2, 0, 0, 1)';
export const ROOM_CLEAR_PX = 4;
export const ROOM_WAIT_MAX_MS = 100;

export function roomWait(d: number, ease: (x: number) => number, duration = ROOM_GLIDE_MS): number {
  if (!(d > ROOM_CLEAR_PX)) return 0;
  for (let t = 0; t < ROOM_WAIT_MAX_MS; t += 4) if (d * (1 - ease(t / duration)) <= ROOM_CLEAR_PX) return t;
  return ROOM_WAIT_MAX_MS;
}
