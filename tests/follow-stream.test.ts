import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { drawnY, followY, glideY, springAt, springPath } from '../src/features/composer/stack-glide';
import { END_W, END_W_MAX, endFollow, endMoved, endStiffness, carriedEnd, laidOutSince, pinTarget, travelledInSight, wordsPlace } from '../src/features/timeline/follow';
import { steadyTail } from '../src/features/timeline/smooth';

/** An element whose animations are recorded; each runs on the given start time. */
function fakeEl() {
  const made: { frames: Keyframe[]; opts: KeyframeAnimationOptions; anim: { startTime: number | null; playState: string } }[] = [];
  let clock = 0;
  const el = {
    animate(frames: Keyframe[], opts: KeyframeAnimationOptions) {
      const anim = { playState: 'running', startTime: clock as number | null, pause() {}, play() {}, cancel() { this.playState = 'idle'; } };
      made.push({ frames, opts, anim });
      return anim;
    },
  } as unknown as Element;
  return { el, made, at: (t: number) => (clock = t) };
}

describe('the conversation follows its growing end (stack-glide.ts followY)', () => {
  it('a step from rest is a spring: it starts where it stood, never passes home, and its fastest frame is small', () => {
    expect(springAt(28, 0, 10, 0).x).toBe(28);
    let prev = 28;
    let fastest = 0;
    for (let t = 1; t <= 1200; t += 1) {
      const x = springAt(28, 0, 10, t / 1000).x;
      expect(x).toBeGreaterThanOrEqual(-1e-9);
      expect(x).toBeLessThanOrEqual(prev + 1e-9);
      fastest = Math.max(fastest, (prev - x) * 16.7);
      prev = x;
    }
    // A line of 28 px: under 2 px in a frame of 60 Hz.
    expect(fastest).toBeLessThan(2);
  });

  it('its keyframes follow the spring and end at home', () => {
    const p = springPath(28, 0, 10);
    expect(p.frames[0]).toEqual({ translate: '0 28.00px', offset: 0 });
    expect(p.frames.at(-1)).toEqual({ translate: '0 0', offset: 1 });
    expect(p.ms).toBeGreaterThan(400);
    expect(p.ms).toBeLessThanOrEqual(1600);
    for (let i = 1; i < p.frames.length; i++) expect(p.frames[i].offset as number).toBeGreaterThan(p.frames[i - 1].offset as number);
  });

  it('a new line while it moves carries on from where it stands AND how fast it moves: no kick, no step', () => {
    const f = fakeEl();
    f.at(0);
    followY(f.el, 28, 0, 10);
    // 150 ms later the next line comes.
    const x = drawnY(f.el, 150);
    const v = springAt(28, 0, 10, 0.15).v;
    f.at(150);
    followY(f.el, 28, 150, 10);
    const second = f.made[1];
    // Drawn where it stood plus the new line: no step in the frame of the change.
    expect(second.frames[0]).toEqual({ translate: `0 ${(x + 28).toFixed(2)}px`, offset: 0 });
    // Its speed carries on: one millisecond in, it has moved by the old speed, not from rest.
    const startV = (springAt(x + 28, v, 10, 0.0001).x - (x + 28)) / 0.0001;
    expect(startV).toBeCloseTo(v, 0);
    expect(drawnY(f.el, 150)).toBeCloseTo(x + 28, 5);
  });

  it('a dock glide under way is taken over, and a glide after a follow starts from where the follow stands', () => {
    const f = fakeEl();
    glideY(f.el, 60, 0, { ms: 260 });
    const x = drawnY(f.el, 80);
    followY(f.el, 23, 80, 10);
    expect(f.made[1].frames[0]).toEqual({ translate: `0 ${(x + 23).toFixed(2)}px`, offset: 0 });
    const y = drawnY(f.el, 200);
    glideY(f.el, -40, 200, { ms: 260 });
    expect(f.made[2].frames[0]).toEqual({ translate: `0 ${(y - 40).toFixed(2)}px` });
  });
});

