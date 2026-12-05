/**
 * Code in an answer, read at a glance (2.34): the desktop's quiet syntax palette at hand size. The desktop
 * colours code with a real grammar in a worker (src/lib/shiki.ts); a phone has neither the bytes nor the
 * battery for that, and an answer's code is short. This is one pass over the text with one expression per
 * family of languages: comments, strings, numbers, keywords, names that are called, types, punctuation.
 * Structure by brightness, hue a faint tint at most (chat.css `.t-*`, the desktop's `--syn-*`).
 *
 * It only wraps runs in spans: the text of the block stays exactly the code (Copy reads it), a language
 * it does not know and a block too long to be worth it stay plain, and anything it gets wrong is a tone
 * off, never a letter. Pure: text in, HTML out.
 */

type Family = 'c' | 'rust' | 'py' | 'sh' | 'json' | 'conf' | 'sql';

const FAMILY: Record<string, Family> = {
  js: 'c', jsx: 'c', mjs: 'c', cjs: 'c', javascript: 'c', ts: 'c', tsx: 'c', typescript: 'c', go: 'c', golang: 'c', java: 'c', kotlin: 'c', kt: 'c',
  swift: 'c', c: 'c', h: 'c', cpp: 'c', 'c++': 'c', cc: 'c', cs: 'c', csharp: 'c', 'c#': 'c', php: 'c', dart: 'c', scala: 'c',
  rust: 'rust', rs: 'rust',
  py: 'py', python: 'py', python3: 'py', rb: 'py', ruby: 'py',
  sh: 'sh', bash: 'sh', zsh: 'sh', shell: 'sh', fish: 'sh', dockerfile: 'sh', make: 'sh', makefile: 'sh',
  json: 'json', jsonc: 'json', json5: 'json',
  yaml: 'conf', yml: 'conf', toml: 'conf', ini: 'conf', env: 'conf',
  sql: 'sql', psql: 'sql', mysql: 'sql', sqlite: 'sql',
};

const words = (s: string) => new Set(s.split(' '));
const KEYWORDS: Record<Family, Set<string>> = {
  c: words(
    'abstract as async await break case catch class const continue debugger declare default defer delete do else enum export extends final finally for from func function get go if implements import in instanceof interface is let namespace new of override package private protected public readonly return satisfies set static struct super switch this throw try type typeof var void while with yield fun val when guard range select chan map int string bool float double char long short unsigned signed sizeof using template typename virtual',
  ),
  rust: words('as async await break const continue crate dyn else enum extern fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait type unsafe use where while'),
  py: words(
    'and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield begin end do unless module require then elsif ensure rescue',
  ),
  sh: words('if then else elif fi for in do done while until case esac function return export local readonly set unset source alias exit FROM RUN CMD COPY ADD ENV ARG WORKDIR EXPOSE ENTRYPOINT'),
  json: words(''),
  conf: words(''),
  sql: words(
    'select from where and or not null is in as on join left right inner outer full cross group by order having limit offset insert into values update set delete create table index view alter add drop primary key foreign references unique default constraint begin commit rollback with union all distinct case when then else end exists between like asc desc returning',
  ),
};
const CONSTS = words('true false null undefined nil None True False NaN Infinity');

// Each family: comment | string | number | word | punctuation, tried in that order at every place.
const NUM = String.raw`\b(?:0[xXbBoO][\da-fA-F_]+|\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?)[a-zA-Z]*\b`;
const WORD = String.raw`[A-Za-z_$][\w$]*`;
const PUNCT = String.raw`[{}()[\];,.<>=+\-*/%!&|^~?:@]+`;
const DQ = String.raw`"(?:\\.|[^"\\\n])*"?`;
const SQ = String.raw`'(?:\\.|[^'\\\n])*'?`;
const make = (comment: string, string: string) => new RegExp(`(${comment})|(${string})|(${NUM})|(${WORD})|(${PUNCT})`, 'g');
const RE: Record<Family, RegExp> = {
  c: make(String.raw`\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)`, `${DQ}|${SQ}|` + '`(?:\\\\[\\s\\S]|[^`\\\\])*`?'),
  // (a lifetime, 'a, is no string: only a closed character)
  rust: make(String.raw`\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)`, String.raw`${DQ}|'(?:\\.|[^'\\\n])'`),
  py: make(String.raw`#[^\n]*`, String.raw`"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)|${DQ}|${SQ}`),
  // (a hash begins a comment only at a line's start or after a space: `$#`, `${x#y}` and a URL's fragment are none)
  sh: make(String.raw`(?<=^|\s)#[^\n]*`, `${DQ}|'[^'\n]*'?`),
  json: make(String.raw`\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)`, DQ),
  conf: make(String.raw`(?<=^|\s)#[^\n]*`, `${DQ}|'[^'\n]*'?`),
  sql: make(String.raw`--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)`, String.raw`'(?:''|[^'])*'?`),
};

/** A block longer than this stays plain (an answer's code is short; a pasted file is not worth the pass). */
export const TINT_MAX = 24_000;

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const span = (c: string, s: string) => `<span class="${c}">${esc(s)}</span>`;

/** Whether `lang` (a fence's first word, lower case) is one this pass reads. */
export const tints = (lang: string) => Object.prototype.hasOwnProperty.call(FAMILY, lang);

/** `code` as escaped HTML with its runs toned; plain escaped text for a language it does not know. */
export function tintCode(code: string, lang: string): string {
  if (!tints(lang) || code.length > TINT_MAX) return esc(code);
  const family = FAMILY[lang];
  const re = RE[family];
  const keys = KEYWORDS[family];
  re.lastIndex = 0;
  let out = '';
  let at = 0;
  for (let m = re.exec(code); m; m = re.exec(code)) {
    if (m.index > at) out += esc(code.slice(at, m.index));
    at = m.index + m[0].length;
    const text = m[0];
    if (m[1] !== undefined) out += span('t-c', text);
    else if (m[2] !== undefined) {
      // A JSON string before a colon is a name, not a value: it keeps the code's own ink.
      out += family === 'json' && /^\s*:/.test(code.slice(at, at + 8)) ? esc(text) : span('t-s', text);
    } else if (family === 'sh' && (m[3] !== undefined || m[5] !== undefined)) {
      // A shell's words run through dots, slashes and colons (a path, a URL, a flag): left whole, in one ink.
      out += esc(text);
    } else if (m[3] !== undefined) out += span('t-n', text);
    else if (m[4] !== undefined) {
      // (after a dot a word is a member, whatever it is called: `sessions.get(id)`, `x.type`)
      if (code[m.index - 1] !== '.' && keys.has(family === 'sql' ? text.toLowerCase() : text)) out += span('t-k', text);
      else if (CONSTS.has(text)) out += span('t-n', text);
      else if (family === 'sh' && (text[0] === '$' || code[m.index - 1] === '$' || code[m.index - 1] === '{')) out += span('t-n', text);
      else if (family !== 'sh' && family !== 'conf' && code[at] === '(') out += span('t-f', text);
      else if (family !== 'sh' && family !== 'conf' && family !== 'sql' && /^[A-Z][A-Za-z\d]*[a-z][A-Za-z\d]*$/.test(text)) out += span('t-t', text);
      else out += esc(text);
    } else out += span('t-p', text);
    // (an empty match cannot happen: every branch takes at least one character)
  }
  if (at < code.length) out += esc(code.slice(at));
  return out;
}
