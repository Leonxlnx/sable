import { useEffect, useSyncExternalStore, type RefObject } from 'react';

/**
 * The empty part of a short conversation: the stage between its last line and the composer. The chat's
 * ground puts a soft bloom there (`Look.bloom`, art/field.ts), so a short answer does not stand over a
 * long void of plain ink. Nothing here draws: the conversation says where its end is, the ground reads it.
 */

/** Below this much empty stage there is no bloom; from `VOID_FULL` on it has its whole strength. */
export const VOID_MIN = 220;
export const VOID_FULL = 420;
/** The bloom's radius: half the void, at most this (a bloom, not a lit column). */
export const BLOOM_RADIUS = 250;
/** How much of the light beside the column the bloom lets through at its centre, at rest and while the chat's turn runs. */
export const BLOOM_DEPTH = 0.46;
export const BLOOM_DEPTH_WORKING = 0.62;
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

/** `DitherField`'s `bloom` for a void: centre above the lower edge, radius, strength. */
export function bloomOf(v: Void | null, working: boolean): readonly [number, number, number] | null {
  if (!v) return null;
  const u = Math.min(1, (v.h - VOID_MIN) / (VOID_FULL - VOID_MIN));
  const k = (working ? BLOOM_DEPTH_WORKING : BLOOM_DEPTH) * (0.4 + 0.6 * u * u * (3 - 2 * u));
  return [v.y, Math.min(BLOOM_RADIUS, v.h / 2 + 10), k];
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
