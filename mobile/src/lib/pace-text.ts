/**
 * Cook r10, an even stream: what the reveal paces over (pure).
 *
 * The reveal (the desktop's timeline/smooth.ts) shows a streamed answer at the pace it arrives, counted in characters
 * of its Markdown SOURCE. Characters that show nothing cost it time all the same: a list or heading marker and its
 * indent, the stars and backticks round a word, a link's address, a fence line, a table's pipes, and above all a
 * table's header and divider (some 70 characters with nothing on screen, since a table shows only once both are in).
 * On the phone every block boundary was a write gap of 70 to 120 ms and a table's start one of 280 to 420 ms.
 *
 * `paceText` projects the source onto the characters that show (`text`: what the reveal is given to pace, its words
 * and line breaks kept so the reveal still goes word by word) and remembers where each one ends in the source (`at`).
 * `cutAt` maps a count of shown characters back to a cut of the source: right before the NEXT character that shows,
 * so everything unseen after the last shown word (a closing mark, the next line's marker, a table's whole head) is in
 * the cut at once and costs no time.
 *
 * The projection only ever appends as the source grows (each character is classed by what stands before it on its
 * line and by the lines before), except for the source's last line, which the next arrival may class anew; the
 * reveal runs behind the arrival, so it never sees that. So it is made incrementally (`paceNext`, review r10 S1):
 * what was projected up to the source's last line break is kept, and only the line being written is read again; a
 * chunk of a 220 KB answer costs what a chunk of a short one does (read whole, it was 6 ms a chunk on a desktop).
 */
export interface PaceText {
  /** The characters that show, in order (a line break that ends a line with words is one of them). */
  text: string;
  /** For each character of `text`, the index in the source right after it. */
  at: number[];
  /** The source's length this was made for. */
  size: number;
}

/** A projection that can be carried on when its source grows (`paceNext`). */
export interface PaceState extends PaceText {
  src: string;
  /** The characters that show, as they stand in the source (`text` has a long token's signs as blanks). */
  out: string[];
  /** Source indices of the fence lines so far, in order. */
  fences: number[];
  /** Where the source's last line begins, and what was projected up to there: `out`/`at` and `fences` lengths, the fence open there (its opening run of signs, '' for none), whether the line before was a table's. */
  line: number;
  outLine: number;
  fencesLine: number;
  fence: string;
  prevPipe: boolean;
  /** `text` up to the last line break in `out` at or before `outLine` (its tokens broken already), and how many characters that is. */
  stable: string;
  stableLen: number;
  /** How many characters of the source this call read (for the tests: it does not grow with the answer). */
  work: number;
}

/** The source cut that shows `n` characters of `p.text`: up to right before the next one that shows (all of it once every one shows). */
export function cutAt(p: PaceText, n: number): number {
  if (n >= p.at.length) return p.size;
  return n <= 0 ? (p.at.length ? p.at[0] - 1 : p.size) : p.at[n] - 1;
}

/** The same cut, less the marks that OPEN right before the next character (a backtick, stars, a link's bracket): cut after them they stood as bare signs for a frame. */
export function cutBefore(src: string, p: PaceText, n: number): number {
  const c0 = cutAt(p, n);
  if (c0 >= p.size) return c0;
  let c = c0;
  while (c > 0 && (src[c - 1] === '`' || src[c - 1] === '*' || src[c - 1] === '[')) c--;
  // cook r11: only marks that OPEN are left out. A run right after a word closes it ("SessionStore`**"): cut before
  // it, the word stood with its opening marks bare for a frame or three ("**SessionStore"); kept, it is whole.
  if (c < c0 && c > 0 && src.charCodeAt(c - 1) > 32 && src[c - 1] !== '(') return c0;
  return c;
}

/** Whether the source at `cut` stands inside a fenced block (an odd number of fence lines before it). */
export function inFence(p: PaceState, cut: number): boolean {
  let n = 0;
  for (const f of p.fences) {
    if (f >= cut) break;
    n++;
  }
  return n % 2 === 1;
}

