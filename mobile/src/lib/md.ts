import { Marked, type Tokens } from 'marked';
import { ICON_DATA } from '@m/ui/icon-data';
import { tintCode } from './code-tint';

/**
 * Markdown for answers. Raw HTML is shown as text (answers come from agents: nothing in them may
 * run in the app that holds the desktop's token); links open outside the app; widget and mermaid
 * blocks become a line pointing to the desktop.
 */

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const safeHref = (href: string) => (/^(https?:|mailto:)/i.test(href.trim()) ? href.trim() : '');

/** Extensions that make `name.ext` a file even without a folder in front (`res.status` stays code). */
const FILE_EXT = new Set('ts tsx js jsx mjs cjs json jsonc md mdx css scss less html htm py rs go java kt kts swift c h cc cpp hpp cs rb php sh ps1 bat yml yaml toml lock txt log sql vue svelte xml gradle apk aab zip tar gz png jpg jpeg gif webp svg pdf env ini cfg conf dart lua csv tsv wasm'.split(' '));
const FILE_RE = /^((?:[A-Za-z]:)?(?:[\w@.+~-]*[\\/])*)([\w@+~-][\w@.+~-]*\.([A-Za-z][A-Za-z0-9]{0,7}))(:\d+(?:[:-]\d+)?)?$/;
/** Marks a code span `closeOpenMarks` closed on a path still being written (a private-use character: never in an answer's own text that reaches the chip). */
const CHIP_SO_FAR = '';
const FILE_ICON = `<svg viewBox="0 0 256 256" aria-hidden="true">${ICON_DATA.file[0]}</svg>`;

/** `src/server/admin.ts:42` as a chip: the file's name (and line); a tap copies the whole path. */
function fileChip(text: string): string | null {
  // cook r11: a path still being written (`closeOpenMarks`) is the chip it becomes, its name so far: shown as
  // code, "( src/auth/middleware" stood for a frame before the chip took its place
  if (text.endsWith(CHIP_SO_FAR)) {
    const t = text.slice(0, -CHIP_SO_FAR.length);
    const name = t.slice(t.lastIndexOf('/') + 1);
    return `<span class="md-file" role="button" tabindex="0" data-path="${esc(t)}" aria-label="${esc(name)}, copy path">${FILE_ICON}<span class="md-file-name">${esc(name)}</span></span>`;
  }
  const t = text.trim();
  if (t.length > 240 || /\s/.test(t)) return null;
  const m = FILE_RE.exec(t);
  if (!m) return null;
  const [, dir, name, ext, line] = m;
  if (!dir && !FILE_EXT.has(ext.toLowerCase())) return null;
  return `<span class="md-file" role="button" tabindex="0" data-path="${esc(t)}" aria-label="${esc(name)}, copy path">${FILE_ICON}<span class="md-file-name">${esc(name)}</span>${line ? `<span class="md-file-line">${esc(line)}</span>` : ''}</span>`;
}

/**
 * A heading's names that hold a hyphen ("relay-api", "session-store.ts") stay whole on their line (2.37):
 * plain wrapping (no balance, so nothing moves while it is written) would cut such a name after its
 * hyphen. Only the text between tags is touched; what is already markup stays as it is.
 */
export function keepHyphens(html: string): string {
  return html
    .split(/(<[^>]*>)/)
    .map((part) => (part.startsWith('<') ? part : part.replace(/[^\s<>]*[^\s<>-]-[^\s<>]*/g, (w) => `<span class="md-nb">${w}</span>`)))
    .join('');
}

/** The longest code chip kept whole on its line, in characters (the desktop's rule, 0.2.73: 28). */
export const CHIP_WHOLE = 28;

