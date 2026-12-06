/**
 * Cook r10, an even stream on the phone (mobile/src/lib/pace-text.ts): the reveal paces over the characters that
 * show, never over Markdown's marks; a table cell's words come one by one; smooth.ts keeps the desktop's pace unless a
 * lag is given.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const PACE = '../mobile/src/lib/pace-text';
const { paceText, cutAt, cutBefore, openCell } = (await import(/* @vite-ignore */ PACE)) as {
  paceText: (src: string) => { text: string; at: number[]; size: number };
  cutAt: (p: { text: string; at: number[]; size: number }, n: number) => number;
  cutBefore: (src: string, p: { text: string; at: number[]; size: number }, n: number) => number;
  openCell: (text: string) => string;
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

  it('a body cell under way is closed where the reveal stands, never a head row, an empty cell or an open mark', () => {
    const head = lines('| A | B |', '|---|---|');
    expect(openCell(lines(head, '| one | two wor'))).toBe(lines(head, '| one | two wor') + ' |');
    expect(openCell(lines(head, '| one |'))).toBe(lines(head, '| one |'));
    expect(openCell(lines(head, '| `on'))).toBe(lines(head, '| `on'));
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
