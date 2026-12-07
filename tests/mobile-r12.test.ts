/**
 * Cook r12 on the phone: the lift is heard wherever the touch began (the follow holds after a flick at 120 Hz as at 60),
 * the head's whole-line edge while a turn streams, "Widget drawn again", a held account move in the desktop's words, the
 * raised ridge's summit off the middle, and the working band's light up to the live line.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PHONE_METHODS } from '@shared/protocol';
import { liftEnds, liftTarget } from '../mobile/src/lib/follow';
import { STREAM_READ_MS, WIPE_MS, headCover, streamCover, streamStale, wipeShare, type Stream } from '../mobile/src/lib/whole-lines';
import { heldWhen, mayCancelMove, waitingMove } from '../mobile/src/lib/chat-rules';
import { RIDGE_PEAK, ridgePeak, ridgeRaise, ridgeScale, ridgeTops, seedOf } from '../mobile/src/lib/ridge';
import { freeCell, FREE_FLOOR } from '../mobile/src/lib/band';
import { hazeAt, hazeRiseUp } from '../mobile/src/lib/haze';

const src = (rel: string) => readFileSync(new URL(`../mobile/src/${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

describe('the lift is heard on the touch’s own target', () => {
  it('a touchend on a target nothing above hears still lifts, once however often the target was pressed', () => {
    // A detached element: an event on it reaches no ancestor (the stream replaced the words under the finger).
    const target = new EventTarget();
    let lifts = 0;
    const on = () => void lifts++;
    liftTarget(target, on);
    liftTarget(target, on);
    target.dispatchEvent(new Event('touchend'));
    expect(lifts).toBe(1);
    // once: a later end on the same target is heard only when it was pressed again
    target.dispatchEvent(new Event('touchend'));
    expect(lifts).toBe(1);
    liftTarget(target, on);
    target.dispatchEvent(new Event('touchcancel'));
    expect(lifts).toBe(2);
    liftTarget(null, on);
  });

  it('a second finger still on the glass keeps the press', () => {
    expect(liftEnds(new Event('touchend'))).toBe(true);
    expect(liftEnds(Object.assign(new Event('touchend'), { touches: { length: 0 } }))).toBe(true);
    expect(liftEnds(Object.assign(new Event('touchend'), { touches: { length: 1 } }))).toBe(false);
  });

  it('the conversation listens on the target and ends a press once', () => {
    const chat = src('screens/Chat.tsx');
    expect(chat).toContain('liftTarget(e.target, onLift);');
    expect(chat).toMatch(/const lifted = \(\) => \{[\s\S]{0,260}if \(!g\.down\) return;/);
    expect(chat).toContain('onTouchEnd={(e) => onLift(e.nativeEvent)}');
    // the debug probe of the round's first start is gone
    expect(chat).not.toContain('TRACE-TEMP');
    expect(chat).not.toContain('__follow');
  });
});

describe('the head’s whole-line edge while a turn streams', () => {
  const edge = 100;
  // two lines in the conversation's coordinates: one at 1090-1110, the next at 1116-1136
  const s: Stream = { edge, lines: [{ top: 1090, bottom: 1110 }, { top: 1116, bottom: 1136 }], clearTo: 1100, card: null };

  it('covers the line the edge cuts whole, wherever the view has moved since it was read', () => {
    expect(streamCover(s, 1000)).toMatchObject({ cover: headCover(edge, { top: 90, bottom: 110 }).cover, cut: s.lines[0] });
    // 6 px on: the same line, 6 px less of it under the edge
    expect(streamCover(s, 1006).cover).toBe(streamCover(s, 1000).cover - 6);
    // past it, before the next one reaches the edge: a clean edge
    expect(streamCover(s, 1012).cover).toBe(0);
    // the next one cut: covered whole from what was read before (no read in between)
    expect(streamCover(s, 1018)).toMatchObject({ cut: s.lines[1] });
  });

  it('reads again only when its lines are spent', () => {
    expect(streamStale(s, 1000)).toBe(false);
    expect(streamStale(s, 1015)).toBe(false);
    expect(streamStale(s, 1016)).toBe(true);
    expect(streamStale({ ...s, lines: [{ top: 1090, bottom: 1110 }], clearTo: 1140 }, 1030)).toBe(false);
    expect(streamStale({ ...s, lines: [{ top: 1090, bottom: 1110 }], clearTo: 1140 }, 1040)).toBe(true);
    expect(STREAM_READ_MS).toBeLessThanOrEqual(400);
  });

  it('a line is covered over the wipe’s time, by the clock (the same at 60 and 120 frames a second)', () => {
    expect(wipeShare(0)).toBe(0);
    expect(wipeShare(WIPE_MS)).toBe(1);
    for (let t = 0; t < WIPE_MS; t += 4) expect(wipeShare(t + 4)).toBeGreaterThan(wipeShare(t));
    expect(WIPE_MS).toBeLessThanOrEqual(120);
  });

  it('the conversation lays it from its own offset writes, reads after a frame, and keeps the soft fade under a finger', () => {
    const chat = src('screens/Chat.tsx');
    expect(chat).toMatch(/const put = useCallback\(\(sc: HTMLElement, top: number\) => \{\s*sc\.scrollTop = top;\s*travel\.current\.wrote = sc\.scrollTop;\s*headHook\.current\(travel\.current\.wrote\);/);
    expect(chat).toContain('st.ask = requestAnimationFrame(() => void window.setTimeout(streamRead, 0));');
    expect(chat).toContain('const streamLive = () => busyRef.current && atBottom.current && !gestureHolds(touch.current);');
    // the write reads nothing of the layout
    const write = chat.slice(chat.indexOf('const streamWrite = (pos: number) => {'), chat.indexOf('/** While a turn streams under a following view'));
    expect(write).not.toMatch(/getBoundingClientRect|offsetHeight|scrollTop|getComputedStyle|elementFromPoint|caretRange/);
  });
});

describe('a widget drawn again says so on the phone', () => {
  it('in the desktop’s words', () => {
    const t = src('screens/Timeline.tsx');
    expect(t).toContain('widgetRedrawn(list, d.items, id)');
    expect(t).toContain('const said = redrawn ? WIDGET_REDRAWN : WIDGET_NOT_SHOWN;');
  });
});

describe('a held account move in the desktop’s words', () => {
  const accounts = [
    { id: 'default', label: 'Main' },
    { id: 'u4', label: 'Ultra4' },
  ];
  const now = new Date(2026, 11, 7, 2, 30).getTime();
  const until = new Date(2026, 11, 7, 4, 14).getTime();

  it('names the account and when it goes', () => {
    expect(heldWhen({ until }, now)).toMatch(/^at (04:14|4:14 AM)$/);
    expect(heldWhen({}, now)).toBe('when it has room');
    expect(heldWhen({ until: now - 1 }, now)).toBe('when it has room');
    const held = waitingMove({ switchDue: { kind: 'account', accountId: 'u4', held: { until, window: '5-hour window' } } }, accounts, now)!;
    expect(held.held).toBe(true);
    expect(held.crumb).toMatch(/^then Ultra4 at (04:14|4:14 AM)$/);
    expect(held.row).toMatch(/^At (04:14|4:14 AM)$/);
    expect(held.says).toMatch(/^Moves to Ultra4 at (04:14|4:14 AM), when its 5-hour window resets$/);
    // as the desktop: nothing when it would go to the account the chat is on
    expect(waitingMove({ accountId: 'u4', switchDue: { kind: 'account', accountId: 'u4', held: { until } } }, accounts, now)).toBeUndefined();
    expect(waitingMove({ switchDue: { kind: 'account', accountId: 'default' } }, accounts, now)).toBeUndefined();
    const after = waitingMove({ switchDue: { kind: 'account', accountId: 'u4' } }, accounts, now)!;
    expect(after).toMatchObject({ crumb: 'then Ultra4', row: 'After this turn', held: false });
    expect(waitingMove({ switchDue: { kind: 'account', accountId: 'gone' } }, accounts, now)).toBeUndefined();
    expect(waitingMove({ switchDue: { kind: 'agent', provider: 'codex' } }, accounts, now)).toBeUndefined();
    expect(waitingMove({}, accounts, now)).toBeUndefined();
  });

  it('is cancelled from the phone only while the chat rests, by a move to the account it is on (no new method)', () => {
    const due = { kind: 'account', accountId: 'u4', held: { until } } as const;
    expect(mayCancelMove({ status: 'idle', switchDue: due })).toBe(true);
    expect(mayCancelMove({ status: 'running', switchDue: due })).toBe(false);
    expect(mayCancelMove({ status: 'idle', switchDue: due, background: 1 })).toBe(false);
    expect(mayCancelMove({ status: 'idle' })).toBe(false);
    expect(PHONE_METHODS).toContain('session.switchAccount');
    expect(PHONE_METHODS as readonly string[]).not.toContain('session.setSwitchDue');
    const a = src('screens/Accounts.tsx');
    expect(a).toContain(".call('session.switchAccount', { sessionId: s.id, accountId: on })");
    expect(a).toContain('Cancel the move');
    expect(a).toContain('if (res.held) toast(`Moves to ${a.label} ${heldWhen(res.held)}`);');
    expect(src('screens/Chat.tsx')).toContain('return name && due ? `${name} ${due.crumb}` : name;');
  });
});

describe('the raised ridge’s summit stands off the middle', () => {
  const SCREENS = ['now', 'settings', 'limits', 'accounts', 'changes', 'diff'];
  for (const width of [412, 820]) {
    it(`at ${width} px, half a screen free`, () => {
      for (const name of SCREENS) {
        const seed = seedOf(name);
        const raise = ridgeRaise(520, 915);
        expect(raise).toBeGreaterThan(1.6);
        const t = Array.from(ridgeTops(width, 4, seed, ridgeScale(915), raise));
        const top = Math.max(...t);
        const at = (t.indexOf(top) * 4 + 2) / width;
        const pk = ridgePeak(width, seed) / width;
        // the summit is the peak's, well off the middle (X02 read as one even mound in the middle)
        expect(Math.abs(at - pk), `${name}: summit at the peak`).toBeLessThanOrEqual(0.06);
        expect(Math.abs(at - 0.5), `${name}: off the middle`).toBeGreaterThanOrEqual(0.15);
        // the middle stands clearly lower than the summit
        expect(t[Math.floor(t.length / 2)], `${name}: middle`).toBeLessThan(top * 0.9);
        // the near edge stands higher than the far one: the light runs off the side the summit leans to
        const near = pk < 0.5 ? Math.max(...t.slice(0, 8)) : Math.max(...t.slice(-8));
        const far = pk < 0.5 ? Math.max(...t.slice(-8)) : Math.max(...t.slice(0, 8));
        expect(near, `${name}: near edge`).toBeGreaterThan(far);
        expect(top).toBeGreaterThan(RIDGE_PEAK);
      }
    });
  }

  it('a plain ridge is as before (the raised silhouette only from a raise over one)', () => {
    for (const name of SCREENS) {
      const t = Array.from(ridgeTops(412, 4, seedOf(name), 1, 1));
      expect(Math.max(...t)).toBeLessThanOrEqual(RIDGE_PEAK + 12);
    }
  });
});

describe('the working band reaches the live line', () => {
  it('while a turn runs the free cells reach most of their way up; at rest they stay low', () => {
    const reach = 260;
    expect(freeCell(reach * 0.85, reach, 1, 1, 0.01)).toBeGreaterThan(0);
    // (second start) still lit 92% of the way up while a turn runs, at the floor's density at most near the top
    expect(freeCell(reach * 0.92, reach, 1, 1, 0.05)).toBeGreaterThan(0);
    expect(freeCell(reach * 0.99, reach, 1, 1, 0)).toBe(0);
    for (let thr = 0; thr < 1; thr += 0.05) expect(freeCell(reach * 0.85, reach, 0, 1, thr)).toBe(0);
    // the floor still holds: no lone cells over the bar at rest
    expect(FREE_FLOOR).toBeGreaterThan(0.04);
  });

  it('the lifted haze holds more of its upper half, and still has no edge at its top', () => {
    const H = 915;
    const rise = hazeRiseUp(H);
    // where a running chat's live line stands (some 430 px over the foot) it is a light, not black
    expect(hazeAt(430, H, 1, 1)).toBeGreaterThan(0.03);
    expect(hazeAt(rise - 4, H, 1, 1)).toBeLessThan(0.001);
    for (let up = 0; up < rise; up += 20) expect(hazeAt(up, H, 1, 1)).toBeGreaterThan(hazeAt(up, H, 1, 0));
  });
});
