/**
 * Phone 2.34, sending and streaming without a jump (cook round 1, film M06):
 * a message on its way through the desktop's queue is no row of the tray (the bar grew by 96 px and
 * shrank again in the moment of a send at rest); the view travels to the newest line while a turn
 * writes instead of being put there a line at a time; a streamed answer is paced by the desktop's
 * own reveal; and the conversation ends inside the prompt bar's glass.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

// The phone's own alias, which this suite's config does not know.
vi.mock('@m/ui/icon-data', async () => await import('../mobile/src/ui/icon-data'));

// By a path the root type check does not follow (the phone's module resolves `@m` through its own config).
const MD = '../mobile/src/lib/md';
const { closeOpenMarks, renderMarkdown } = (await import(/* @vite-ignore */ MD)) as { closeOpenMarks: (t: string) => string; renderMarkdown: (t: string, streaming?: boolean) => string };

import { FOLLOW_GREW_MAX, FOLLOW_JUMP, FOLLOW_MIN, FOLLOW_STEP_MAX, FOLLOW_TAU_MS, followFrame, followPace, followStep, followTick, type FollowRun } from '../mobile/src/lib/follow';
import { PASS_MS, passState, settledRows } from '../mobile/src/lib/queue-pass';

const src = (rel: string) => readFileSync(path.join(__dirname, '..', rel), 'utf8');
const row = (id: string, byHand = false) => ({ id, byHand });