const md = new Marked({
  gfm: true,
  breaks: false,
  renderer: {
    heading({ tokens, depth }: Tokens.Heading) {
      return `<h${depth}>${keepHyphens(this.parser.parseInline(tokens))}</h${depth}>\n`;
    },
    html({ text }: Tokens.HTML | Tokens.Tag) {
      return esc(text);
    },
    link({ href, tokens }: Tokens.Link) {
      const inner = this.parser.parseInline(tokens);
      const h = safeHref(href);
      return h ? `<a href="${esc(h)}" target="_blank" rel="noopener noreferrer">${inner}</a>` : `<span class="md-link">${inner}</span>`;
    },
    image({ href, text }: Tokens.Image) {
      const h = safeHref(href);
      return h ? `<a href="${esc(h)}" target="_blank" rel="noopener noreferrer">${esc(text || 'Image')}</a>` : esc(text || '');
    },
    codespan({ text }: Tokens.Codespan) {
      // Marked 16 hands the span's raw text (`<b>x</b>` stays a tag): the file test reads it as it is,
      // and what shows is escaped, so an answer can never put markup in the app.
      // r05: a short chip never splits across two lines (base: nowrap); a long one may break inside (`md-long`).
      return fileChip(text) ?? (CHIP_WHOLE < [...text].length ? `<code class="md-long">${esc(text)}</code>` : `<code>${esc(text)}</code>`);
    },
    code({ text, lang }: Tokens.Code) {
      const l = (lang ?? '').trim().split(/\s+/)[0].toLowerCase();
      if (l === 'widget' || l === 'mermaid') return `<div class="md-widget">${l === 'mermaid' ? 'Diagram' : 'Widget'} <span>Open on the desktop to see it</span></div>`;
      const body = l === 'diff' || l === 'patch' ? diffLines(text) : tintCode(text, l);
      // A named language heads the block (its copy key beside it); a nameless block keeps the key in its corner.
      const head = l && /^[\w+#.-]{1,20}$/.test(l) ? `<div class="md-code-head"><span>${esc(l)}</span></div>` : '';
      return `<div class="md-code${head ? ' md-code-named' : ''}">${head}<pre class="md-pre no-drag"><code>${body}</code></pre><button type="button" class="md-copy" aria-label="Copy">${COPY}</button></div>`;
    },
  },
});

// Phosphor's Copy (regular), drawn inline in the rendered HTML.
const COPY =
  '<svg viewBox="0 0 256 256" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M216,32H88a8,8,0,0,0-8,8V80H40a8,8,0,0,0-8,8V216a8,8,0,0,0,8,8H168a8,8,0,0,0,8-8V176h40a8,8,0,0,0,8-8V40A8,8,0,0,0,216,32ZM160,208H48V96H160Zm48-48H176V88a8,8,0,0,0-8-8H96V48H208Z"/></svg>';

/** Diff lines with their colour: additions green, removals red, hunk headers dim. */
export function diffLines(text: string): string {
  return text
    .split('\n')
    .map((line) => {
      const c = line.startsWith('+') && !line.startsWith('+++') ? 'dl-add' : line.startsWith('-') && !line.startsWith('---') ? 'dl-del' : line.startsWith('@@') ? 'dl-hunk' : '';
      return c ? `<span class="${c}">${esc(line)}</span>` : esc(line);
    })
    .join('\n');
}

/**
 * A patch in the desktop's diff language (2.36, the permission sheet): a row per line. Its tint and a 1 px
 * rule at its left edge say added or removed, the sign is a mark of its own in the figure's colour, the code
 * keeps the text's ink; a hunk's header is a quiet line (the first one, which only counts lines, is left out).
 */
export function diffRows(lines: string[]): string {
  const rows = lines.map((line, i) => {
    if (line.startsWith('@@')) return i === 0 && /^@@ -\d/.test(line) ? '' : `<span class="pl pl-hunk">${esc(line.replace(/^@@ ?/, ''))}</span>`;
    const t = line.startsWith('+') ? '+' : line.startsWith('-') ? '-' : ' ';
    const code = t === ' ' ? line.replace(/^ /, '') : line.slice(1);
    return `<span class="pl" data-t="${t}"><span class="pl-s">${t === '-' ? '−' : t}</span>${esc(code) || ' '}</span>`;
  });
  return `<span class="pl-rows">${rows.join('')}</span>`;
}

const cache = new Map<string, string>();

/** A line that continues the block before a blank line: a list item, or indented (a list's next paragraph, indented code). */
const GOES_ON = /^(\s|[-*+](\s|$)|\d{1,9}[.)](\s|$))/;

/**
 * Where the settled blocks of a streaming text end: the start of the last complete line, at or past
 * `from` (itself such a place, or 0), that begins a block of its own (after a blank line, outside a
 * fenced code block, not a list item or an indented line, which would belong to the block before).
 * What is before it reads the same parsed alone, so it is parsed once; only what follows is parsed
 * again as words arrive. Returns `from` when there is no such place yet.
 */