describe('how stiff the follow is (follow.ts endStiffness)', () => {
  it('soft for a line or two, stiffer in proportion beyond, never past its top', () => {
    expect(endStiffness(23)).toBe(END_W);
    expect(endStiffness(-28)).toBe(END_W);
    expect(endStiffness(64)).toBeCloseTo(END_W * 2);
    expect(endStiffness(2000)).toBe(END_W_MAX);
    // A steady flow of 500 px/s lags by 2 v / w: the stiffness it settles at keeps that inside about 60 px.
    let x = 40;
    for (let i = 0; i < 50; i++) x = (2 * 500) / endStiffness(x);
    expect(x).toBeLessThan(60);
  });
});

describe('what counts as growth at the end (follow.ts endFollow)', () => {
  it('follows when the newest words stand where they stood', () => {
    expect(endFollow(28, 2933, 2933, 700)).toBe(28);
    // A pixel of settling above them is taken off whole: the line that came (34 px) is what is followed.
    expect(endFollow(33, 2934, 2933, 700)).toBe(34);
  });
  it('keeps the end as before when something above them changed, when they are gone, or for a jump past half a view', () => {
    expect(endFollow(65, 2933, 2860, 700)).toBe(0);
    expect(endFollow(28, 2933, null, 700)).toBe(0);
    expect(endFollow(28, null, 2933, 700)).toBe(0);
    expect(endFollow(400, 2933, 2933, 700)).toBe(0);
    expect(endFollow(0.2, 2933, 2933, 700)).toBe(0);
  });
  it('a fold gathering above them while a line comes at the end: only the line is followed (r03, the turn end)', () => {
    // The fold took 4 px above the answer in this frame and its last line (23 px) came: the end moved 19.
    expect(endFollow(19, 2933, 2929, 700)).toBe(23);
    // The fold alone: nothing grew at the end.
    expect(endFollow(-4, 2933, 2929, 700)).toBe(0);
  });
});

describe('what the scroll moved since the newest words were drawn (follow.ts endMoved, the wobble of 6 Dec)', () => {
  it('reads a scroll the browser made by itself between two changes: a widget above the view that got its height is no growth', () => {
    // The view as the last change drew it: the scroll, and the room above the conversation (endSnap).
    const then = { scroll: 1000, snap: 0.4 };
    // A widget above the view grew 12.7 px. Scroll anchoring moved the scroll by as much before the
    // conversation's observer ran (its scroll event moved `lastTop` along), the room above became 0.15 px.
    const moved = endMoved(1000 + 12.7 + (0.15 - 0.4), 0.15, then);
    expect(moved).toBeCloseTo(12.7, 6);
    // The newest words stand 12.7 px lower in the layout and still on screen: nothing to follow.
    expect(endFollow(moved, 3000, 3012.7, 700)).toBe(0);
    // Read against `lastTop` (0 moved), the conversation was drawn 12.7 px up and glided back down.
    expect(endFollow(0, 3000, 3012.7, 700)).toBeCloseTo(-12.7, 6);
    // A widget above that grew a pixel and a half: still nothing (it was followed by 1.5 px before).
    expect(endFollow(endMoved(1001.5, 0.4, then), 3000, 3001.5, 700)).toBe(0);
  });
  it('takes no pixel of rounding for growth: the words’ place is read in whole pixels', () => {
    // An older turn above the view got 28.615 px shorter; the scroll followed exactly, the words’ offsets by 28 or 29.
    expect(endFollow(-28.615, 3000, 2972, 700)).toBe(0);
    expect(endFollow(-28.615, 3000, 2971, 700)).toBe(0);
    // A line that came at the end while a fold took a few pixels above is still followed.
    expect(endFollow(19, 2933, 2929, 700)).toBe(23);
  });
  it('still follows a line that came at the end, whatever the room above the conversation did', () => {
    const then = { scroll: 1000, snap: 0.4 };
    expect(endFollow(endMoved(1000 + 28 - 0.2, 0.2, then), 3000, 3000, 700)).toBeCloseTo(28, 6);
  });
  it('is what the conversation reads its follow by', () => {
    const tl = readFileSync('src/features/timeline/Timeline.tsx', 'utf8');
    expect(tl).toContain('endFollow(endMoved(el.scrollTop, snap, prevView)');
    expect(tl).not.toContain('const was = lastTop.current');
    // Recorded at the end of every change, as that change drew it.
    expect(tl).toContain('const viewed = () => (wordsView.current = { scroll: el.scrollTop, snap });');
  });
});

