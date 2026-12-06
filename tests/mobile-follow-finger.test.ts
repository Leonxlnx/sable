/**
 * 0.3.2 review #1: the phone's follow never pulls the conversation away from a finger. While a finger is down, and
 * after a drag while its momentum still runs, no automatic write happens, the immediate one (reduced motion, a jump
 * past FOLLOW_JUMP) included; the follow goes on once the gesture is over. 0.3.3 review #2: a drag either way (a flick
 * toward the newest line re-armed the follow in the last 48 px and was written under its own momentum).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const FOLLOW = '../mobile/src/lib/follow';
const f = (await import(/* @vite-ignore */ FOLLOW)) as {
  gesture: () => { down: boolean; at: number; from: number; settling: boolean; moved: number };
  gestureHolds: (g: { down: boolean; settling: boolean }) => boolean;
  liftWaits: (from: number, top: number) => boolean;
  keepsEnd: (was: boolean, s: { gap: number; newest: boolean; byHand: boolean; top: number; lastTop: number }) => boolean;
  momentumSettled: (g: { at: number; moved: number }, now: number) => boolean;
  SETTLE_MS: number;
  SETTLE_MAX_MS: number;
};
const chat = readFileSync(new URL('../mobile/src/screens/Chat.tsx', import.meta.url), 'utf8');

describe('a gesture holds the view', () => {
  it('a finger down holds it, and so does a drag until its momentum has settled', () => {
    const g = f.gesture();
    expect(f.gestureHolds(g)).toBe(false);
    expect(f.gestureHolds({ ...g, down: true })).toBe(true);
    expect(f.gestureHolds({ ...g, settling: true })).toBe(true);
  });

  it('a lift after a drag either way waits for momentum: only a tap goes on at once', () => {
    expect(f.liftWaits(1000, 960)).toBe(true);
    expect(f.liftWaits(1000, 1030)).toBe(true);
    expect(f.liftWaits(1000, 1000)).toBe(false);
    // (a WebView's sub-pixel noise is no drag)
    expect(f.liftWaits(1000, 999.7)).toBe(false);
    expect(f.liftWaits(1000, 1000.3)).toBe(false);
  });

  it('a flick toward the newest line keeps the end again in its last 48 px, and the follow still waits for it to settle', () => {
    // Scrolled back a little in a live answer (end at 2000), a drag toward the end, let go at 1800 with momentum.
    const lift = 9000;
    let g = { ...f.gesture(), down: true, from: 1700 };
    g = { ...g, down: false, at: lift, settling: f.liftWaits(g.from, 1800), moved: lift };
    expect(f.gestureHolds(g)).toBe(true);
    // The momentum carries it into the last 48 px: the view keeps the end again ...
    expect(f.keepsEnd(false, { gap: 30, newest: true, byHand: true, top: 1970, lastTop: 1940 })).toBe(true);
    // ... and a line that arrives now writes nothing while the momentum still moves the view.
    g = { ...g, moved: lift + 240 };
    expect(f.momentumSettled(g, lift + 250)).toBe(false);
    expect(f.gestureHolds(g)).toBe(true);
    // At rest at the end: settled, the follow goes on.
    expect(f.momentumSettled(g, lift + 240 + f.SETTLE_MS)).toBe(true);
    g = { ...g, settling: false };
    expect(f.gestureHolds(g)).toBe(false);
  });

  it('a momentum is over once the reader\'s scroll has stood still, and is never waited for without an end', () => {
    const lift = 5000;
    // a flick: scroll events keep coming for 600 ms after the lift
    expect(f.momentumSettled({ at: lift, moved: lift }, lift + 16)).toBe(false);
    expect(f.momentumSettled({ at: lift, moved: lift + 590 }, lift + 600)).toBe(false);
    expect(f.momentumSettled({ at: lift, moved: lift + 600 }, lift + 600 + f.SETTLE_MS)).toBe(true);
    // a slow drag let go: nothing moves after the lift
    expect(f.momentumSettled({ at: lift, moved: lift - 40 }, lift + f.SETTLE_MS - 1)).toBe(false);
    expect(f.momentumSettled({ at: lift, moved: lift - 40 }, lift + f.SETTLE_MS)).toBe(true);
    // scroll events that never stop (a stuck source) end the wait all the same
    expect(f.momentumSettled({ at: lift, moved: lift + f.SETTLE_MAX_MS - 1 }, lift + f.SETTLE_MAX_MS)).toBe(true);
  });
});

describe('Chat.tsx asks before every automatic write', () => {
  const followEnd = chat.slice(chat.indexOf('const followEnd = useCallback('), chat.indexOf('useEffect(() => () => cancelAnimationFrame(travel.current.raf), []);'));
  it('the follow looks for a gesture before its immediate branch (reduced motion, a jump), and in every frame', () => {
    const hold = followEnd.indexOf('if (gestureHolds(touch.current)) {');
    const immediate = followEnd.indexOf('|| reduced()) {');
    expect(hold).toBeGreaterThan(0);
    expect(immediate).toBeGreaterThan(hold);
    // no write of the follow's before the check
    expect(followEnd.slice(0, hold)).not.toMatch(/put\(|scrollTop =|scrollTo\(/);
    expect(followEnd).toContain('!atBottom.current || gestureHolds(touch.current)) return;');
  });
  it('the keyboard\'s glide holds too, and a lift after a drag waits for the momentum', () => {
    expect(chat).toContain('if (!atBottom.current || gestureHolds(touch.current)) return;');
    const lifted = chat.slice(chat.indexOf('const lifted = () => {'), chat.indexOf('const frame = useRef(0);'));
    expect(lifted).toContain('liftWaits(g.from,');
    expect(lifted).toContain('momentumSettled(touch.current, performance.now())');
    expect(chat).toContain('onTouchStart={pressed}');
    // the reader's own scroll is what counts as momentum: the follow's own writes return before it is stamped
    const onScroll = chat.slice(chat.indexOf('const onScroll = () => {'), chat.indexOf('const measure = () => {'));
    expect(onScroll.indexOf('travel.current.wrote) < 1) return;')).toBeLessThan(onScroll.indexOf('touch.current.moved = performance.now();'));
  });
});
