import type { Token, Tokens } from 'marked';
import { localTarget } from './file-words';

/**
 * Which links of an answer stand as the file's card (the card a share shows, `LinkedFiles` in
 * timeline/FileCard.tsx) rather than as a link in the words. Pure: the answer's blocks and what the
 * bridge found in the chat's folder (`fs.resolve`) in, the plan out.
 *
 * The rule, by what reads clean:
 * - only a link that is a whole line of a paragraph of the answer's own (the paragraph itself, or one
 *   of its lines between line breaks), the link alone on it (inside bold or italic at most), the
 *   Codex app's way of handing a file over (`[MP4 zum Hochladen](</D:/…/film.mp4>)`);
 * - only a file of the chat's folder (what the bridge answered for that address), never a folder;
 * - one card per file per answer: the first such line has it, a later link to the same file stays a
 *   link in its words;
 * - a link inside a sentence stays a link, and so does one in a list, a quote, a table or a heading
 *   (the agent's own structure, where a card would break the list).
 * The link's words stay in view on their line (they say what the file is for: "MP4 zum Hochladen"),
 * unless they only repeat the file's name; the cards of lines in a row stand together under them.
 */

/** One paragraph's cards: the line index (between line breaks) to the file it shows, and whether the line's words still show. */
export type ParaCards = Map<number, { file: string; words: boolean }>;
/** The plan for an answer: each paragraph token that holds cards. */
export type CardPlan = Map<Token, ParaCards>;

/** A paragraph's inline tokens, cut at its line breaks (`breaks: true` keeps single newlines as `br`). */
export function linesOf(tokens: readonly Token[]): Token[][] {
  const lines: Token[][] = [[]];
  for (const t of tokens) {
    if (t.type === 'br') lines.push([]);
    else lines[lines.length - 1].push(t);
  }
  return lines;
}

const blank = (t: Token) => (t.type === 'text' || t.type === 'escape') && !(t as Tokens.Text).text.trim();

/** The link a line is made of (inside bold, italic or strike-through at most, blank text around it), else null. */
export function loneLink(line: readonly Token[]): Tokens.Link | null {
  const kept = line.filter((t) => !blank(t));
  if (kept.length !== 1) return null;
  const t = kept[0];
  if (t.type === 'link') return t as Tokens.Link;
  if (t.type === 'strong' || t.type === 'em' || t.type === 'del') return loneLink((t as Tokens.Strong).tokens ?? []);
  return null;
}

/** A line's tokens with every link given as its words (bold and the like kept): the card is the link now. */
export function unlinked(tokens: readonly Token[]): Token[] {
  return tokens.flatMap((t): Token[] => {
    if (t.type === 'link') return unlinked((t as Tokens.Link).tokens ?? []);
    const kids = (t as { tokens?: Token[] }).tokens;
    return kids ? [{ ...t, tokens: unlinked(kids) } as Token] : [t];
  });
}

/** The words a link shows, as plain text. */
function wordsOf(tokens: readonly Token[] | undefined): string {
  return (tokens ?? []).map((t) => ('tokens' in t && t.tokens ? wordsOf(t.tokens as Token[]) : 'text' in t ? String(t.text) : '')).join('');
}

const nameOf = (file: string) => file.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? file;
const fold = (s: string) => s.trim().toLowerCase();
/** The words only name the file: its name, or its name without the ending. */
const namesFile = (words: string, file: string) => {
  const name = fold(nameOf(file));
  const w = fold(words);
  return w === name || w === name.replace(/\.[^.]+$/, '');
};

/**
 * The cards of an answer: for each of its own paragraphs (`blocks`, top level only) the lines that are
 * a lone link to a file the bridge found (`files`: address as `localTarget` reads it → absolute path,
 * a folder ending in its separator). One card per file, the first line that links it alone.
 */
export function planCards(blocks: readonly Token[], files: Readonly<Record<string, string>>): CardPlan {
  const plan: CardPlan = new Map();
  const seen = new Set<string>();
  for (const b of blocks) {
    if (b.type !== 'paragraph') continue;
    const lines = linesOf((b as Tokens.Paragraph).tokens ?? []);
    let mine: ParaCards | undefined;
    lines.forEach((line, i) => {
      const link = loneLink(line);
      if (!link || /^(https?:|mailto:|#)/i.test(link.href)) return;
      const target = localTarget(link.href);
      const file = target ? files[target] : undefined;
      if (!file || /[\\/]$/.test(file)) return;
      const key = file.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      (mine ??= new Map()).set(i, { file, words: !namesFile(wordsOf(link.tokens), file) });
    });
    if (mine) plan.set(b, mine);
  }
  return plan;
}