describe('scroll the view travelled in sight is not growth (follow.ts travelledInSight, the review of 6 Dec, finding 2)', () => {
  // The conversation keeps one mark: the scroll its newest words were last read at. This is what it does with it.
  function view(scroll: number) {
    const then = { scroll, snap: 0 };
    return {
      /** The follower's step, or a scroll event the page heard. */
      scrolled(top: number, s: { byReader: boolean; laidOut: boolean } | 'follower') {
        if (s === 'follower' || travelledInSight(s)) then.scroll = top;
      },
      /** The next change: how far the conversation is drawn from its place, the newest words where they stood. */
      followed: (top: number) => endFollow(endMoved(top, 0, then), 3000, 3000, 700),
    };
  }
  it('2A: the field wraps to a second line while the agent is quiet, then a line streams: only the line is followed', () => {
    const v = view(1000);
    // The dock grew 20 px: the follower takes the view there over some frames, no size changes, no observer answer.
    for (const top of [1006, 1012, 1017, 1020]) v.scrolled(top, 'follower');
    // The next streamed line (22 px): the end is kept at 1042.
    expect(v.followed(1042)).toBe(22);
    // Read against the last observer answer alone, the 20 px were followed again: drawn 42 px low, a drop and a rise.
    expect(endFollow(endMoved(1042, 0, { scroll: 1000, snap: 0 }), 3000, 3000, 700)).toBe(42);
  });
  it('2B: a reader back within reach of the end, then growth: the gap glides from where the view stood', () => {
    const v = view(1000);
    v.scrolled(960, { byReader: true, laidOut: false });
    v.scrolled(980, { byReader: true, laidOut: false });
    // 28 px grow at the end, the end is kept at 1028: from where the view stood, 48 px.
    expect(v.followed(1028)).toBe(48);
  });
  it('a scroll the browser made with a layout stays out: the anchoring case keeps its fix', () => {
    const v = view(1000);
    // A widget above the view grew 12 px; anchoring moved the scroll, and its scroll event comes with a layout.
    v.scrolled(1012, { byReader: false, laidOut: true });
    expect(endFollow(endMoved(1012, 0, { scroll: 1000, snap: 0 }), 3000, 3012, 700)).toBe(0);
    expect(travelledInSight({ byReader: false, laidOut: true })).toBe(false);
    // With no layout behind it (the follower's own writes echoing, a smooth scroll to the end) it travelled in sight.
    expect(travelledInSight({ byReader: false, laidOut: false })).toBe(true);
    expect(travelledInSight({ byReader: true, laidOut: true })).toBe(true);
  });
});

