import { useEffect, useRef, useState } from 'react';
import { reducedMotion } from '@/lib/motion';

/** After the stream ends, the rest drains in about this long (ms), still flowing. */
const END_LAG_MS = 90;
/** How quickly the pace follows a change (ms): a burst speeds the flow up, never makes it jump. */
const ACCEL_MS = 120;
/** How quickly a backlog away from the target is worked off (ms). */
const CORRECT_MS = 320;
/** The buffer the reveal keeps, in arrival intervals: enough to bridge the gap to the next chunk. */
const BUFFER_INTERVALS = 1.25;
/** The buffer, whatever the network does (ms of text at the arrival rate). */
const MIN_BUFFER_MS = 50;
const MAX_BUFFER_MS = 420;
/**
 * The buffer also covers the stream's own pauses (a sentence ends, a line breaks: 100 to 250 ms with
 * nothing new), not only its mean interval: this share of the longest recent gap. Sized on the mean
 * alone (about 50 ms of text: chunks come every frame or two), the reveal ran dry in every such pause
 * and the text stood still for 100 to 380 ms while words were owed (r01: 17 of 130 windows of 100 ms).
 */
const PAUSE_SHARE = 0.75;
/** The time over which the arrival rate is averaged (ms). */
const RATE_MS = 700;
/** How long a pause is remembered (ms): the gap statistic decays with this time constant. */
const PAUSE_MEMORY_MS = 4000;
/** While words are owed the reveal never slows below this share of the arrival rate (it eases, it does not stall). */
const FLOOR_SHARE = 0.25;
/** Never slower than this (characters per ms) while there is text to show. */
const MIN_RATE = 0.02;
/** Further behind than this (ms of text, plus a margin) and the reveal skips ahead: a reconnect, a huge paste. */
const MAX_BEHIND_MS = 1200;
const MAX_BEHIND_MARGIN = 240;
/**
 * A text that mounts while it streams with no more than this many characters is an answer's first
 * chunk, not a running chat opened in its middle: it is revealed from its first word like everything
 * after it. Shown whole, every answer began with 6 to 30 letters in one frame, then nothing for 40 to
 * 100 ms, then the paced flow.
 */
const FIRST_CHUNK = 64;
/** The pace of a first chunk, before the stream has a rate of its own (characters per ms): about an agent's own. */
const FIRST_RATE = 0.12;
/** A word is shown whole if it ends within this many characters; longer runs grow in place. */
const WORD_AHEAD = 24;
/**
 * The longest the text stands still, counted from its last visible change, before a wait for the follow
 * gives way (ms). A text that stands still for more than 100 ms is a pause the reader sees: round 5
 * waited up to 160 ms from the start of each wait and doubled them (8 to 16 per answer), and a wait
 * counted from its own start still added to the stillness before it (12 to 15).
 */
const STILL_MAX_MS = 90;
/** It waits at all only when the follow's own path says the line fits within this (ms); else it opens now. */
const WAIT_FIT_MS = 80;
/** At most one wait begins within this long (ms): the waits never add up to a slow stretch. */
const HOLD_GAP_MS = 600;
/**
 * How far past the room a line may open (px): the follow takes the cut in its first frame and leaves
 * no faster than keeps that frame within its bound (stack-glide.ts `followStart`), so up to 12 px is
 * one frame of the follow's own pace. Waited for to the last pixel, a critically damped follow's slow
 * tail held the reveal at most block breaks (22 pauses over 100 ms in an answer, 8 before).
 */
const CUT_OK = 12;

/** With a lag (`useSmoothLength`'s `lagMs`): the share of the arrival rate the reveal never goes under, and how many characters leave at the rate itself. */
const LAG_FLOOR = 0.45;
const LAG_LEAD = 48;

/** What the reveal asks before it opens a line: how far the conversation still owes its follow, its room, and when its path is down to a way (none: no wait). */
export type RoomOf = () => { owed: number; room: number; until?: (x: number) => number } | null;
/** Each conversation's own room, by the follow flag its texts are given (Timeline.tsx `stuck`). */
const rooms = new WeakMap<object, RoomOf>();

/**
 * Where the reveals of one conversation learn how far it still owes its follow (Timeline.tsx gives
 * stack-glide.ts `followOwed` for its own content), keyed by the flag its texts follow with (`stuck`):
 * in a race each conversation waits for its own room only. The phone, which reveals with this hook
 * too, gives none: it never waits. `null` forgets it.
 */