const SPACE = 32;
const TAB = 9;
const CR = 13;
const isBlank = (c: number) => c === SPACE || c === TAB;

/**
 * Whether the line from `s` (its first character that is not indent) to `end` is a fence line while `open` is the
 * fence open ('' for none, else its opening run): the length of its run of signs, 0 when it is none (pure).
 * Opening: three or more backticks or tildes, and after backticks no backtick on the line. Closing: the open fence's
 * own sign, a run at least as long, and nothing but blanks after it.
 */
export function fenceRun(src: string, s: number, end: number, open: string): number {
  const c = src[s];
  if (c !== '`' && c !== '~') return 0;
  let r = s;
  while (r < end && src[r] === c) r++;
  const run = r - s;
  if (run < 3) return 0;
  if (!open) {
    if (c === '`') for (let k = r; k < end; k++) if (src[k] === '`') return 0;
    return run;
  }
  if (c !== open[0] || run < open.length) return 0;
  for (let k = r; k < end; k++) if (!isBlank(src.charCodeAt(k)) && src.charCodeAt(k) !== CR) return 0;
  return run;
}

/** The projection of a Markdown source (pure; see the head of this file). */
export function paceText(src: string): PaceState {
  return paceNext(null, src);
}

/**
 * The projection of `src`, carried on from `prev` when `src` is `prev`'s source grown at its end (else made from the
 * start). `prev`'s arrays are carried on in place: use only the newest state.
 */
