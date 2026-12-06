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

import { FOLLOW_JUMP, FOLLOW_MIN, FOLLOW_ROOM, FOLLOW_STEP_MAX, FOLLOW_TAU_MS, followFrame, followPace, followRests, followStep, followUntil } from '../mobile/src/lib/follow';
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
    expect(chat).toMatch(/if \(atBottom\.current\) followEnd\(\);/);
    expect(chat).toMatch(/\(!busyRef\.current && !tr\.raf\) \|\| left > FOLLOW_JUMP \|\| reduced\(\)/);
    expect(chat).toMatch(/!atBottom\.current \|\| touch\.current\.down\) \{/);
    expect(chat).toMatch(/followFrame\(tr\.pace, rest, grew, dt\)/);
  });
});

describe('the follow moves at the stream own pace (cook r09, M06)', () => {
  /** A stream: a line of `line` px every `every` frames (and a block of `block` px at `blockAt`), then rest; 60 Hz. */
  function run(opts: { line?: number; every?: number; frames?: number; block?: number; blockAt?: number } = {}) {
    const { line = 26, every = 6, frames = 240, block = 0, blockAt = -1 } = opts;
    const f = followPace();
    let content = 600;
    const client = 600;
    let top = 0;
    const steps: number[] = [];
    const heads: number[] = [];
    for (let i = 0; i < frames + 120; i++) {
      let grew = 0;
      if (i < frames && i % every === 0) grew += line;
      if (i === blockAt) grew += block;
      content += grew;
      const left = content - client - top;
      const step = followFrame(f, left, grew, 1000 / 60);
      top += step;
      steps.push(step);
      // where the newest line's foot stands under the reading place (0: the view is at its end)
      if (i > 120 && i < frames) heads.push(content - client - top);
    }
    return { steps, heads, left: content - client - top, f };
  }

  it('never moves more than its bound in a frame, never past the end, and rests exactly at the end', () => {
    const r = run({ block: 64, blockAt: 100 });
    expect(Math.max(...r.steps)).toBeLessThanOrEqual(FOLLOW_STEP_MAX);
    expect(FOLLOW_STEP_MAX).toBeLessThan(8);
    expect(r.left).toBe(0);
    expect(followRests(r.f, r.left)).toBe(true);
  });

  it('a steady stream is one even speed, not a glide per line: no frame stands still, the speed varies by under 2 px', () => {
    const r = run();
    const mid = r.steps.slice(80, 230);
    expect(Math.min(...mid)).toBeGreaterThan(0.5);
    expect(Math.max(...mid) - Math.min(...mid)).toBeLessThan(2);
    // the line being written stays within a line of its place (it is written one line under the last)
    expect(Math.max(...r.heads) - Math.min(...r.heads)).toBeLessThanOrEqual(26 + 4);
  });

  it('the reveal is given a room, and how long the follow takes to owe no more than a way', () => {
    expect(FOLLOW_ROOM).toBeGreaterThan(30);
    expect(followUntil(10, 20)).toBe(0);
    expect(followUntil(40, 26)).toBeCloseTo((14 / FOLLOW_STEP_MAX) * (1000 / 60), 5);
    const chat = src('mobile/src/screens/Chat.tsx');
    expect(chat).toMatch(/waitForRoom\(FOLLOWS, \(\) => \{/);
    expect(chat).toMatch(/return \(\) => waitForRoom\(FOLLOWS, null\)/);
  });

  it('the follow own scroll never sheds the prompt bar glass', () => {
    const chat = src('mobile/src/screens/Chat.tsx');
    expect(chat).toMatch(/if \(!moving\.current && Math\.abs\(\(scroller\.current\?\.scrollTop \?\? 0\) - travel\.current\.wrote\) < 1\) return;/);
  });
});

describe('marks still open while a word is written', () => {
  it('bold, italic and code are closed for the moment, so no raw mark shows', () => {
    expect(closeOpenMarks('relay-api uses **opaque')).toBe('relay-api uses **opaque**');
    expect(closeOpenMarks('relay-api uses **opaque server-side ')).toBe('relay-api uses **opaque server-side**');
    expect(closeOpenMarks('so *revocation is')).toBe('so *revocation is*');
    expect(closeOpenMarks('keyed by `Map')).toBe('keyed by `Map`');
    const html = renderMarkdown(closeOpenMarks('uses **opaque'), true);
    expect(html).toContain('<strong>opaque</strong>');
    expect(html).not.toContain('*');
  });

  it('a mark just written waits unseen for its first letter, a closer half written is completed', () => {
    expect(closeOpenMarks('relay-api uses **')).toBe('relay-api uses ');
    expect(closeOpenMarks('uses **opaque sessions*')).toBe('uses **opaque sessions**');
    expect(closeOpenMarks('so *')).toBe('so ');
  });

  it('whole text, lists, code spans and fences are left as they are', () => {
    for (const t of ['uses **opaque** sessions', 'so *instant* and', '* a list item', 'a `*` in code', '```ts\nconst a = b ** 2', 'done.\n', '    indented ** code'])
      expect(closeOpenMarks(t), t).toBe(t);
    expect(closeOpenMarks('first **line\n\nsecond line')).toBe('first **line\n\nsecond line');
    expect(closeOpenMarks('* a list item with *some')).toBe('* a list item with *some*');
  });
});

describe('home: a chat at work is a row of the list', () => {
  it('one mark leads it, the working tiles (2.36), and its title stands on the list\'s column', () => {
    const home = src('mobile/src/screens/Home.tsx');
    const row = home.slice(home.indexOf('const LiveRow = memo('), home.indexOf('function Checkpoints('));
    expect(row).not.toContain('<ProviderMark');
    expect(row).toMatch(/<span className="hn-top">\s*\{\/\*[^\n]*\*\/\}\s*<span className="live-state">[^\n]*<Tiles size=\{12\} \/>\}<\/span>\s*<span className="row-title live-title">\{s\.title\}<\/span>/);
    const css = src('mobile/src/styles/home.css');
    expect(css).not.toMatch(/\.live-mark \{/);
    expect(css).not.toMatch(/\.live-row \.live-line \{\s*padding-left/);
  });
});

describe('the streamed answer and the bar', () => {
  it('an answer seen streaming is paced by the desktop\'s reveal and keeps its element until the last word', () => {
    const tl = src('mobile/src/screens/Timeline.tsx');
    expect(tl).toMatch(/import \{ steadyTail, useSmoothLength \} from '@desk\/features\/timeline\/smooth';/);
    expect(tl).toMatch(/const streaming = !!it && \(!!it\.streaming \|\| shown < whole\.length\);/);
    expect(tl).toMatch(/const shown = paced\.current \? pace : whole\.length;/);
  });

  it('the conversation and home\'s list end inside the bar: a rectangular clip, never a rounded one', () => {
    for (const [file, sel] of [['mobile/src/styles/chat.css', '.thread'], ['mobile/src/styles/home.css', '.home-scroll']] as const) {
      const css = src(file);
      const at = css.indexOf(`\n${sel} {`);
      expect(at, sel).toBeGreaterThan(-1);
      const rule = css.slice(at, css.indexOf('}', at));
      expect(rule, sel).toMatch(/clip-path: inset\(0 0 calc\(var\(--pane-foot\) \+ var\(--pane-lift\) \+ 14px\) 0\);/);
      expect(rule, sel).not.toMatch(/round/);
    }
  });

  it('a chip of code that wraps keeps its ends, a heading balances its lines', () => {
    const css = src('mobile/src/styles/chat.css');
    const code = css.slice(css.indexOf('\n.md code {'));
    expect(code.slice(0, code.indexOf('}'))).toMatch(/box-decoration-break: clone;/);
    expect(css).toMatch(/text-wrap: balance;/);
  });
});