export function waitForRoom(key: object, of: RoomOf | null): void {
  if (of) rooms.set(key, of);
  else rooms.delete(key);
}

/**
 * Evens out streamed text. Chunks arrive in bursts at uneven intervals; this reveals them at the
 * rate they arrive on average, so the words flow at an even cadence across the gaps instead of
 * dumping a burst and pausing. The reveal keeps a small buffer that adapts to the arrival interval
 * (about one interval, 50 to 420 ms) and works any difference from it off gently; it never falls
 * more than about a second behind. Whole words at a time. When the stream ends the remainder
 * drains quickly rather than snapping in; when the reader has scrolled away (`follow.current`
 * false) it catches up at once. Returns how many characters of `text` to show. `lagMs` (the phone gives it;
 * 0, the default, is the desktop's pace unchanged) paces by the backlog instead: see where it is read.
 */
export function useSmoothLength(text: string, streaming: boolean, follow: { current: boolean }, id?: string, arriving = true, lagMs = 0): number {
  // Mounting mid-stream (opening a running session) shows what is there; only new text is paced.
  // A text that moves to another place in the turn while it is still being revealed (a step arrived
  // and it became part of the story) carries its reveal over instead of completing at once.
  const [carried] = useState(() => (id ? takeCarry(id, text.length) : undefined));
  // An answer's first chunk, in a conversation that was already on screen (`arriving`: the timeline's own
  // `live`, false for a view just built, so a chat switched back to mid-answer is not typed again). It
  // starts with its first whole word in the frame it mounts: the live line goes in that commit, and from
  // nothing the first word came only with the next animation frame, several under load.
  const [fresh] = useState(() => !carried && arriving && streaming && text.length > 0 && text.length <= FIRST_CHUNK && follow.current && !reducedMotion());
  const start = carried?.shown ?? (fresh ? firstWord(text) : text.length);
  const [len, setLen] = useState(start);
  const target = useRef(text);
  target.current = text;
  const live = useRef(streaming);
  live.current = streaming;
  const pos = useRef(carried?.pos ?? start);
  const shown = useRef(start);
  const v = useRef(carried?.v ?? 0);
  const raf = useRef(0);
  const last = useRef(0);
  // A first chunk's reveal leaves at its pace in its first frame (`fresh`).
  const kick = useRef(fresh);
  // Since when the reveal waits at a line break for the follow to make room (0: it does not), and when the last wait began.
  const holdFrom = useRef(0);
  const lastHold = useRef(-Infinity);
  // Whether the wait under way began at a word (it lasts one frame), and when the text last changed on screen.
  const wordHold = useRef(false);
  const lastShown = useRef(0);
  // Arrival statistics: the average rate (chars/ms) and interval (ms) of the chunks.
  const arrival = useRef(carried?.arrival ?? { at: 0, size: fresh ? 0 : text.length, rate: 0, interval: 120, pause: 0 });

  useEffect(() => {
    if (reducedMotion()) {
      pos.current = shown.current = text.length;
      setLen(text.length);
      return;
    }
    // A text that shrank or was replaced (rewind, reset): start from what is there.
    if (text.length < shown.current) {
      pos.current = shown.current = text.length;
      v.current = 0;
      arrival.current = { at: 0, size: text.length, rate: 0, interval: 120, pause: 0 };
      setLen(text.length);
      return;
    }
    const a = arrival.current;
    const now = performance.now();
    const added = text.length - a.size;
    if (added > 0) {
      if (a.at) {
        const gap = Math.min(1500, Math.max(8, now - a.at));
        a.interval += (gap - a.interval) * 0.25;
        a.pause = Math.max(gap, a.pause * Math.exp(-gap / PAUSE_MEMORY_MS));
        // Weighted by the time each sample covers, so the rate is the mean over the last second or so:
        // an average per chunk counted every burst of a frame as often as a pause of 200 ms and read
        // the flow half again as fast as it came, so the reveal caught up, kept no buffer and stood still
        // in every pause.
        const sample = added / gap;
        a.rate = a.rate ? a.rate + (sample - a.rate) * (1 - Math.exp(-gap / RATE_MS)) : added / Math.max(gap, a.interval * 0.5);
      }
      a.at = now;
      a.size = text.length;
    }
    if (raf.current || pos.current >= text.length) return;
    last.current = now;
    // The text as it stands now is its last visible change, for the stillness bound (a first wait counts from here).
    if (!lastShown.current) lastShown.current = now;
    const tick = (t: number) => {
      raf.current = 0;
      const txt = target.current;
      const full = txt.length;
      const dt = Math.min(48, Math.max(1, t - last.current));
      last.current = t;
      let backlog = full - pos.current;
      if (backlog <= 0) {
        v.current = 0;
        return;
      }
      if (!follow.current) {
        pos.current = shown.current = full;
        v.current = 0;
        setLen(full);
        return;
      }
      const s = arrival.current;
      const rate = s.rate || Math.max(backlog / 200, FIRST_RATE);
      const behind = rate * MAX_BEHIND_MS + MAX_BEHIND_MARGIN;
      if (backlog > behind) {
        pos.current = full - behind;
        backlog = behind;
      }
      let want: number;
      if (live.current && lagMs > 0) {
        // The phone's pace (cook r10): proportional to what is owed, so the reveal settles about `lagMs` behind the
        // stream and a pause of the stream only eases it (after 180 ms with nothing new it still runs at 0.6 of its
        // pace). The buffer above is a few words deep: in a sentence's pause the reveal fell to its floor and showed
        // a word every 80 to 130 ms. Never under `LAG_FLOOR` of the rate; the first words leave at the rate itself.
        want = Math.max(backlog / lagMs, rate * (pos.current < LAG_LEAD ? 1 : LAG_FLOOR));
      } else if (live.current) {
        // Flow at the arrival rate, and drift toward a buffer of about one arrival interval or the
        // stream's own pauses, whichever is longer; never slower than a share of the rate while owed.
        const buffer = rate * Math.min(MAX_BUFFER_MS, Math.max(MIN_BUFFER_MS, s.interval * BUFFER_INTERVALS, s.pause * PAUSE_SHARE));
        want = Math.max(rate * FLOOR_SHARE, rate + (backlog - buffer) / CORRECT_MS);
      } else want = Math.max(rate, backlog / END_LAG_MS);
      // Nothing shown yet, or a first chunk's first frame: the flow begins at its pace (eased in from rest,
      // the next words came late).
      if ((kick.current || shown.current === 0) && v.current === 0) v.current = want;
      else v.current += (want - v.current) * (1 - Math.exp(-dt / ACCEL_MS));
      kick.current = false;
      pos.current = Math.min(full, pos.current + Math.max(v.current, MIN_RATE) * dt);
      // Show whole words: run on to the end of the word the position landed in. The position itself
      // keeps its own pace (it is not moved to the word's end): moved there, every word cost the reveal
      // one character of its time, so it ran several times faster than its rate, caught up with the
      // stream at once, kept no buffer and stood still in each of the stream's pauses.
      let n = Math.floor(pos.current);
      let e = n;
      while (e < full && e - n < WORD_AHEAD && txt.charCodeAt(e) > 32) e++;
      if (e - n < WORD_AHEAD) n = e;
      // The next line or block opens only once it fits under the newest words: while the conversation
      // still rises after the last one (stack-glide.ts `followOwed`), a block of 60 to 78 px that
      // opened at once did not fit the room above the dock, and the follow took the excess in one
      // frame. The reveal waits at the line break, but only where the follow's own path says the line
      // fits within `WAIT_FIT_MS`, never once the text has stood still `STILL_MAX_MS`,
      // at most one wait per `HOLD_GAP_MS`, and never once the stream has ended (the rest drains, as
      // designed). A word that may wrap onto a new line (no break crossed) waits one frame at most.
      // Whitespace alone shows nothing (a blank line before a block, a code line's indent): it waits for the
      // words after it, so it neither starts a wait nor ends one, and the break before those words is still
      // seen as one. Shown at once, the blank line spent the wait's budget and the block opened unwaited.
      if (n > shown.current && pos.current < full && !txt.slice(shown.current, n).trim()) {
        // On to the end of the word after it when that word is here (the break before it decides as any
        // would); else nothing new this frame. Never a frame of whitespace alone, never a frame that stalls on it.
        let s0 = n;
        while (s0 < full && txt.charCodeAt(s0) <= 32) s0++;
        let w = s0;
        while (w < full && w - s0 < WORD_AHEAD && txt.charCodeAt(w) > 32) w++;
        n = w > s0 ? w : shown.current;
      }
      if (!lastShown.current) lastShown.current = t;
      const roomOf = n > shown.current && live.current ? rooms.get(follow) : undefined;
      const f = roomOf ? roomOf() : null;
      let released = false;
      if (n > shown.current && !f) {
        released = holdFrom.current > 0;
        holdFrom.current = 0;
      } else if (f) {
        const nl = opensLine(txt, shown.current, n);
        const need = nl >= 0 ? lineGrowth(txt, nl) : LINE_PX;
        // What the follow may still owe when the line opens (a block taller than the room: once it has arrived).
        const owe = Math.max(0, f.room + CUT_OK - need);
        const fits = f.owed <= owe + 0.5;
        // Never still for longer than `STILL_MAX_MS` since the text last changed, whatever made it still.
        const still = t - lastShown.current < STILL_MAX_MS;
        let wait = false;
        if (!fits && still) {
          // A wait keeps the kind it began as: a word's lasts one frame, a break's while it may.
          if (holdFrom.current) wait = !wordHold.current || t - holdFrom.current < 1;
          else wait = (nl < 0 || t - lastHold.current >= HOLD_GAP_MS) && (f.until ? f.until(owe + 0.5) : Infinity) <= WAIT_FIT_MS;
        }
        if (wait) {
          if (!holdFrom.current) {
            holdFrom.current = t;
            wordHold.current = nl < 0;
            // Only a break's wait spends the budget: a word's one frame never keeps the next block from its own.
            if (nl >= 0) lastHold.current = t;
          }
          n = nl >= 0 ? nl : shown.current;
          pos.current = Math.min(pos.current, Math.max(n, shown.current));
        } else {
          released = holdFrom.current > 0;
          holdFrom.current = 0;
        }
      }
      // Let go after a wait, the position ran on meanwhile: one line opens in this frame, never several.
      if (released) {
        const b1 = opensLine(txt, shown.current, n);
        // The next break after the words the first one opens (a blank line's own break opens nothing).
        let s1 = b1 + 1;
        while (b1 >= 0 && s1 < n && txt.charCodeAt(s1) <= 32) s1++;
        const b2 = b1 >= 0 ? opensLine(txt, s1, n) : -1;
        if (b2 >= 0) {
          n = b2;
          pos.current = Math.min(pos.current, n);
        }
      }
      if (n > shown.current) {
        shown.current = n;
        lastShown.current = t;
        setLen(n);
      }
      // Dev builds expose the pacing so the lag behind the stream can be measured (scripts, console).
      if (import.meta.env.DEV) (window as unknown as { __smooth?: object }).__smooth = { full, shown: shown.current, rate: s.rate, interval: s.interval, pause: s.pause, v: v.current, pos: pos.current };
      if (pos.current < full) {
        raf.current = requestAnimationFrame(tick);
        // Where the reveal is, for a remount of this text in the same moment (see takeCarry).
        if (id) carry.set(id, { shown: shown.current, pos: pos.current, v: v.current, arrival: s, at: t });
      } else {
        v.current = 0;
        if (id) carry.delete(id);
      }
    };
    raf.current = requestAnimationFrame(tick);
  }, [text, streaming, follow, id]);

  useEffect(
    () => () => {
      cancelAnimationFrame(raf.current);
      raf.current = 0;
    },
    [],
  );

  return Math.min(len, text.length);
}