export function paceNext(prev: PaceState | null, src: string): PaceState {
  const keep = prev !== null && src.length >= prev.src.length && src.startsWith(prev.src) ? prev : null;
  const out = keep ? keep.out : [];
  const at = keep ? keep.at : [];
  const fences = keep ? keep.fences : [];
  let i = keep ? keep.line : 0;
  let fence = keep ? keep.fence : '';
  // whether the line before began with a pipe (a table under way: its next rows are body rows)
  let prevPipe = keep ? keep.prevPipe : false;
  let stable = keep ? keep.stable : '';
  let stableLen = keep ? keep.stableLen : 0;
  if (keep) {
    out.length = keep.outLine;
    at.length = keep.outLine;
    fences.length = keep.fencesLine;
  }
  const from = i;
  const n = src.length;
  // what the last line starts from (the state to carry on with)
  let line = i;
  let outLine = out.length;
  let fencesLine = fences.length;
  let fenceLine = fence;
  let pipeLine = prevPipe;
  while (i < n) {
    let end = src.indexOf('\n', i);
    const whole = end >= 0;
    if (!whole) end = n;
    line = i;
    outLine = out.length;
    fencesLine = fences.length;
    fenceLine = fence;
    pipeLine = prevPipe;
    // the line's first character that is not indent
    let s = i;
    while (s < end && isBlank(src.charCodeAt(s))) s++;
    const first = s < end ? src[s] : '';
    // a fence line, as CommonMark has it (0.3.3 review #8): three or more backticks or tildes, and a backtick fence's
    // info string holds no backtick; an open fence closes only on a run of its own sign at least as long as its
    // opening run, with nothing after it. (A three-backtick line inside a four-backtick block closed it here, and a
    // pipe line after it was given a closing pipe the settled answer did not have.)
    const run = fenceRun(src, s, end, fence);
    const isFence = run > 0;
    let seen = 0;
    const show = (k: number) => {
      out.push(src[k]);
      at.push(k + 1);
      seen++;
    };
    if (isFence) {
      // a fence line shows nothing of itself (its language is a label the block draws)
      fence = fence ? '' : src.slice(s, s + run);
      fences.push(i);
      prevPipe = false;
    } else if (fence) {
      // code: every character shows, its indent too
      for (let k = i; k < end; k++) if (src.charCodeAt(k) !== CR) show(k);
      prevPipe = false;
    } else if (first === '|') {
      // a table: its first row (the head) and the divider after it show only with the table, at once; in a body
      // row everything but the pipes shows
      let k = s;
      let divider = true;
      for (let j = s; j < end; j++) {
        const c = src[j];
        if (c !== '|' && c !== '-' && c !== ':' && !isBlank(src.charCodeAt(j)) && src.charCodeAt(j) !== CR) {
          divider = false;
          break;
        }
      }
      if (prevPipe && !divider) for (; k < end; k++) if (src[k] !== '|' && src[k] !== '`' && src[k] !== '*' && src.charCodeAt(k) !== CR) show(k);
      prevPipe = true;
    } else {
      prevPipe = false;
      let k = s;
      // block marks: a quote's, a heading's, a list's (a bullet or a number), each with the blank after it
      for (;;) {
        const c = src[k];
        if (c === '>') {
          k++;
        } else if (c === '#') {
          while (src[k] === '#') k++;
        } else if ((c === '-' || c === '*' || c === '+') && (k + 1 >= end || isBlank(src.charCodeAt(k + 1)))) {
          k++;
        } else if (c >= '0' && c <= '9') {
          let d = k;
          while (d < end && d - k < 4 && src[d] >= '0' && src[d] <= '9') d++;
          if (d < end && (src[d] === '.' || src[d] === ')') && (d + 1 >= end || isBlank(src.charCodeAt(d + 1)))) k = d + 1;
          else if (d >= end && !whole) k = d;
          else break;
        } else break;
        const before = k;
        while (k < end && isBlank(src.charCodeAt(k))) k++;
        if (k === before && k < end) break;
        if (k >= end) break;
      }
      // inline: stars and backticks show nothing; of a link only its words show, never its address
      let link = 0;
      let chip = false;
      for (; k < end; k++) {
        const c = src[k];
        if (link === 2) {
          if (c === ')') link = 0;
          continue;
        }
        if (c === '`' && k > i && src[k - 1] === '(' && seen > 0 && out[out.length - 1] === '(') {
          // a file chip, "(`src/server/session.ts`)": it shows the file's name alone, so the bracket and the
          // folders cost no time either
          const close = src.indexOf('`', k + 1);
          const stop = close >= 0 && close < end ? close : end;
          const slash = src.lastIndexOf('/', stop - 1);
          if (close >= 0 && close < end ? src[close + 1] === ')' || close + 1 >= end : true) {
            out.pop();
            at.pop();
            seen--;
            if (slash > k) k = slash;
            chip = true;
            continue;
          }
        }
        if (chip && c === ')' && src[k - 1] === '`') {
          chip = false;
          continue;
        }
        if (c === '*' || c === '`' || src.charCodeAt(k) === CR) continue;
        if (c === '[') continue;
        if (c === ']') {
          link = 1;
          continue;
        }
        if (link === 1) {
          link = 0;
          if (c === '(') {
            link = 2;
            continue;
          }
        }
        show(k);
      }
    }
    // the line's own break is one more character where the line showed something (a pause the reveal may keep)
    if (whole && seen > 0) {
      out.push('\n');
      at.push(end + 1);
    }
    i = end + 1;
    if (whole && i >= n) {
      // the source ends on a line break: the next line starts from here
      line = n;
      outLine = out.length;
      fencesLine = fences.length;
      fenceLine = fence;
      pipeLine = prevPipe;
    }
  }
  // the text: what stood before the last line break of the kept part is kept as it was broken; the rest is broken anew
  let mark = outLine;
  while (mark > stableLen && out[mark - 1] !== '\n') mark--;
  if (mark > stableLen) {
    stable += breakTokens(out, stableLen, mark);
    stableLen = mark;
  }
  const text = stable + breakTokens(out, stableLen, out.length);
  return { text, at, size: n, src, out, fences, line, outLine, fencesLine, fence: fenceLine, prevPipe: pipeLine, stable, stableLen, work: n - from };
}

