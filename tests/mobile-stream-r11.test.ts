/**
 * Cook r11, a stream that keeps time (critic r16 #2): the follow is timed by the clock (the same motion at 60 and
 * 120 Hz, never a step over 8 CSS px), and the reveal never shows an unclosed inline mark: a closing run after a
 * word stays in the cut, a code span left open is closed with the stars round it, a file's path in progress is the
 * chip it becomes, and a table cell's open code span is closed so its words come one by one.
 */
import { describe, expect, it, vi } from 'vitest';
import { clearBar, FOLLOW_CLEAR, FOLLOW_SPEED_CATCH, FOLLOW_STEP_MAX, followPace, followTick, type FollowRun } from '../mobile/src/lib/follow';
import { cutBefore, headFirst, openCell, paceText } from '../mobile/src/lib/pace-text';

vi.mock('@m/ui/icon-data', async () => await import('../mobile/src/ui/icon-data'));
const MD = '../mobile/src/lib/md';
const { closeOpenMarks, renderMarkdown } = (await import(/* @vite-ignore */ MD)) as { closeOpenMarks: (t: string) => string; renderMarkdown: (t: string, streaming?: boolean, closing?: boolean) => string };

const NL = String.fromCharCode(10);
const lines = (...l: string[]) => l.join(NL);

/** A stream of `line` px every `every` ms for `ms`, followed at `hz`: every step and every speed (px/ms). */
function stream(hz: number, { line = 26, every = 240, ms = 4000 } = {}) {
  const r: FollowRun = { pos: 0, pace: followPace() };
  const dt = 1000 / hz;
  let content = 0;
  let top = 0;
  let next = 0;
  const steps: number[] = [];
  const lefts: number[] = [];
  for (let t = 0; t < ms + 4000; t += dt) {
    let grew = 0;
    if (t < ms && t >= next) {
      grew = line;
      next += every;
    }
    content += grew;
    const before = top;
    const k = followTick(r, content, top, grew, dt);
    if (k.to !== null) top = Math.min(content, k.to);
    steps.push(top - before);
    if (t > 1000 && t < ms) lefts.push(content - top);
  }
  return { steps, speeds: steps.map((s) => s / dt), lefts, left: content - top };
}

describe('the follow keeps time, not frames', () => {
  it('never moves faster than its speed at 60 or 120 Hz, and never more than 8 px in a frame', () => {
    for (const hz of [60, 120]) {
      const s = stream(hz, { line: 64, every: 150 });
      expect(Math.max(...s.speeds), `${hz} Hz`).toBeLessThanOrEqual(FOLLOW_SPEED_CATCH + 1e-6);
      expect(Math.max(...s.steps), `${hz} Hz`).toBeLessThanOrEqual(8 + 1e-6);
      expect(s.left).toBe(0);
    }
    expect(FOLLOW_STEP_MAX).toBeLessThanOrEqual(8);
  });

  it('60 and 120 Hz travel the same: the view stands within a few px of the same place at the same moment', () => {
    const a = stream(60);
    const b = stream(120);
    // the lag held under way, sampled over the stream: the same within 3 px on average
    const mean = (v: number[]) => v.reduce((x, y) => x + y, 0) / v.length;
    expect(Math.abs(mean(a.lefts) - mean(b.lefts))).toBeLessThan(3);
  });

  it('a steady stream keeps the view under way between its lines (it does not catch up and stand still before each)', () => {
    for (const hz of [60, 120]) {
      const s = stream(hz);
      const mid = s.steps.slice(Math.round((1500 * hz) / 1000), Math.round((3800 * hz) / 1000));
      expect(mid.filter((x) => x === 0).length, `${hz} Hz`).toBe(0);
    }
  });
});