/**
 * Where a first chunk's reveal starts (pure): after its leading blanks and its first word, as the reveal
 * shows words (a word longer than `WORD_AHEAD` shows that much of itself and grows in place).
 */
export function firstWord(text: string): number {
  let i = 0;
  while (i < text.length && text.charCodeAt(i) <= 32) i++;
  let e = i;
  while (e < text.length && e - i < WORD_AHEAD && text.charCodeAt(e) > 32) e++;
  return e;
}

/**
 * Where the reveal from `from` to `to` crosses a line break after which it shows words (pure): the
 * index of that break, else -1. Blank lines alone open nothing.
 */
export function opensLine(text: string, from: number, to: number): number {
  for (let i = text.indexOf('\n', from); i >= 0 && i < to; i = text.indexOf('\n', i + 1)) {
    for (let k = i + 1; k < to; k++) if (text.charCodeAt(k) > 32) return i;
  }
  return -1;
}

/** What a line break opens, as the room it takes under the newest words (px): a line of a list, a table, code or prose. */
export const LINE_PX = 30;
/** A block: a paragraph after a blank line, a heading, a quote, a list or a table that begins (with the air above it). */
export const BLOCK_PX = 64;
/** A code block that begins (its frame, its padding and its first line). */
export const FENCE_PX = 80;

