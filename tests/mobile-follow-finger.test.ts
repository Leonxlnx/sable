/**
 * 0.3.2 review #1: the phone's follow never pulls the conversation away from a finger. While a finger is down, and
 * after an upward drag while its momentum still runs, no automatic write happens, the immediate one (reduced motion,
 * a jump past FOLLOW_JUMP) included; the follow goes on once the gesture is over.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const FOLLOW = '../mobile/src/lib/follow';
const f = (await import(/* @vite-ignore */ FOLLOW)) as {
  gesture: () => { down: boolean; at: number; from: number; settling: boolean; moved: number };
  gestureHolds: (g: { down: boolean; settling: boolean }) => boolean;
  liftWaits: (from: number, top: number) => boolean;
  momentumSettled: (g: { at: number; moved: number }, now: number) => boolean;
  SETTLE_MS: number;
  SETTLE_MAX_MS: number;
};
const chat = readFileSync(new URL('../mobile/src/screens/Chat.tsx', import.meta.url), 'utf8');

describe('a gesture holds the view', () => {
  it('a finger down holds it, and so does an upward drag until its momentum has settled', () => {
    const g = f.gesture();
    expect(f.gestureHolds(g)).toBe(false);
    expect(f.gestureHolds({ ...g, down: true })).toBe(true);
    expect(f.gestureHolds({ ...g, settling: true })).toBe(true);
  });

  it('only a lift after the view went up waits for momentum: a tap or a drag toward the end goes on at once', () => {
    expect(f.liftWaits(1000, 960)).toBe(true);
    expect(f.liftWaits(1000, 1000)).toBe(false);
    expect(f.liftWaits(1000, 1030)).toBe(false);
    // (a WebView's sub-pixel noise is no drag)
    expect(f.liftWaits(1000, 999.7)).toBe(false);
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

  it('a slow drag under reduced motion, simulated: no write lands while the finger is down or the flick runs', () => {
    // The follow's decision as Chat.tsx makes it: a growth asks for the end; a held gesture answers "later" (cut).
    const g = f.gesture();
    let top = 1000;
    const end = () => top + 30;
    let cut = false;
    const writes: number[] = [];
    const followEnd = () => {
      if (f.gestureHolds(g)) return void (cut = true);
      top = end();
      writes.push(top);
    };
    // finger down at the end, dragging up slowly while lines arrive
    g.down = true;
    g.from = top;
    for (let i = 0; i < 10; i++) {
      top -= 3;
      followEnd();
    }
    expect(writes).toEqual([]);
    expect(cut).toBe(true);
    // lift after an upward drag: momentum, lines still arrive
    g.down = false;
    g.at = 100;
    g.moved = 100;
    g.settling = f.liftWaits(g.from, top);
    expect(g.settling).toBe(true);
    for (let t = 116; t < 400; t += 16) {
      top -= 2;
      g.moved = t;
      followEnd();
    }
    expect(writes).toEqual([]);
    // the momentum ends; once it has settled the follow goes on
    expect(f.momentumSettled(g, 400 + f.SETTLE_MS)).toBe(true);
    g.settling = false;
    followEnd();
    expect(writes.length).toBe(1);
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
  it('the keyboard\'s glide holds too, and a lift after an upward drag waits for the momentum', () => {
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