describe('the newest line never stands under the bar (round 11, part two)', () => {
  /** M06's place: the newest line ends at 657.5 at the end, the bar's top at 781. Lines of 26 to 32 px, and blocks. */
  function landing(hz: number, blocks: number[]) {
    const REST = 657.5;
    const BAR = 781;
    const r: FollowRun = { pos: 0, pace: followPace() };
    const dt = 1000 / hz;
    let content = 0;
    let top = 0;
    let lowest = 0;
    let next = 0;
    let k = 0;
    for (let t = 0; t < 8000; t += dt) {
      let grew = 0;
      if (t >= next) {
        // a line every 180 ms, and every 900 ms one of the blocks (a table's head and first row, a code block)
        grew = k % 5 === 4 ? blocks[((k / 5) | 0) % blocks.length] : k % 2 ? 26 : 32;
        next += 180;
        k++;
      }
      content += grew;
      // the content's observer, in the frame of the growth: never under the bar
      const by = clearBar(REST + (content - top), BAR, content - top);
      top += by;
      const f = followTick(r, content, top, grew, dt);
      if (f.to !== null) top = Math.min(content, f.to);
      lowest = Math.max(lowest, REST + (content - top));
    }
    return { lowest, BAR };
  }

  it('a landed block never leaves the newest line under the bar, at 60 and 120 Hz', () => {
    for (const hz of [60, 120]) {
      const r = landing(hz, [89, 120, 160, 80]);
      expect(r.lowest, `${hz} Hz`).toBeLessThanOrEqual(r.BAR - FOLLOW_CLEAR + 1e-6);
    }
  });

  it('nothing moves when the line stands clear, and never past the end', () => {
    expect(clearBar(700, 781, 40)).toBe(0);
    expect(clearBar(790, 781, 100)).toBeCloseTo(15, 6);
    expect(clearBar(790, 781, 4)).toBe(4);
  });

  it("a table shows its head first while its first row has few words, then the row", () => {
    const head = lines('| A | B |', '|---|---|');
    expect(headFirst(lines(head, '| `mis` |'))).toBe(head + NL);
    expect(headFirst(lines(head, '| `missing_token` | 401 | No cookie |'))).toBe(lines(head, '| `missing_token` | 401 | No cookie |'));
    // a later row is never held, nor code
    const two = lines(head, '| one | two |', '| x |');
    expect(headFirst(two)).toBe(two);
    expect(headFirst(lines(head, '| ab |'), true)).toBe(lines(head, '| ab |'));
  });
});

describe('the reveal never shows an unclosed inline mark', () => {
  it('a closing run after a word stays in the cut; an opening one stays out', () => {
    const src = '- **`SessionStore`** (`src/server/session.ts`)';
    const p = paceText(src);
    const after = p.text.indexOf(' session');
    expect(src.slice(0, cutBefore(src, p, after))).toBe('- **`SessionStore`**');
    expect(src.slice(0, cutBefore(src, p, 0))).toBe('- ');
  });

  it('inside a nested fence nothing is closed: a ``` in a ```` block is code, not the block\'s end', () => {
    const outer = '````md\n```js\nconst a = `x';
    expect(closeOpenMarks(outer)).toBe(outer);
    expect(closeOpenMarks('````md\n```js\nconst a = 1;\n```\n**still code')).toBe('````md\n```js\nconst a = 1;\n```\n**still code');
    // the outer block closed by its own run: prose again, marks closed
    expect(closeOpenMarks('````md\n```js\n```\n````\nNow **bold')).toBe('````md\n```js\n```\n````\nNow **bold**');
    // a tilde fence is not closed by backticks
    expect(closeOpenMarks('~~~\n```\n**x')).toBe('~~~\n```\n**x');
  });

  it('a code span left open is closed with the stars round it', () => {
    expect(closeOpenMarks('- **`SessionSt')).toBe('- **`SessionSt`**');
    expect(renderMarkdown(closeOpenMarks('- **`SessionSt'), true)).not.toContain('**');
    expect(closeOpenMarks('plain `code')).toBe('plain `code`');
  });

  it("a file's path in progress shows as the chip it becomes, its name so far, never as a code span", () => {
    const html = renderMarkdown(closeOpenMarks('- **`requireAuth`** (`src/auth/midd'), true);
    expect(html).toContain('class="md-file"');
    expect(html).toContain('<span class="md-file-name">midd</span>');
    expect(html).not.toContain('<code>src/auth/midd</code>');
    // not a path: plain code
    expect(renderMarkdown(closeOpenMarks('calls (`valida'), true)).toContain('<code>valida</code>');
  });

  it("a table cell's open code span is closed so its words come one by one", () => {
    const head = lines('| A | B |', '|---|---|');
    expect(openCell(lines(head, '| `missing_to'))).toBe(lines(head, '| `missing_to` |'));
    expect(openCell(lines(head, '| **bo'))).toBe(lines(head, '| **bo** |'));
    // a mark just opened, with nothing after it, waits
    expect(openCell(lines(head, '| `'))).toBe(lines(head, '| `'));
  });
});
