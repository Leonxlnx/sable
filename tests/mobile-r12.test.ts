/**
 * Cook r12 on the phone: the lift is heard wherever the touch began (the follow holds after a flick at 120 Hz as at 60),
 * the head's whole-line edge while a turn streams, "Widget drawn again", a held account move in the desktop's words, the
 * raised ridge's summit off the middle, and the working band's light up to the live line.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PHONE_METHODS } from '@shared/protocol';
import { liftEnds, liftTarget } from '../mobile/src/lib/follow';
import { GAP_FADE, LEAD_MAX, LEAD_MIN, LINE_AIR, LINE_MAX, STREAM_LOOK, STREAM_READ_MS, WIPE_MS, streamInk, streamLead, streamPick, streamStale, wipeShare, type Ink, type Stream } from '../mobile/src/lib/whole-lines';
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
  // three lines in the conversation's coordinates, 20 px tall with 6 px between them
  const L = [{ top: 1090, bottom: 1110 }, { top: 1116, bottom: 1136 }, { top: 1142, bottom: 1162 }];
  const s: Stream = { edge, lines: L, reachTo: 1160, card: null };

  it('picks the line the edge cuts, or the next one once it comes within the lead', () => {
    // at 1000 the first line is cut (top 90, bottom 110)
    expect(streamPick(s, 1000, LEAD_MIN)).toBe(L[0]);
    // at 1006 the second line's top stands 10 px under the edge: not yet within a lead of 2, within one of 12
    expect(streamPick(s, 1006, LEAD_MIN)).toBe(L[0]);
    expect(streamPick(s, 1006, 12)).toBe(L[1]);
    // past the first, the second not yet near: none
    expect(streamPick(s, 1011, LEAD_MIN)).toBe(null);
    expect(streamLead(0)).toBe(LEAD_MIN);
    expect(streamLead(0.42)).toBeCloseTo(0.42 * WIPE_MS, 6);
    expect(streamLead(5)).toBe(LEAD_MAX);
  });

  it('the ink glides from where it stands to the next line’s foot, by the clock, and never shows a line cut once it has come', () => {
    const ink: Ink = { from: 1100, to: 1100, since: 0 };
    // the first line cut at 1000: the ink sets off from the edge (1100) to its foot (1113)
    let r = streamInk(ink, s, 1000, LEAD_MIN, 0);
    expect(ink).toMatchObject({ from: 1100, to: 1113, since: 0 });
    expect(r.cover).toBe(0);
    r = streamInk(ink, s, 1000, LEAD_MIN, WIPE_MS);
    expect(r.cover).toBe(13);
    expect(r.fade).toBe(GAP_FADE);
    // the view moves on 8 px with a lead of 12: the second line (top 108 now) is wiped from where the ink stands (1113)
    r = streamInk(ink, s, 1008, 12, 100);
    expect(ink).toMatchObject({ from: 1113, to: 1139, since: 100 });
    expect(r.cover).toBe(5);
    // a wipe's time later its top has not reached the edge (top 1116 - 1012 = 104) and it is covered whole
    r = streamInk(ink, s, 1012, 12, 100 + WIPE_MS);
    expect(100 + r.cover).toBeGreaterThanOrEqual(1136 - 1012);
    // the same at 120 frames a second: the share by the clock, never by the frame
    expect(wipeShare(WIPE_MS / 2)).toBeCloseTo(0.75, 6);
    // reduced motion: at once
    const quick: Ink = { from: 1100, to: 1100, since: 0 };
    expect(streamInk(quick, s, 1000, LEAD_MIN, 0, true).cover).toBe(13);
    // a jump of the view (a block landing) lays it at once and leaves it standing: the next write does not glide again
    const jump: Ink = { from: 1100, to: 1100, since: 0 };
    expect(streamInk(jump, s, 1000, LEAD_MIN, 500, true).cover).toBe(13);
    expect(jump).toMatchObject({ from: 1113, to: 1113 });
    expect(streamInk(jump, s, 1000, LEAD_MIN, 501).cover).toBe(13);
    // never more than a line's cover
    const far: Ink = { from: 1100, to: 1400, since: 0 };
    expect(streamInk(far, { ...s, lines: [] }, 1000, LEAD_MIN, 1000).cover).toBeLessThanOrEqual(LINE_MAX + LINE_AIR);
  });

  it('reads again once the lead would reach past what was read', () => {
    expect(streamStale(s, 1000)).toBe(false);
    expect(streamStale(s, 1160 - edge - LEAD_MAX - 1)).toBe(false);
    expect(streamStale(s, 1160 - edge - LEAD_MAX)).toBe(true);
    expect(STREAM_READ_MS).toBeLessThanOrEqual(400);
    expect(STREAM_LOOK).toBeGreaterThan(LEAD_MAX + LINE_MAX / 2);
  });

  it('the conversation lays it from its own offset writes, reads after a frame, and keeps the soft fade under a finger', () => {
    const chat = src('screens/Chat.tsx');
    expect(chat).toMatch(/const put = useCallback\(\(sc: HTMLElement, top: number\) => \{\s*sc\.scrollTop = top;\s*travel\.current\.wrote = sc\.scrollTop;\s*headHook\.current\(travel\.current\.wrote\);/);
    expect(chat).toContain('st.ask = requestAnimationFrame(() => void window.setTimeout(streamRead, 0));');
    expect(chat).toContain('const streamLive = () => busyRef.current && atBottom.current && !gestureHolds(touch.current);');
    expect(chat).toContain('const want = streamInk(st.ink, s, pos, streamLead(st.v), now, reduced() || jumped || fresh);');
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
