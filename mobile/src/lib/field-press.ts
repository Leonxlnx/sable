/**
 * cook r17: the field's part in the press (pure). The field draws on the page's own thread, and the first draw of a
 * send's wave fell into the frames people watch: the engine had never run the wave's branch of the draw, so that one
 * draw took 21 ms where the next took 8 (measured on M06 at 120 Hz: the same 184 rows), a gap of three to five frames
 * right after the press. Two answers, both here:
 * - drawn ahead: the wave's branch is run before any send (`WARM_WAVE`: a wave too weak to move a cell, nothing put
 *   on the canvas), in idle time, until a draw costs what the one before it cost (`warmDone`);
 * - split: the first draw of a send goes as two halves in two frames (`halfRows`), so even a cold draw gives each
 *   frame half its cost.
 */

/** A wave this weak moves no cell (a cell's level is compared in steps of a sixteenth): the warm draw's own. */
export const WARM_WAVE = 1e-7;
/** Where the warm draw's ring stands (of the canvas's width, from the foot's middle): over the rows the light fills. */
export const WARM_RING = 0.3;
/** At most this many warm draws for one arming (each in idle time of its own). */
export const WARM_MAX = 4;
/** The first warm draw comes this long after the field is there (ms), when the screen's own entrance is over. */
export const WARM_AFTER_MS = 700;

/**
 * Whether the warm draws may end: two were made and the last cost no more than 1.25 times the one before (the engine
 * has settled on the wave's branch), or `WARM_MAX` were made.
 */
export function warmDone(ms: number[]): boolean {
  if (ms.length >= WARM_MAX) return true;
  if (ms.length < 2) return false;
  const last = ms[ms.length - 1];
  const prev = ms[ms.length - 2];
  return last <= prev * 1.25 + 0.5;
}

/**
 * One half of the rows a draw covers (`drawn`: [from, to) ranges in order): `part` 1 the first half of the rows,
 * 2 the rest. The two halves together are exactly `drawn`, no row twice.
 */
export function halfRows(drawn: [number, number][], part: 1 | 2): [number, number][] {
  let total = 0;
  for (const [a, b] of drawn) total += Math.max(0, b - a);
  let left = Math.ceil(total / 2);
  const first: [number, number][] = [];
  const rest: [number, number][] = [];
  for (const [a, b] of drawn) {
    if (b <= a) continue;
    const take = Math.min(left, b - a);
    if (take > 0) first.push([a, a + take]);
    if (a + take < b) rest.push([a + take, b]);
    left -= take;
  }
  return part === 1 ? first : rest;
}