describe('a scroll that came with a layout under a pixel is no travel (follow.ts laidOutSince, wobble round 3, item 1)', () => {
  // Measured (r02op, a cold open of wwid at 150%, frames 687 and 701 ms): an older turn above the view grew a frame at a
  // time. In the 701 ms frame it grew 0.479 px before the scroll event of the frame before was handled; that handler's
  // read of the scroll laid it out, and scroll anchoring moved the scroll a device pixel (14766 to 14766.667). The
  // scroller's height stayed 15483 (a whole pixel), so the scroll was taken for travel in sight with the old room above
  // the conversation (0.114 px); the observer then wrote the room for the new end (0.302 px). The newest words stood
  // 0.479 px lower in the layout and still on screen, and the follow read the end as moved up 0.667 px: drawn that far
  // up, the text glided back down over ten frames.
  const then0 = { scroll: 14766, snap: 0.114 };
  const before = { h: 15483, c: 816, content: 15482.553 };
  const after = { h: 15483, c: 816, content: 15483.031 };
  const followed = (laidOut: boolean) => {
    const then = { ...then0 };
    if (travelledInSight({ byReader: false, laidOut })) then.scroll = 14766.667;
    return endFollow(endMoved(14766.667, 0.302, then), 3000, 3000.479, 700, true);
  };
  it('reads the conversation’s own height as a fraction: that scroll came with a layout', () => {
    expect(laidOutSince(before, after)).toBe(true);
    expect(followed(laidOutSince(before, after))).toBe(0);
  });
  it('the whole-pixel heights alone let the conversation glide 0.67 px', () => {
    expect(followed(after.h !== before.h || after.c !== before.c)).toBeCloseTo(-0.667, 3);
  });
  it('nothing laid out: the scroll is still travel in sight', () => {
    expect(laidOutSince(before, { ...before })).toBe(false);
    expect(laidOutSince(before, { ...before, h: 15484 })).toBe(true);
    expect(laidOutSince(before, { ...before, c: 815 })).toBe(true);
  });
  it('is what the conversation reads a scroll by', () => {
    const tl = readFileSync('src/features/timeline/Timeline.tsx', 'utf8');
    expect(tl).toContain('const laidOut = laidOutSince(seen.current, shape);');
    expect(tl).toContain('content: content.current?.getBoundingClientRect().height ?? 0');
  });
});

describe('under a pixel is rounding in both branches (finding 6)', () => {
  it('follows nothing for a fraction of a pixel with the words where they stood', () => {
    for (const d of [0.5, 0.67, 0.85, -0.8]) expect(endFollow(d, 2933, 2933, 700)).toBe(0);
    expect(endFollow(22, 2933, 2933, 700)).toBe(22);
  });
  it('still follows a whole pixel at the end, read a few hundredths short: the last line closing a pixel a frame', () => {
    // Measured in the packaged app (2A, the turn's end): the scroll went down a whole pixel a frame and the room above
    // the conversation took 0.03 px of it. Dropped as rounding, each of those frames stepped the text down.
    expect(endFollow(endMoved(11803, 0.53, { scroll: 11804, snap: 0.5 }), 2933, 2933, 700)).toBeCloseTo(-1.03, 6);
    expect(endFollow(-0.97, 2933, 2933, 700)).toBe(-0.97);
    expect(endFollow(1, 2933, 2933, 700)).toBe(1);
    // With the words moved by a pixel of their own rounding it is the same rule.
    expect(endFollow(-28.615, 3000, 2972, 700)).toBe(0);
  });
});

describe('the end the view is kept at (follow.ts pinTarget)', () => {
  it('asks past the end, so the browser clamps to its own exact end, unless a glide draws the conversation lower', () => {
    // scrollHeight and clientHeight are whole pixels: at 150% the end they name stood 1/3 to 2/3 px off the real
    // one, and a fraction of a pixel changed above (an older turn built) moved every word in view by a device pixel.
    expect(pinTarget(15495, 717, 0)).toBe(15495);
    expect(pinTarget(15495, 717, -12)).toBe(15495);
    expect(pinTarget(15495, 717, 0.3)).toBe(15495);
    // A glide draws it 40 px lower: the scroller is that much longer, and its end is not the view's.
    expect(pinTarget(15495, 717, 40)).toBe(15495 - 717 - 40);
  });
  it('is how the conversation keeps its end, and where a follow arrives', () => {
    const tl = readFileSync('src/features/timeline/Timeline.tsx', 'utf8');
    expect(tl).toContain('el.scrollTop = pinTarget(el.scrollHeight, el.clientHeight, drawn, drawsOff(drawn) ? exactEnd(el) : null);');
    expect(tl).toContain('if (step.done) pin();');
  });
});