/** A run of this many characters since its last break may break at a sign inside it. */
const TOKEN_PART = 4;
const isWord = (ch: string) => (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9');

/**
 * The pacing text of `chars[from, to)` with long tokens in parts (`from` stands after a line break or at the start):
 * the reveal shows whole words, and a word of 20 characters ("sessions.validate(token).", a path) is 80 ms with
 * nothing new at an agent's pace. A sign inside a token (a dot, a slash, a bracket, a hyphen, an underscore, a colon)
 * with letters on both sides reads as a blank to the reveal, so the token comes part by part; the text on screen is
 * the source's own, this string only says where a part ends.
 */
function breakTokens(chars: string[], from: number, to: number): string {
  let run = 0;
  let s = '';
  for (let i = from; i < to; i++) {
    const ch = chars[i];
    if (ch <= ' ') {
      run = 0;
      s += ch;
      continue;
    }
    run++;
    if (run > TOKEN_PART && !isWord(ch) && i + 2 < chars.length && isWord(chars[i + 1]) && isWord(chars[i + 2]) && i > 0 && isWord(chars[i - 1])) {
      s += ' ';
      run = 0;
    } else s += ch;
  }
  return s;
}

/**
 * A table's row being written, with the cell under way closed (pure): smooth.ts `steadyTail` shows a row a whole cell
 * at a time, so a cell of 26 characters was 100 to 230 ms with nothing new on the phone. Closed where the reveal
 * stands, the cell's words come one by one like any other words. Only for a row after another pipe row, with words in
 * its last cell and no mark left open in it; anything else is returned as it is. `code`: the cut stands inside a
 * fenced block (`inFence`), where a line that begins with a pipe is code and gets nothing added (review r10 N1).
 */
export function openCell(text: string, code = false): string {
  if (code) return text;
  const cut = text.lastIndexOf('\n') + 1;
  const tail = text.slice(cut);
  if (!tail.trimStart().startsWith('|') || cut < 2) return text;
  const prev = text.slice(text.lastIndexOf('\n', cut - 2) + 1, cut - 1);
  if (!prev.trimStart().startsWith('|')) return text;
  const cell = tail.slice(tail.lastIndexOf('|') + 1);
  if (!cell.trim()) return text;
  // cook r11: a code span or stars left open in the cell are closed for the moment, so its words come one by one as
  // any others ("`missing_token` | 401" waited for the span's close and then came as 22 characters at once)
  const ticks = (cell.split('`').length - 1) % 2 === 1;
  const plain = (ticks ? cell + '`' : cell).replace(/`[^`]*`/g, '');
  const stars = (plain.split('**').length - 1) % 2 === 1;
  if (ticks && /`\s*$/.test(cell)) return text;
  if (stars && /\*\*\s*$/.test(cell)) return text;
  return text + (ticks ? '`' : '') + (stars ? '**' : '') + ' |';
}

/**
 * cook r11, part two: a table shows its head first. Its head and first row came in one write once the row's first
 * cell had words (`openCell`): 89 px at once, more than the follow can take before the frame is painted. While the
 * first body row has no more than `HEAD_FIRST` characters of words (two or three of the reveal's writes), the table
 * stands with its head alone; the row follows a write or two later. Anything else is returned as it is (pure).
 */
export const HEAD_FIRST = 16;
export function headFirst(text: string, code = false): string {
  if (code) return text;
  const cut = text.lastIndexOf('\n') + 1;
  const tail = text.slice(cut);
  if (!tail.trimStart().startsWith('|') || cut < 2) return text;
  // the two lines before: the head and its divider, and nothing of the table before them
  const d0 = text.lastIndexOf('\n', cut - 2) + 1;
  const divider = text.slice(d0, cut - 1);
  if (!/^\s*\|?\s*:?-{3,}/.test(divider) || d0 < 2) return text;
  const h0 = text.lastIndexOf('\n', d0 - 2) + 1;
  if (!text.slice(h0, d0 - 1).trimStart().startsWith('|')) return text;
  if (h0 >= 2 && text.slice(text.lastIndexOf('\n', h0 - 2) + 1, h0 - 1).trimStart().startsWith('|')) return text;
  const words = tail.replace(/[|`*\s]/g, '').length;
  return words <= HEAD_FIRST ? text.slice(0, cut) : text;
}
