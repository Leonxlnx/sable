import { useEffect, useSyncExternalStore, type RefObject } from 'react';
import { BLOOM_HILL } from '@/art/field';

/**
 * The empty part of a short conversation: the stage between its last line and the composer. The chat's
 * ground puts a soft bloom there (`Look.bloom`, art/field.ts), so a short answer does not stand over a
 * long void of plain ink. Nothing here draws: the conversation says where its end is, the ground reads it.
 */

/** Below this much empty stage there is no bloom; from `VOID_FULL` on it has its whole strength. */
export const VOID_MIN = 220;
export const VOID_FULL = 420;
/**
 * The bloom is a low light, not a blob: a wide, flat ellipse low in the void, resting on the dock (round 8:
 * at 62% of the room, up to 260 px tall, it stood as a round spotlight in the middle of the empty stage), under the column's
 * middle and level (round 14).
 * Its top edge stays `BLOOM_CLEAR` under the last line, so nothing of it lies under text.
 */
export const BLOOM_CLEAR = 72;
/**
 * Its vertical radius: this share of the room between that clear line and the composer, at most `BLOOM_RY` (round 16: 0.52
 * and 186 px, was 0.4 and 150, so a short answer stands over a light that rises softly from the dock; still three times
 * as wide as it is tall, and its top 72 px under the last line). Round 18 (the r31 critic: 300 to 600 px of flat ink over
 * the band in a chat at rest): a share of 0.6 under the same cap (three times as wide as tall, never round), and a little
 * more let through (`BLOOM_DEPTH`), only where no words stand. Round 19 (the r35 critic: the light lives in the bottom
 * 150 px, a soft rectangle with a straight top in S03b and S06b): 0.64 of the room up to 208 px, a little wider
 * (`BLOOM_WIDE`, still about three times as wide as tall), and its top a soft skyline whose crest rises `BLOOM_HILL`
 * over the ellipse (art/field.ts `bloomHill`); the crest, not the ellipse, keeps `BLOOM_CLEAR` under the last line.
 */
export const BLOOM_LOW = 0.64;
export const BLOOM_RY = 208;
/**
 * Its centre right of the column's middle and its horizontal radius, as shares of the column's width. Centred since
 * round 14: shifted right and tilted it lit the dock's row a sixth brighter on the right (r21 D03 0.85, D03e 0.88 left
 * to right), the one lean left on a stage whose ground is now read mirrored (field.ts `mirrorX`).
 */
export const BLOOM_SHIFT = 0;
export const BLOOM_WIDE = 0.8;
/** Where its centre stands over the void's lower edge (the dock's top), in its own vertical radii. */
export const BLOOM_SEAT = 0.5;
/** Its tilt in degrees: none since round 14 (it followed the band's low arm, gone since round 13); wide and low, it
 * still never reads as a round spotlight. */
export const BLOOM_TILT = 0;
/** How much of the light beside the column the bloom lets through at its centre, at rest and while the chat's turn runs. */
export const BLOOM_DEPTH = 0.6;
export const BLOOM_DEPTH_WORKING = 0.68;
/** The void is read in steps: a line streamed in moves the bloom at most every few lines. */
export const VOID_STEP = 24;

export interface Void {
  /** The void's centre above the stage's lower edge, and its height, in layout pixels. */
  y: number;
  h: number;
}

/**
 * The void between a conversation's end and the composer: `end` and `foot` are the last line's lower
 * edge and the composer's upper edge, both from the scroller's top; `height` the scroller's height.
 * Null when there is too little of it.
 */
export function voidOf(end: number, foot: number, height: number): Void | null {
  const h = Math.floor((foot - end) / VOID_STEP) * VOID_STEP;
  if (!(h >= VOID_MIN)) return null;
  return { y: Math.round(height - foot + h / 2), h };
}

/** How far a tilted ellipse reaches up from its centre, its skyline's crest counted (art/field.ts `bloomHill`). */
export const bloomReach = (rx: number, ry: number, tilt = BLOOM_TILT) => {
  const t = (tilt * Math.PI) / 180;
  return Math.sqrt(ry * ry * Math.cos(t) ** 2 + rx * rx * Math.sin(t) ** 2) * (1 + BLOOM_HILL);
};

/**
 * `DitherField`'s `bloom` for a void, in layout pixels: centre above the lower edge, vertical radius,
 * strength, centre right of the stage's middle, horizontal radius, tilt (degrees). `column` is the
 * reading column's width.
 */
export function bloomOf(v: Void | null, working: boolean, column = 760): readonly [number, number, number, number, number, number] | null {
  if (!v) return null;
  const u = Math.min(1, (v.h - VOID_MIN) / (VOID_FULL - VOID_MIN));
  const k = (working ? BLOOM_DEPTH_WORKING : BLOOM_DEPTH) * (0.4 + 0.6 * u * u * (3 - 2 * u));
  // The clear line under the last line, and the room from it down to the composer.
  const top = v.y + v.h / 2 - BLOOM_CLEAR;
  const room = v.h - BLOOM_CLEAR;
  const ry = Math.min(BLOOM_RY, room * BLOOM_LOW);
  const rx = Math.max(ry * 1.6, column * BLOOM_WIDE);
  // The centre seated on the dock (BLOOM_SEAT of its height over the void's lower edge), and never so high
  // that the tilted ellipse's top edge comes nearer the last line than the clear line.
  const y = Math.round(Math.min(top - bloomReach(rx, ry), v.y - v.h / 2 + ry * BLOOM_SEAT));
  return [y, Math.round(ry), k, Math.round(column * BLOOM_SHIFT), Math.round(rx), BLOOM_TILT];
}

