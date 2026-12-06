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
 * line and by the lines before), except for the source's last few characters, which the next arrival may class
 * anew; the reveal runs behind the arrival, so it never sees that.
 */
export interface PaceText {
  /** The characters that show, in order (a line break that ends a line with words is one of them). */
  text: string;
  /** For each character of `text`, the index in the source right after it. */
  at: number[];
  /** The source's length this was made for. */
  size: number;
}

/** The source cut that shows `n` characters of `p.text`: up to right before the next one that shows (all of it once every one shows). */
export function cutAt(p: PaceText, n: number): number {
  if (n >= p.at.length) return p.size;
  return n <= 0 ? (p.at.length ? p.at[0] - 1 : p.size) : p.at[n] - 1;
}

/** The same cut, less the marks that OPEN right before the next character (a backtick, stars, a link's bracket): cut after them they stood as bare signs for a frame. */
export function cutBefore(src: string, p: PaceText, n: number): number {
  let c = cutAt(p, n);
  if (c >= p.size) return c;
  while (c > 0 && (src[c - 1] === '`' || src[c - 1] === '*' || src[c - 1] === '[')) c--;
  return c;
}

const SPACE = 32;
const TAB = 9;
const NL = 10;
const CR = 13;
const isBlank = (c: number) => c === SPACE || c === TAB;

/** The projection of a Markdown source (pure; see the head of this file). */
export function paceText(src: string): PaceText {
  const out: string[] = [];
  const at: number[] = [];
  let fence = false;
  // whether the line before began with a pipe (a table under way: its next rows are body rows)
  let prevPipe = false;
  let i = 0;
  const n = src.length;
  while (i < n) {
    let end = src.indexOf('\n', i);
    const whole = end >= 0;
    if (!whole) end = n;
    // the line's first character that is not indent
    let s = i;
    while (s < end && isBlank(src.charCodeAt(s))) s++;
    const first = s < end ? src[s] : '';
    const isFence = first === '`' && src.startsWith('```', s);
    let seen = 0;
    const show = (k: number) => {
      out.push(src[k]);
      at.push(k + 1);
      seen++;
    };
    if (isFence) {
      // a fence line shows nothing of itself (its language is a label the block draws)
      fence = !fence;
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
  }
  return { text: breakTokens(out), at, size: n };
}

/** A run of this many characters since its last break may break at a sign inside it. */
const TOKEN_PART = 4;
const isWord = (ch: string) => (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9');

/**
 * The pacing text with long tokens in parts: the reveal shows whole words, and a word of 20 characters
 * ("sessions.validate(token).", a path) is 80 ms with nothing new at an agent's pace. A sign inside a token (a dot, a
 * slash, a bracket, a hyphen, an underscore, a colon) with letters on both sides reads as a blank to the reveal, so
 * the token comes part by part; the text on screen is the source's own, this string only says where a part ends.
 */
function breakTokens(chars: string[]): string {
  let run = 0;
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (ch <= ' ') {
      run = 0;
      continue;
    }
    run++;
    if (run > TOKEN_PART && !isWord(ch) && i + 2 < chars.length && isWord(chars[i + 1]) && isWord(chars[i + 2]) && i > 0 && isWord(chars[i - 1])) {
      chars[i] = ' ';
      run = 0;
    }
  }
  return chars.join('');
}

/**
 * A table's row being written, with the cell under way closed (pure): smooth.ts `steadyTail` shows a row a whole cell
 * at a time, so a cell of 26 characters was 100 to 230 ms with nothing new on the phone. Closed where the reveal
 * stands, the cell's words come one by one like any other words. Only for a row after another pipe row, with words in
 * its last cell and no mark left open in it; anything else is returned as it is.
 */
export function openCell(text: string): string {
  const cut = text.lastIndexOf('\n') + 1;
  const tail = text.slice(cut);
  if (!tail.trimStart().startsWith('|') || cut < 2) return text;
  const prev = text.slice(text.lastIndexOf('\n', cut - 2) + 1, cut - 1);
  if (!prev.trimStart().startsWith('|')) return text;
  const cell = tail.slice(tail.lastIndexOf('|') + 1);
  if (!cell.trim()) return text;
  // (a backtick or star left open would show as a bare sign: the cell waits for its close as before)
  if ((cell.split('`').length - 1) % 2 || (cell.split('**').length - 1) % 2) return text;
  return text + ' |';
}