/** How much the line after the break at `nl` will take (pure, by its marks): `LINE_PX`, `BLOCK_PX` or `FENCE_PX`. */
export function lineGrowth(text: string, nl: number): number {
  let i = nl + 1;
  let blank = false;
  while (i < text.length && text.charCodeAt(i) === 10) {
    blank = true;
    i++;
  }
  const end = text.indexOf('\n', i);
  const line = text.slice(i, end < 0 ? text.length : end);
  // The line before the break: empty when the blank line was shown already (the reveal may show a bare break).
  const prev = text.slice(text.lastIndexOf('\n', nl - 1) + 1, nl);
  if (/^ {0,3}(```|~~~)/.test(line)) return FENCE_PX;
  if (blank || !prev.trim() || /^ {0,3}(#{1,6}\s|>)/.test(line)) return BLOCK_PX;
  const item = /^\s*([-*+]|\d{1,3}[.)])\s/;
  if (item.test(line) && !item.test(prev)) return BLOCK_PX;
  if (line.trimStart().startsWith('|') && !prev.trimStart().startsWith('|')) return BLOCK_PX;
  // A table's divider: the table shows once it is in, header and all (`steadyTail`).
  if (/^\s*\|?\s*:?-{3,}/.test(line) && prev.trimStart().startsWith('|')) return BLOCK_PX;
  return LINE_PX;
}

interface Carry {
  shown: number;
  pos: number;
  v: number;
  arrival: { at: number; size: number; rate: number; interval: number; pause: number };
  at: number;
}

/** Reveals in progress, by item id: a text mounted again elsewhere (answer to story) picks up from here. */
const carry = new Map<string, Carry>();

function takeCarry(id: string, length: number): Carry | undefined {
  const c = carry.get(id);
  if (!c) return undefined;
  // Only a move within the same moment carries over; a text opened later shows whole.
  if (performance.now() - c.at > 250 || c.shown > length) return undefined;
  return c;
}

const MARKER_ONLY = /^ {0,3}(#{1,6}|[-*+]|\d{1,3}[.)]|>)\s*$/;

/**
 * The part of a streaming text that is safe to show: a last line that is only a list, heading or
 * quote marker waits for its words (or the block would change type under the reader), and a table
 * shows once its header and divider are in, then grows a whole cell at a time.
 */
export function steadyTail(text: string): string {
  const cut = text.lastIndexOf('\n') + 1;
  const tail = text.slice(cut);
  if (tail && MARKER_ONLY.test(tail)) return text.slice(0, cut);
  const pipe = (line: string) => line.trimStart().startsWith('|');
  const partialRow = pipe(tail);
  if (tail && !partialRow) return text;
  // The complete lines at the end that start with a pipe: a table in progress.
  let start = cut;
  let rows = 0;
  while (start > 0) {
    const prev = text.lastIndexOf('\n', start - 2) + 1;
    if (!pipe(text.slice(prev, start - 1))) break;
    start = prev;
    rows++;
  }
  if (!rows && !partialRow) return text;
  // Until the header and its divider are in, the table waits; then it grows a whole cell at a time.
  if (rows < 2) return text.slice(0, start);
  return text.slice(0, cut) + wholeCells(tail);
}

/**
 * The cells of a table row being written that are whole: up to its last pipe that closes a cell (not
 * the opening one, not an escaped one), else nothing. A row shows as soon as its first cell is whole
 * (the cells it lacks yet stand empty, as GFM pads them), and the text keeps coming in a cell at a
 * time: whole rows at once stood still for a row's time (r01: the showcase's table, six windows of
 * 100 ms in a row with nothing new and then a whole row).
 */
function wholeCells(row: string): string {
  let last = -1;
  let n = 0;
  for (let i = 0; i < row.length; i++) {
    if (row[i] !== '|' || (i > 0 && row[i - 1] === '\\')) continue;
    n++;
    last = i;
  }
  return n >= 2 ? row.slice(0, last + 1) : '';
}