/**
 * A card that waits and has risen to its turn (prompts/seat.ts) leaves the stage between its foot and the composer's
 * stack empty, and the light that says "waiting on you" stood under the composer, 170 to 280 px below the card, on
 * flat ink (r35 X-question, S03, S06). Round 19: the ground puts a low light of its own cells there, in the waiting
 * tone, rising from behind the composer's top to `SEAT_REACH` of the way to the card's foot (its crest counted): never
 * behind the card's words, never on its rim. Both in layout pixels over the stage's lower edge.
 */
export interface Seat {
  /** The composer's stack's top. */
  stack: number;
  /** The risen card's foot, as it is drawn. */
  foot: number;
}
export const SEAT_REACH = 0.82;
/** Under this much room between the stack and the card there is no light of its own (the band under the dock does). */
export const SEAT_MIN = 48;
/** How much of the light beside the column it lets through at its centre. */
export const SEAT_DEPTH = 0.62;

/** `DitherField`'s `bloom` for a risen waiting card (see `bloomOf`), or null. Pure. */
export function seatBloom(seat: Seat | null, column = 760): readonly [number, number, number, number, number, number] | null {
  if (!seat) return null;
  const room = seat.foot - seat.stack;
  if (!(room >= SEAT_MIN)) return null;
  // Centred on the stack's top: its lower half lies behind the composer's glass, where the waiting light already is.
  const ry = (room * SEAT_REACH) / (1 + BLOOM_HILL);
  return [Math.round(seat.stack), Math.round(ry), SEAT_DEPTH, 0, Math.round(column * BLOOM_WIDE), 0];
}

const seats = new Map<string, Seat>();
const seatHeard = new Set<() => void>();

/** A risen card says where it stands (null: it stands on the stack, or has gone). */
export function saySeat(id: string, s: Seat | null) {
  const was = seats.get(id);
  if (s ? was && Math.abs(was.stack - s.stack) < 1 && Math.abs(was.foot - s.foot) < 1 : !was) return;
  if (s) seats.set(id, s);
  else seats.delete(id);
  seatHeard.forEach((f) => f());
}

/** Where one chat's risen card stands (null: none). */
export function useSeat(id: string): Seat | null {
  return useSyncExternalStore(
    (f) => {
      seatHeard.add(f);
      return () => seatHeard.delete(f);
    },
    () => seats.get(id) ?? null,
  );
}

/**
 * One void per chat: two conversations stand in the page while one changes to the other, and a chat
 * whose row the pointer rests on is built beside the one on screen (app/ahead.ts). Each entry keeps
 * who wrote it, so a view that goes clears only what it said itself.
 */
const voids = new Map<string, { v: Void; by: object }>();
const heard = new Set<() => void>();
const same = (a: Void | null, b: Void | null) => a?.y === b?.y && a?.h === b?.h;

/** A conversation says its void (null: none). `by` is the view that says it. */
export function sayVoid(id: string, v: Void | null, by: object) {
  const was = voids.get(id);
  if (v) {
    if (was && was.by === by && same(was.v, v)) return;
    // The same void said by the next view of the chat changes nothing the ground reads: no call.
    const moved = !same(was?.v ?? null, v);
    voids.set(id, { v: moved || !was ? v : was.v, by });
    if (!moved) return;
  } else {
    if (!was || was.by !== by) return;
    voids.delete(id);
  }
  heard.forEach((f) => f());
}

/** The void a chat's conversation last said (null: none). */
export const voidNow = (id: string): Void | null => voids.get(id)?.v ?? null;

/** The void of one chat's conversation (null: none). */
export function useVoid(id: string): Void | null {
  return useSyncExternalStore(
    (f) => {
      heard.add(f);
      return () => heard.delete(f);
    },
    () => voidNow(id),
  );
}

/**
 * The conversation tells where it ends. Observers only (they answer after layout, where a read costs
 * nothing): the scroller, and the last piece of the conversation, which is what grows while a short
 * answer is written (the content itself is as tall as the view and never changes size then).
 * `on` is false for a view built ahead of its click: it is not the chat on screen and says nothing.
 */
export function useTellVoid(id: string, scroller: RefObject<HTMLElement | null>, content: RefObject<HTMLElement | null>, on: boolean) {
  useEffect(() => {
    const by = {};
    const say = (v: Void | null) => sayVoid(id, v, by);
    const el = scroller.current;
    const inner = content.current;
    if (!on || !el || !inner || typeof ResizeObserver !== 'function') return;
    let last: Element | null = null;
    const read = () => {
      const tail = inner.lastElementChild;
      // A conversation that scrolls has no void: nothing more is read.
      if (!tail || el.scrollHeight > el.clientHeight + 1) return say(null);
      const top = el.getBoundingClientRect().top;
      const end = tail.getBoundingClientRect().bottom - top;
      const foot = el.clientHeight - (parseFloat(getComputedStyle(inner).paddingBottom) || 0);
      say(voidOf(end, foot, el.clientHeight));
    };
    const ro = new ResizeObserver(read);
    const aim = () => {
      const tail = inner.lastElementChild;
      if (tail === last) return;
      if (last) ro.unobserve(last);
      last = tail;
      if (tail) ro.observe(tail);
    };
    const mo = new MutationObserver(aim);
    mo.observe(inner, { childList: true });
    ro.observe(el);
    ro.observe(inner);
    aim();
    return () => {
      ro.disconnect();
      mo.disconnect();
      say(null);
    };
  }, [id, scroller, content, on]);
}
