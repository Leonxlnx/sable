/**
 * Files an agent names, shown as files (owner, 6 Dec): which links of an answer stand as their file's
 * card (lib/file-cards.ts) and which stay links in the words.
 */
import { marked, type Token } from 'marked';
import { describe, expect, it } from 'vitest';
import { planCards, unlinked, linesOf } from '@/lib/file-cards';

const lex = (text: string) => marked.lexer(text, { gfm: true, breaks: true });
const FILM = 'D:\\fabletests5.2\\test5\\The Meridian Works - Coast 40.mp4';
const STILL = 'D:\\fabletests5.2\\test5\\work\\coast40-hd-proof\\at-2.500.png';
/** What the bridge answered for the answer's addresses (`fs.resolve`), keyed as `localTarget` reads them. */
const FOUND: Record<string, string> = {
  'D:/fabletests5.2/test5/The Meridian Works - Coast 40.mp4': FILM,
  'D:/fabletests5.2/test5/work/coast40-hd-proof/at-2.500.png': STILL,
  'D:/fabletests5.2/test5/work/': 'D:\\fabletests5.2\\test5\\work\\',
};
const film = (words: string) => `[${words}](</D:/fabletests5.2/test5/The Meridian Works - Coast 40.mp4>)`;
const still = (words: string) => `[${words}](</D:/fabletests5.2/test5/work/coast40-hd-proof/at-2.500.png>)`;

/** The plan as plain data: each paragraph's raw start, its card lines with their files. */
function plan(text: string) {
  const blocks = lex(text);
  const out: { para: string; cards: [number, string, boolean][] }[] = [];
  for (const [token, cards] of planCards(blocks, FOUND)) out.push({ para: token.raw.trim().slice(0, 24), cards: [...cards].map(([i, c]) => [i, c.file, c.words]) });
  return out;
}

describe('a link that stands as its file\'s card', () => {
  it("the owner's answer: the film's own paragraph is a card, the picture inside a sentence stays a link", () => {
    const text = ['Der Film ist fertig.', '', film('**The Meridian Works – fertigen Film öffnen**'), '', `Fürs Titelbild passt die ${still('Hafenansicht mit der Kuppel')}.`].join('\n');
    expect(plan(text)).toEqual([{ para: '[**The Meridian Works – ', cards: [[0, FILM, true]] }]);
  });

  it('a link alone on its line inside a paragraph is a card under the line before it', () => {
    const text = `Die Datei für den Upload liegt im Projektordner:\n${film('MP4 zum Hochladen')}`;
    expect(plan(text)).toEqual([{ para: 'Die Datei für den Upload', cards: [[1, FILM, true]] }]);
    // The line's words stay, as words: the card is the link now.
    const para = lex(text)[0] as Token & { tokens: Token[] };
    const words = unlinked(linesOf(para.tokens)[1]);
    expect(words.map((t) => t.type)).toEqual(['text']);
    expect((words[0] as { text: string }).text).toBe('MP4 zum Hochladen');
  });

  it('one card per file per answer, a later link to it stays a link; lines in a row each get theirs', () => {
    const text = [film('Der Film'), '', `${still('Das Titelbild')}\n${film('Noch einmal der Film')}`].join('\n');
    expect(plan(text)).toEqual([
      { para: '[Der Film](</D:/fabletes', cards: [[0, FILM, true]] },
      { para: '[Das Titelbild](</D:/fab', cards: [[0, STILL, true]] },
    ]);
  });

  it('words that only repeat the file name are not said twice', () => {
    expect(plan(still('at-2.500.png'))[0].cards[0][2]).toBe(false);
    expect(plan(still('at-2.500'))[0].cards[0][2]).toBe(false);
    expect(plan(still('Das Titelbild'))[0].cards[0][2]).toBe(true);
  });

  it('never a card for a list, a quote, a heading, a folder, a file the bridge did not find, or a web address', () => {
    const text = [
      `- ${film('in a list')}`,
      '',
      `> ${film('in a quote')}`,
      '',
      `# ${film('in a heading')}`,
      '',
      '[the folder](</D:/fabletests5.2/test5/work/>)',
      '',
      '[elsewhere](</D:/other/b.mp4>)',
      '',
      '[a page](https://example.com/a.mp4)',
      '',
      `Look at ${film('the film')} now.`,
    ].join('\n');
    expect(plan(text)).toEqual([]);
  });
});
