/**
 * Cook r10, an even stream on the phone (mobile/src/lib/pace-text.ts): the reveal paces over the characters that
 * show, never over Markdown's marks; a table cell's words come one by one; smooth.ts keeps the desktop's pace unless a
 * lag is given.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const PACE = '../mobile/src/lib/pace-text';
type State = { text: string; at: number[]; size: number; work: number; fences: number[] };
const { paceText, paceNext, inFence, cutAt, cutBefore, openCell } = (await import(/* @vite-ignore */ PACE)) as {
  paceText: (src: string) => State;
  paceNext: (prev: State | null, src: string) => State;
  inFence: (p: State, cut: number) => boolean;
  cutAt: (p: { text: string; at: number[]; size: number }, n: number) => number;
  cutBefore: (src: string, p: { text: string; at: number[]; size: number }, n: number) => number;
  openCell: (text: string, code?: boolean) => string;
};
const NL = String.fromCharCode(10);
const lines = (...l: string[]) => l.join(NL);

describe('what the reveal paces over', () => {
  it('marks cost no time: a heading, a list, a quote, stars, backticks, a link address, a fence line', () => {
    expect(paceText('## Components').text).toBe('Components');
    expect(paceText(lines('- **Bold** and `code`', '  1. two', '> quote')).text).toBe(lines('Bold and code', 'two', 'quote'));
    expect(paceText('See the [store list](https://example.com/a/long/address).').text).toBe('See the store list.');
    expect(paceText(lines('```ts', 'const a = 1;', '```', 'after')).text).toBe(lines('const a = 1;', 'after'));
    // a blank line adds nothing
    expect(paceText(lines('one', '', '', 'two')).text).toBe(lines('one', 'two'));
  });

  it('a table: its head and divider cost nothing, its body cells count their words, never the pipes', () => {
    const t = lines('| Code | Status |', '|---|:---:|', '| `missing_token` | 401 |');
    expect(paceText(t).text.replace(/ +/g, ' ').trim()).toBe('missing token 401'); // (a long token's sign reads as a blank to the reveal, below)
  });

  it('a file chip counts its name alone; a long token breaks at its signs for the reveal', () => {
    expect(paceText('- **`SessionStore`** (`src/server/session.ts`)').text).toBe('SessionStore session ts');
    // (the sign reads as a blank to the reveal; the text on screen is the source's own)
    expect(paceText('calls sessions.validate(token) now').text).toBe('calls sessions validate token) now');
    expect(paceText('a.b is short').text).toBe('a.b is short');
  });

  it('the cut for n shown characters is right before the next one that shows, and all of it at the end', () => {
    const src = lines('Done.', '', '## Next', '', '- **item** one');
    const p = paceText(src);
    expect(p.text).toBe(lines('Done.', 'Next', 'item one'));
    // after "Done." and its break: everything up to the N of Next (the blank line and the marker cost nothing)
    expect(src.slice(0, cutAt(p, 6))).toBe(lines('Done.', '', '## '));
    expect(cutAt(p, p.text.length)).toBe(src.length);
    expect(cutAt(p, 0)).toBe(0);
    // an opening mark right before the next character stays out of the cut
    const at = p.text.indexOf('item');
    expect(src.slice(0, cutAt(p, at)).endsWith('- **')).toBe(true);
    expect(src.slice(0, cutBefore(src, p, at)).endsWith('- ')).toBe(true);
  });

  it('it only appends as the source grows (but for its last characters)', () => {
    const src = lines('# How it works', '', 'relay-api uses **opaque** sessions (`src/a/b.ts`).', '', '| A | B |', '|---|---|', '| `x` | long words here |', '', '1. The end.');
    let prev = '';
    for (let i = 1; i <= src.length; i++) {
      const t = paceText(src.slice(0, i)).text;
      // what was there stays, less a few characters at the very end that the next arrival may class anew
      expect(t.startsWith(prev.slice(0, Math.max(0, prev.length - 12))), `${i}: ${JSON.stringify(prev)} -> ${JSON.stringify(t)}`).toBe(true);
      prev = t;
    }
    expect(prev).toBe(paceText(src).text);
  });

  it('carried on chunk by chunk it is the same projection as made whole, and a chunk of a long answer reads no more than a short one\'s (review r10 S1)', () => {
    const block = lines('# How it works', '', 'relay-api uses **opaque** sessions (`src/a/b.ts`), see [the list](https://example.com/x).', '', '- one `two`', '  1. three', '', '| A | B |', '|---|---|', '| `x` | long words here |', '', '```ts', 'const a = sessions.validate(token);', '| not a table', '```', '', '~~~', '# not a heading', '~~~', '', 'The end of it.', '');
    const short = block;
    const long = block.repeat(900);
    expect(long.length).toBeGreaterThan(200_000);
    // the same result, whatever the chunks: by 1, by 7 and by 23 characters over the short one
    for (const step of [1, 7, 23]) {
      let st: State | null = null;
      for (let i = step; i < short.length + step; i += step) st = paceNext(st, short.slice(0, i));
      const whole = paceText(short);
      expect(st!.text, `by ${step}`).toBe(whole.text);
      expect(st!.at, `by ${step}`).toEqual(whole.at);
    }
    // a long answer: the last 400 characters in chunks of 9, carried on from the rest
    const worst = (text: string) => {
      let st = paceNext(null, text.slice(0, text.length - 400));
      let most = 0;
      for (let i = text.length - 400 + 9; i < text.length + 9; i += 9) {
        st = paceNext(st, text.slice(0, i));
        most = Math.max(most, st.work);
      }
      return { most, st };
    };
    const a = worst(short + short);
    const b = worst(long);
    // what a chunk reads is the line being written and the chunk, never the answer: the same for 2 KB and 200 KB
    expect(b.most).toBe(a.most);
    expect(b.most).toBeLessThan(200);
    const whole = paceText(long);
    expect(b.st.text).toBe(whole.text);
    expect(b.st.at.length).toBe(whole.at.length);
    expect(b.st.at[b.st.at.length - 1]).toBe(whole.at[whole.at.length - 1]);
    // a source that is not the last one grown (a rewind, another text) is made from the start
    expect(paceNext(b.st, 'other words').text).toBe('other words');
  });

  it('a tilde fence is a fence, and one sign never closes the other\'s (review r10 N2)', () => {
    expect(paceText(lines('~~~', '# not a heading', '- not a list', '~~~', '# Heading')).text).toBe(lines('# not a heading', '- not a list', 'Heading'));
    expect(paceText(lines('```', '~~~', '# code', '```', '# Heading')).text).toBe(lines('~~~', '# code', 'Heading'));
  });

  it('a fence closes only on its own sign, at least as long, with nothing after it (0.3.3 review #8)', () => {
    // A Markdown example in a four-backtick block holds a three-backtick block: the inner lines are code.
    const src = lines('````md', '```', '| a pipe line', '```', '````', 'after');
    expect(paceText(src).text).toBe(lines('```', '| a pipe line', '```', 'after'));
    // While it streams, the cut after the inner fence is still in the block: no closing pipe is added there.
    const live = lines('````md', '```', '| one', '| two wor');
    const p = paceText(live);
    expect(inFence(p, live.length)).toBe(true);
    expect(openCell(live, inFence(p, live.length))).toBe(live);
    // Carried on line by line, the same.
    let st: State | null = null;
    for (let k = 1; k <= src.length; k++) st = paceNext(st, src.slice(0, k));
    expect(st!.text).toBe(paceText(src).text);
    expect(st!.fences).toEqual(paceText(src).fences);
    // A closing run with words after it closes nothing; a longer run of the same sign closes.
    expect(paceText(lines('```', '``` not a close', 'code', '`````', 'after')).text).toBe(lines('``` not a close', 'code', 'after'));
    // A backtick fence's info string holds no backtick: such a line is no fence.
    const inline = paceText(lines('``` a `b`', '# Heading'));
    expect(inline.fences).toEqual([]);
    expect(inline.text.endsWith(lines('', 'Heading'))).toBe(true);
    // A tilde fence opened with four closes on four or more tildes only.
    expect(paceText(lines('~~~~', '~~~', 'code', '~~~~~', 'after')).text).toBe(lines('~~~', 'code', 'after'));
  });

  it('inside a fence a line that begins with a pipe is code: no cell is closed there (review r10 N1)', () => {
    const src = lines('```sh', 'cat a.txt \\', '| grep one', '| sort wor');
    const p = paceText(src);
    expect(inFence(p, src.length)).toBe(true);
    expect(inFence(p, 0)).toBe(false);
    expect(openCell(src, inFence(p, src.length))).toBe(src);
    // (outside a fence the same two lines are a table's rows)
    expect(openCell(lines('| grep one', '| sort wor'), false)).toBe(lines('| grep one', '| sort wor') + ' |');
    const done = paceText(lines(src, '```', 'after'));
    expect(inFence(done, done.size)).toBe(false);
    const tsx = readFileSync(new URL('../mobile/src/screens/Timeline.tsx', import.meta.url), 'utf8');
    expect(tsx).toContain('openCell(whole.slice(0, shown), inFence(proj, shown))');
    expect(tsx).toContain('carried.current = paceNext(carried.current, whole)');
  });

  it('a body cell under way is closed where the reveal stands, never a head row or an empty cell', () => {
    const head = lines('| A | B |', '|---|---|');
    expect(openCell(lines(head, '| one | two wor'))).toBe(lines(head, '| one | two wor') + ' |');
    expect(openCell(lines(head, '| one |'))).toBe(lines(head, '| one |'));
    expect(openCell(lines(head, '| `on'))).toBe(lines(head, '| `on` |')); // cook r11: an open code span is closed for the moment
    expect(openCell('| A | B')).toBe('| A | B');
    expect(openCell(lines('words', '| A | B'))).toBe(lines('words', '| A | B'));
    expect(openCell('plain words')).toBe('plain words');
  });
});

describe('smooth.ts keeps the desktop\'s pace', () => {
  const smooth = readFileSync(new URL('../src/features/timeline/smooth.ts', import.meta.url), 'utf8');
  const tl = readFileSync(new URL('../mobile/src/screens/Timeline.tsx', import.meta.url), 'utf8');
  it('the lag is off by default and only the phone gives one', () => {
    expect(smooth).toContain('arriving = true, lagMs = 0): number {');
    expect(smooth).toContain('if (live.current && lagMs > 0) {');
    expect(tl).toContain('FOLLOWS, id, true, REVEAL_LAG_MS)');
    expect(tl).toMatch(/const REVEAL_LAG_MS = \d+;/);
  });
});