describe('while a glide draws the conversation off its place, the end is the browser’s own (follow.ts pinTarget, carriedEnd; wobble round 3, item 3)', () => {
  /**
   * The browser as measured (2A at 100%, 125%, 150%): what scrolls is the conversation's end (`c`, device pixels)
   * and a glide's translate lengthens it; the largest offset is that length less the view, each rounded to a
   * device pixel (at 125% the view was 1095.5 device pixels and the end with nothing drawn was 14519, not
   * 14519.5); a scroll past it is taken back to it. The text is drawn at its layout place less the scroll plus
   * the glide. All in device pixels.
   */
  function browser(c: number, view: number) {
    let scroll = 0;
    const max = (t: number) => Math.max(0, Math.round(c + Math.max(0, t)) - Math.round(view));
    return {
      max,
      /** `scrollHeight`, in device pixels rounded to a layout pixel at `k`. */
      sh: (t: number, k: number) => Math.round((c + Math.max(0, t)) / k) * k,
      set(v: number, t: number) {
        scroll = Math.min(Math.round(v), max(t));
      },
      /** A frame with the glide at `t`: the browser takes back what the glide no longer lends. */
      frame(t: number) {
        scroll = Math.min(scroll, max(t));
        return scroll;
      },
    };
  }
  /** A follow of `from` device pixels running out, a frame at a time, the view pinned at its start by `aim`: frames where the text stepped down. */
  function run(c: number, view: number, from: number, aim: (b: ReturnType<typeof browser>, t: number) => number) {
    const b = browser(c, view);
    b.set(aim(b, from), from);
    const start = b.frame(from) - b.max(0);
    let drops = 0;
    let prev: number | null = null;
    for (let t = from; t >= 0; t -= 0.1) {
      // A line 300 device pixels above the end: its place less the scroll plus the glide.
      const y = c - 300 - b.frame(t) + t;
      // A step down (the glide only ever brings it up): the browser took back a device pixel of scroll.
      if (prev !== null && y - prev > 0.3) drops++;
      prev = y;
    }
    return { drops, start };
  }
  const VIEWS = [1020, 1095.5, 1212.25];
  const ENDS = [14750, 15615, 18000.5];
  it('pinned from the whole pixels, the view stood a device pixel into the glide and the text stepped down as it ran out', () => {
    let total = 0;
    for (const k of [1, 1.25, 1.5])
      for (const view of VIEWS)
        for (const c of ENDS)
          for (let i = 0; i < 30; i++) {
            const from = 0.3 + i * 0.17;
            // The pin as it was: past the end under half a pixel of glide, else the whole pixels less the glide (read a few ms late).
            total += run(c, view, from, (b, t) => pinTarget(b.sh(t, k) / k, view / k, (t * 0.92) / k) * k).drops;
          }
    expect(total).toBeGreaterThan(20);
  });
  it('the layout’s own end read as fractions (round 3 as first built): half a device pixel of view put it past the browser’s', () => {
    // 125%, a view of 1095.5 device pixels: the layout says 14519.5, the browser 14519.
    const r = run(15615, 1095.5, 3, () => Math.round(15615 - 1095.5));
    expect(r.start).toBe(1);
    expect(r.drops).toBe(1);
  });
  it('carried from the browser’s own end read with nothing drawn, the text never steps down while the glide runs out', () => {
    for (const k of [1, 1.25, 1.5])
      for (const view of VIEWS)
        for (const c of ENDS)
          for (let i = 0; i < 30; i++) {
            const from = 0.3 + i * 0.17;
            // Read at rest when the conversation ended 700 device pixels earlier; it grew by whole layout units since.
            const seen = { scroll: browser(c - 700, view).max(0) / k, end: (c - 700) / k, view: view / k, k };
            const r = run(c, view, from, (b, t) => pinTarget(b.sh(t, k) / k, view / k, t / k, carriedEnd(seen, c / k, view / k, k)) * k);
            expect(r.drops, `x${k} view ${view} end ${c} from ${from}`).toBe(0);
            expect(r.start).toBeCloseTo(0, 6);
          }
  });
  it('is read only where it can be: the same view and scale, a conversation that reached past the view', () => {
    const seen = { scroll: 11615.2, end: 12492, view: 876.4, k: 1.25 };
    expect(carriedEnd(seen, 12534.4, 876.4, 1.25)).toBeCloseTo(11657.6, 6);
    expect(carriedEnd(seen, 12534, 877, 1.25)).toBeNull();
    expect(carriedEnd(seen, 12534, 876.4, 1.5)).toBeNull();
    expect(carriedEnd({ ...seen, scroll: 0 }, 12534, 876.4, 1.25)).toBeNull();
    expect(carriedEnd(null, 12534, 876.4, 1.25)).toBeNull();
    // Nothing drawn: past the end, the browser's own; drawn either way: the end carried, else as before.
    expect(pinTarget(15495, 717, 0, 14777.6)).toBe(15495);
    expect(pinTarget(15495, 717, -12, 14777.6)).toBe(14777.6);
    expect(pinTarget(15495, 717, 0.3, 14777.6)).toBe(14777.6);
    expect(pinTarget(15495, 717, 40, null)).toBe(15495 - 717 - 40);
    expect(pinTarget(15495, 717, 0.3, null)).toBe(15495);
  });
  it('is read and kept where the conversation pins its end', () => {
    const tl = readFileSync('src/features/timeline/Timeline.tsx', 'utf8');
    expect(tl).toContain("if (!drawsOff(drawn) && inner && !inner.getAnimations().some((a) => a.playState === 'running')) seenEnd.current = { scroll: el.scrollTop, ...endShape(el) };");
  });
});