export function settledCut(text: string, from = 0): number {
  let cut = from;
  let fence = '';
  let blank = false;
  for (let i = from; ; ) {
    const nl = text.indexOf('\n', i);
    if (nl < 0) return cut;
    const line = text.slice(i, nl);
    if (fence) {
      const t = line.trim();
      if (t[0] === fence[0] && t.length >= fence.length && /^(`+|~+)$/.test(t)) fence = '';
      blank = false;
    } else {
      const empty = !line.trim();
      if (!empty && blank && i > from && !GOES_ON.test(line)) cut = i;
      const f = /^ {0,3}(`{3,}|~{3,})/.exec(line);
      if (f) fence = f[1];
      blank = empty;
    }
    i = nl + 1;
  }
}

/** A file chip in parentheses: "(session.ts)" around a chip that is a token of its own. */
const BRACKETED_FILE = /\((<span class="md-file"[^>]*>(?:(?!<\/span>)[\s\S])*?<span class="md-file-name">[^<]*<\/span>(?:<span class="md-file-line">[^<]*<\/span>)?<\/span>)\)/g;

/**
 * A file chip stands as its own token: the parentheses an answer wrote round it go (2.37: round the chip's
 * box they stood apart from it, "( session.ts )").
 */
export const unbracketFiles = (html: string) => (html.includes('(<span class="md-file"') ? html.replace(BRACKETED_FILE, '$1') : html);

/** A file chip after an opening parenthesis at the very end of what is written so far (its closer not yet come). */
const OPEN_FILE_AT_END = /\((<span class="md-file"[^>]*>(?:(?!<\/span>)[\s\S])*?<span class="md-file-name">[^<]*<\/span>(?:<span class="md-file-line">[^<]*<\/span>)?<\/span>)((?:<\/[a-z0-9]+>\s*)*)$/;

/**
 * While an answer streams, "(`session.ts`" stands for a few frames before its ")" comes, and the "(" showed
 * until the pair went (unbracketFiles): the chip stepped one character left mid-stream (r05). The opening
 * parenthesis of a chip at the end of a streaming text waits unseen, as its closer will take it away; only
 * when the text already received says the closer comes right after the chip (`closesNext`): in
 * "(`a.ts`, `b.ts`)" or "(`a.ts` line 40)" the pair never goes, so the "(" stays from the first frame.
 */
export const unbracketOpenFile = (html: string) => (html.includes('(<span class="md-file"') ? html.replace(OPEN_FILE_AT_END, '$1$2') : html);

/** What follows the chip's own end: ")" at once, or the rest of the chip's name, its closing backtick and ")". */
const CLOSES_NEXT = /(?:[^`\n]*`)?\)/y;

/** Whether the text received after what is shown (`text` from `at`) closes a chip's parenthesis right after the chip. */
export function closesNext(text: string, at: number): boolean {
  CLOSES_NEXT.lastIndex = at;
  return CLOSES_NEXT.test(text);
}

/** A cell with more characters than this, and a space among them, is prose: it wraps at its spaces in a box of `PROSE_BOX`. */
export const PROSE_CHARS = 28;
/** A prose cell's box in `ch` (about as wide as `PROSE_CHARS` characters of the table's text). */
export const PROSE_BOX = 22;

/**
 * cook r17: a table's plan, cell by cell (pure). Round 16 let every cell wrap so a table fitted its card: while it
 * streamed the columns were squeezed, figures broke mid-number ("40" over "1"), a code name after its underscore, and
 * the rows changed height under the reader as columns found their widths (critic r35 M06-sheet, m120__M06-end). Now a
 * cell never wraps (chat.css: `nowrap`), so a figure and a short word are whole and a table wider than its card
 * scrolls sideways in its well; only a prose cell (more than `PROSE_CHARS` characters with a space among them) wraps,
 * at its spaces, in a box of a fixed width (`md-prose`). A cell's layout depends on its own words alone: no row that
 * arrives later changes how an earlier row wraps or how tall it stands. A head's cell is never prose.
 */
export function tablePlan(html: string): string {
  if (!html.includes('<table')) return html;
  return html.replace(/<table>[\s\S]*?(?:<\/table>|$)/g, (t) =>
    t.replace(/<td([^>]*)>([\s\S]*?)<\/td>/g, (m, a: string, inner: string) => {
      const words = inner.replace(/<[^>]*>/g, '').replace(/&[a-z#0-9]+;/gi, 'x').trim();
      if (words.length <= PROSE_CHARS || !/\s/.test(words)) return m;
      return `<td${a}><span class="md-prose">${inner}</span></td>`;
    }),
  );
}

/**
 * Markdown to HTML. `streaming`: the newest block of an answer being written (not cached); `closing`: what
 * was received after it closes a file chip's parenthesis right after the chip (`closesNext`), so its "(" waits
 * unseen. Never for a settled block.
 */
export function renderMarkdown(text: string, streaming = false, closing = false): string {
  if (!streaming) {
    const hit = cache.get(text);
    if (hit !== undefined) return hit;
  }
  let html: string;
  try {
    // Tables scroll sideways inside a card of their own.
    html = unbracketFiles(tablePlan(md.parse(text, { async: false }) as string).replace(/<table>/g, '<div class="md-table"><div class="md-table-in no-drag"><table>').replace(/<\/table>/g, '</table></div></div>'));
    if (streaming && closing) html = unbracketOpenFile(html);
  } catch {
    html = `<p>${esc(text)}</p>`;
  }
  if (!streaming) {
    if (cache.size > 300) cache.clear();
    cache.set(text, html);
  }
  return html;
}

/**
 * The newest block of a streaming answer with its open marks closed for the moment (2.34): words written
 * at an even pace stand for a few frames between "**opaque" and its closing marks, and the raw asterisks
 * showed. An odd count of `**`, of a single `*` at a word, or of a backtick on the last line gets its
 * closer, so the words are bold, italic or code from their first letter. Inside a code fence, and for
 * a line that is itself code, nothing is touched. Only what is shown changes, never the text.
 */
export function closeOpenMarks(tail: string): string {
  // cook r11: a fence closes only on a run of its own character at least as long, alone on its line (as
  // `settledCut` reads it): a ``` inside a ```` block is code, and flipping on it closed marks in code still open
  let fence = '';
  const lines = tail.split('\n');
  for (const line of lines) {
    const t = line.trim();
    if (fence) {
      if (t[0] === fence[0] && t.length >= fence.length && /^(`+|~+)$/.test(t)) fence = '';
    } else {
      const f = /^ {0,3}(`{3,}|~{3,})/.exec(line);
      if (f) fence = f[1];
    }
  }
  if (fence) return tail;
  const last = lines[lines.length - 1];
  if (!last.trim() || /^( {4}|\t)/.test(last)) return tail;
  // Outside code spans: a mark inside `code` is a letter. cook r11: a code span left open is closed AND the marks
  // round it are read on ("**`SessionStore" showed its stars for three frames: the close returned before them).
  const ticks = (last.match(/`/g) ?? []).length;
  let out = tail;
  let line = last;
  if (ticks % 2) {
    // a file's path in progress, "(`src/auth/mi": it shows as the chip it becomes, its name so far (`fileChip`)
    const open = last.slice(last.lastIndexOf('`') + 1);
    const chip = /\($/.test(last.slice(0, last.lastIndexOf('`'))) && /^[\w@.+~-]*[\/][\w@.+~\/-]*$/.test(open);
    out = tail + (chip ? CHIP_SO_FAR : '') + '`';
    line = last + '`';
  }
  const plain = line.replace(/`[^`]*`/g, '');
  const strong = (plain.match(/\*\*/g) ?? []).length;
  const em = (plain.replace(/\*\*/g, '').match(/\*(?=\S)|(?<=\S)\*/g) ?? []).length;
  // A closer needs a letter before it: "**" alone, just written, waits unseen for its first word; a
  // closer half written is completed. (A list's own marker, "* item", touches no letter: not counted.)
  if (strong % 2) out = /\*\*\s*$/.test(out) ? out.replace(/\*\*\s*$/, '') : /[^*\s]\*$/.test(out) ? out + '*' : out.replace(/\s+$/, '') + '**';
  else if (em % 2) out = out.replace(/\s+$/, '') + '*';
  else if (/\S\s+\*$/.test(out)) out = out.slice(0, -1);
  return out;
}