describe('a message passing through the queue is no queued row', () => {
  it('a send at rest: the row the desktop holds for a few frames never shows', () => {
    const st = passState();
    // The press: the chat is at rest, the desktop has the message in its queue.
    expect(settledRows(st, { queue: [row('a')], busy: false, held: false }, 1000).rows).toEqual([]);
    // The turn starts with the message still in the queue for a frame.
    const mid = settledRows(st, { queue: [row('a')], busy: true, held: false }, 1040);
    expect(mid.rows).toEqual([]);
    expect(mid.again).toBe(PASS_MS - 40);
    // The agent took it.
    const after = settledRows(st, { queue: [], busy: true, held: false }, 1100);
    expect(after).toEqual({ rows: [], again: null });
    expect(st.rows.size).toBe(0);
  });

  it('a message sent into a turn that has run for a while shows at once', () => {
    const st = passState();
    settledRows(st, { queue: [], busy: true, held: false }, 0);
    const r = settledRows(st, { queue: [row('b')], busy: true, held: false }, 5000);
    expect(r.rows.map((x) => x.id)).toEqual(['b']);
    expect(r.again).toBeNull();
  });

  it('a row that stays is shown once the pass is over, and stays shown', () => {
    const st = passState();
    expect(settledRows(st, { queue: [row('c')], busy: false, held: false }, 0).rows).toEqual([]);
    expect(settledRows(st, { queue: [row('c')], busy: false, held: false }, PASS_MS - 1).rows).toEqual([]);
    expect(settledRows(st, { queue: [row('c')], busy: false, held: false }, PASS_MS).rows.map((x) => x.id)).toEqual(['c']);
    // The turn that takes it later ends and another begins: the row never hides again.
    expect(settledRows(st, { queue: [row('c')], busy: true, held: false }, PASS_MS + 10).rows.map((x) => x.id)).toEqual(['c']);
  });

  it('a paused queue and a row kept by hand wait by themselves: shown at once', () => {
    const paused = passState();
    expect(settledRows(paused, { queue: [row('d')], busy: false, held: true }, 0).rows.map((x) => x.id)).toEqual(['d']);
    const hand = passState();
    const r = settledRows(hand, { queue: [row('e', true), row('f')], busy: false, held: false, waits: (q) => q.byHand }, 0);
    expect(r.rows.map((x) => x.id)).toEqual(['e']);
    expect(r.again).toBe(PASS_MS);
  });

  it('a turn that only just began is not yet "at work": a row that comes with it may be the message that began it', () => {
    const st = passState();
    settledRows(st, { queue: [], busy: true, held: false }, 0);
    expect(settledRows(st, { queue: [row('g')], busy: true, held: false }, PASS_MS - 100).rows).toEqual([]);
    // At rest again and at work again: the clock starts anew.
    settledRows(st, { queue: [], busy: false, held: false }, 9000);
    settledRows(st, { queue: [], busy: true, held: false }, 9100);
    expect(st.busyAt).toBe(9100);
  });

  it('the tray reads its rows through it', () => {
    const tray = src('mobile/src/screens/Composer.tsx');
    expect(tray).toMatch(/settledRows\(pass\.current, \{ queue: all, busy: running, held: pausedNow, waits: keptByHand \}/);
  });
});

describe('the view travels to the newest line', () => {
  it('covers a share of what is left each frame and lands exactly', () => {
    let left = 26;
    let frames = 0;
    let biggest = 0;
    while (left > 0 && frames < 200) {
      const step = followStep(left, 1000 / 60);
      expect(step).toBeGreaterThan(0);
      expect(step).toBeLessThanOrEqual(left);
      biggest = Math.max(biggest, step);
      left -= step;
      frames++;
    }
    expect(left).toBe(0);
    // One wrapped line: no frame moves more than a fifth of it, and it is there in about a fifth of a second.
    expect(biggest).toBeLessThan(26 * 0.2);
    expect(frames).toBeGreaterThan(8);
    expect(frames).toBeLessThan(26);
  });

  it('never stalls on a sliver and never passes the end', () => {
    expect(followStep(0.4, 16)).toBe(0.4);
    expect(followStep(0, 16)).toBe(0);
    expect(followStep(3, 16)).toBeGreaterThanOrEqual(FOLLOW_MIN * 16);
    expect(followStep(200, 5000)).toBeLessThanOrEqual(200);
    expect(FOLLOW_TAU_MS).toBeGreaterThan(40);
    expect(FOLLOW_JUMP).toBeGreaterThan(64);
  });

  it('the thread follows only while a turn works (or a follow is still under way), and gives way to a touch', () => {
    const chat = src('mobile/src/screens/Chat.tsx');
    // (review r10 M2: the same branch also drops the head's laid edge, since the view will move)
    expect(chat).toMatch(/if \(atBottom\.current\) \{\s+followEnd\(\);/);
    expect(chat).toMatch(/\(!busyRef\.current && !tr\.raf\) \|\| left > FOLLOW_JUMP \|\| reduced\(\)/);
    // (0.3.2 review #1: a finger down or an upward drag's momentum, lib/follow.ts `gestureHolds`)
    expect(chat).toContain('!atBottom.current || gestureHolds(touch.current)) return;');
    expect(chat).toMatch(/followTick\(tr\.run, sc\.scrollHeight - sc\.clientHeight, sc\.scrollTop, grew, dt\)/);
  });
});

describe('the follow moves at the stream own pace (cook r09, M06)', () => {
  /**
   * A stream into a scroller that reads back what it was given as `round` makes it (a WebView may keep a float, round
   * to a device pixel or truncate): a line of `line` px every `every` frames (and a block at `blockAt`) for `frames`
   * frames, then nothing; `hz` frames a second. The loop runs as Chat.tsx runs it: until `followTick` says stop.
   */
  function run(opts: { line?: number; every?: number; frames?: number; block?: number; blockAt?: number; hz?: number; round?: (x: number) => number } = {}) {
    const { line = 26, every = 6, frames = 240, block = 0, blockAt = -1, hz = 60, round = (x: number) => x } = opts;
    const r: FollowRun = { pos: 0, pace: followPace() };
    let content = 600;
    const client = 600;
    let top = 0;
    const steps: number[] = [];
    const heads: number[] = [];
    let stoppedAt = -1;
    for (let i = 0; i < frames + 20 * hz; i++) {
      let grew = 0;
      if (i < frames && i % every === 0) grew += line;
      if (i === blockAt) grew += block;
      content += grew;
      const before = top;
      const t = followTick(r, content - client, top, grew, 1000 / hz);
      if (t.to !== null) top = Math.min(content - client, round(t.to));
      steps.push(top - before);
      if (i > 120 && i < frames) heads.push(content - client - top);
      if (t.stop && i >= frames) {
        stoppedAt = i;
        break;
      }
    }
    return { steps, heads, left: content - client - top, stoppedAt, frames };
  }

  it('never moves more than its bound in a frame, never past the end, and rests exactly at the end', () => {
    const r = run({ block: 64, blockAt: 100 });
    expect(Math.max(...r.steps)).toBeLessThanOrEqual(8 + 0.01); // cook r11: up to 8 px a frame while it catches up after a block
    expect(FOLLOW_STEP_MAX).toBeLessThan(8);
    expect(r.left).toBe(0);
    expect(r.stoppedAt).toBeGreaterThan(0);
  });

  it('lands at the end and stops its frames whatever the WebView does with a written offset, at 60 and 120 Hz (r09 review #2)', () => {
    const ways = { float: (x: number) => x, truncate: Math.floor, round: Math.round, device: (x: number) => Math.round(x * 2.75) / 2.75 };
    for (const hz of [60, 120])
      for (const [name, round] of Object.entries(ways)) {
        const r = run({ hz, round, every: Math.round((hz * 400) / 1000), frames: 6 * hz });
        expect(r.left, `${name} at ${hz} Hz`).toBe(0);
        // at rest within three seconds of the stream's last line, and the frame loop over
        expect(r.stoppedAt, `${name} at ${hz} Hz`).toBeGreaterThan(0);
        expect(r.stoppedAt - r.frames, `${name} at ${hz} Hz`).toBeLessThan(3 * hz);
      }
  });

  it('growth larger than a stream writes in a frame is followed, never read as the stream rate (r09 review #3)', () => {
    const f = followPace();
    followFrame(f, 300, 300, 1000 / 60);
    expect(f.rate).toBe(0);
    followFrame(f, 26, 26, 1000 / 60);
    expect(f.rate).toBeGreaterThan(0);
    expect(FOLLOW_GREW_MAX).toBeGreaterThanOrEqual(80);
  });

  it('a steady stream is one even speed, not a glide per line: no frame stands still, the speed varies by under 2 px', () => {
    const r = run();
    const mid = r.steps.slice(80, 230);
    expect(Math.min(...mid)).toBeGreaterThan(0.5);
    expect(Math.max(...mid) - Math.min(...mid)).toBeLessThan(2);
    // the line being written stays within a line of its place (it is written one line under the last)
    expect(Math.max(...r.heads) - Math.min(...r.heads)).toBeLessThanOrEqual(26 + 4);
  });

  it('the reveal waits for no room: the follow takes the growth at its own pace', () => {
    const chat = src('mobile/src/screens/Chat.tsx');
    expect(chat).not.toContain('waitForRoom');
  });

  it('the conversation own scroll never sheds the prompt bar glass, after a touch too, and every jump is its own (r09 review #1)', () => {
    const chat = src('mobile/src/screens/Chat.tsx');
    // (cook r12: read once as `own`, which the stream's head also asks)
    expect(chat).toContain('const own = Math.abs((scroller.current?.scrollTop ?? 0) - travel.current.wrote) < 1;');
    expect(chat).toContain('if (own) return;');
    expect(chat).not.toMatch(/!moving\.current && Math\.abs/);
    // every write of the follow, the jumps, the anchor and the keyboard go through `put`, which remembers the offset
    expect(chat).toContain('travel.current.wrote = sc.scrollTop;');
    expect(chat).toContain('if (left > 0.5) put(el, el.scrollHeight);');
    expect(chat).toContain('put(sc, anchor.current.top + (sc.scrollHeight - anchor.current.h));');
    expect(chat).toContain('put(sc, sc.scrollHeight);');
    expect(chat).toContain('if (to !== null) put(sc, to);');
    // (cook r12: and the stream's head is told of the offset, lib/whole-lines.ts `streamInk`)
    expect(chat).toMatch(/if \(!smooth\) \{\s*travel\.current\.wrote = el\.scrollTop;\s*headHook\.current\(travel\.current\.wrote\);/);
  });
});