describe('a streamed table grows a cell at a time (smooth.ts steadyTail)', () => {
  const head = 'Text\n| a | b | c |\n|---|---|---|\n';
  it('shows the whole cells of the row being written', () => {
    expect(steadyTail(head + '| 1')).toBe(head);
    expect(steadyTail(head + '| 1 |')).toBe(head + '| 1 |');
    expect(steadyTail(head + '| 1 | 2')).toBe(head + '| 1 |');
    expect(steadyTail(head + '| 1 | 2 |')).toBe(head + '| 1 | 2 |');
  });
  it('never cuts at an escaped pipe', () => {
    expect(steadyTail(head + '| x \\| y')).toBe(head);
    expect(steadyTail(head + '| x \\| y | z')).toBe(head + '| x \\| y |');
  });
});

describe('the review of the follow (cook r03, findings 1, 2, 6, 7)', () => {
  const timeline = () => readFileSync('src/features/timeline/Timeline.tsx', 'utf8');
  const flat = (s: string) => s.split(/\s+/).join(' ');

  it('a follow cut to the room never passes home: its start speed is bounded with the stiffness of the cut way', () => {
    // A fast follow under way (200 px at 40 rad/s, 20 ms in: about 2,900 px/s), then a change whose way is cut to a room of 30 px.
    const f = fakeEl();
    f.at(0);
    followY(f.el, 200, 0, 40);
    f.at(20);
    followY(f.el, 0, 20, endStiffness, { max: 30, easy: 32 });
    const ys = f.made[1].frames.map((k) => parseFloat(String(k.translate).split(' ')[1]));
    expect(ys[0]).toBeCloseTo(30, 1);
    // Bounded with the stiffness of the uncut way (40) and played with that of the cut one (10), it went 13 px past.
    for (const y of ys) expect(y).toBeGreaterThan(-0.05);
  });

  it('a start cut to the room moves the conversation less than the change: what a take shifts its card by is the change applied', () => {
    const f = fakeEl();
    f.at(0);
    const was = drawnY(f.el, 0);
    followY(f.el, 69, 0, endStiffness, { max: 64, easy: 32 });
    expect(drawnY(f.el, 0) - was).toBeCloseTo(64, 5);
    const src = flat(timeline());
    // Shifted by what the follow really applied, and only when it made one (r03: by `d`, and also when it made none).
    expect(src).toContain('const made = followY(inner, d, at, endStiffness, limit, hold, !!held);');
    expect(src).toContain('if (held && made) shiftGlide(held, -(drawnY(inner, at) - drawn));');
    expect(src).not.toContain('shiftGlide(held, -d)');
  });

  it('a take is found also when its row was mounted again, and its follow is not cut to the room', () => {
    const src = flat(timeline());
    expect(src).toContain('const take = takeGlideIn(inner);');
    // Not a steer just sent (its row glides onto its place below words that stayed): only when the newest words moved or went.
    expect(src).toContain('if (!stayed) { held = take.anim;');
    expect(src).toContain("for (const row of tg.querySelectorAll<HTMLElement>('.user[data-steered]'))");
    expect(src).toContain('const limit = held ? undefined : followRoom(el, inner, words[0]?.el) ?? undefined;');
  });

  it("a take's follow starts when it is first shown, as the card's glide does; every other follow on the frame's clock", () => {
    const g = { timeline: { currentTime: 1000 } };
    vi.stubGlobal('document', g);
    try {
      const a = fakeEl();
      a.at(5);
      followY(a.el, 68, 1000, endStiffness);
      expect(a.made[0].anim.startTime).toBe(1000);
      const b = fakeEl();
      b.at(5);
      const anim = followY(b.el, 68, 1000, endStiffness, undefined, undefined, true) as unknown as { startTime: number | null };
      // Left as the element made it (pending in a browser): not set to the frame's time.
      expect(anim.startTime).toBe(5);
      // From rest, uncut: drawn where it stood until it is shown.
      expect(b.made[0].frames[0]).toEqual({ translate: '0 68.00px', offset: 0 });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('the room is measured where the newest words rest in the layout, never from a drawn box', () => {
    const src = timeline();
    const at = src.indexOf('function followRoom(');
    const body = src.slice(at, src.indexOf('\n}\n', at));
    expect(body).toContain('layoutTop(words, inner) + words.offsetHeight');
    expect(body).not.toContain('words.getBoundingClientRect()');
  });

  it('a window that changes height keeps the end exactly, as a change of width does (no lag on a spring)', () => {
    const src = flat(timeline());
    expect(src).toContain('const resized = w !== wide || h !== tall;');
    expect(src).toContain('if (stuck.current) { if (resized) pin();');
  });

});

describe('the words’ place read as a fraction (follow.ts wordsPlace, endFollow exact; the 2A residual)', () => {
  it('takes the box’s fraction where nothing is drawn off its place, the offsets where a row glides', () => {
    expect(wordsPlace(2933, 2933.37)).toEqual({ at: 2933.37, exact: true });
    expect(wordsPlace(2933, 2932.52)).toEqual({ at: 2932.52, exact: true });
    // A steered row gliding 60 px from where its card stood: its box says nothing of the layout.
    expect(wordsPlace(2933, 2993.4)).toEqual({ at: 2933, exact: false });
  });
  it('a change under a pixel above the words is never growth: what the view moved is what the words moved', () => {
    // 0.6, 0.8 and 28.615 px above the view; the scroll and the room above the conversation followed exactly.
    for (const f of [0.6, 0.8, -0.67, -28.615]) expect(endFollow(f, 3000.25, 3000.25 + f, 700, true)).toBe(0);
    // In whole pixels the same 0.8 px read as growth unless the threshold swallowed a pixel.
    expect(endFollow(0.8, 3000, 3000, 700)).toBe(0);
  });
  it('growth under a pixel at the end is growth: the last line closing 0.8 px a frame is followed, not stepped', () => {
    // 125%: the scroll goes down a device pixel (0.8 px) a frame, the words stand where they stood.
    expect(endFollow(-0.8, 3000.25, 3000.25, 700, true)).toBe(-0.8);
    expect(endFollow(-0.667, 3000.25, 3000.25, 700, true)).toBeCloseTo(-0.667, 6);
    expect(endFollow(endMoved(11803, 0.53, { scroll: 11804, snap: 0.5 }), 2933.4, 2933.4, 700, true)).toBeCloseTo(-1.03, 6);
    // Two box reads differ by a layout unit or two: that is not growth.
    expect(endFollow(0.03, 3000.25, 3000.25, 700, true)).toBe(0);
    expect(endFollow(22, 3000.25, 3000.266, 700, true)).toBeCloseTo(21.984, 6);
    // One place rounded (a glide ran): the rounded rule.
    expect(endFollow(-0.8, 3000, 3000, 700, false)).toBe(0);
  });
});
