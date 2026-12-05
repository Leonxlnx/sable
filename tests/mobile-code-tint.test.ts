/**
 * Phone 2.34: code in an answer is toned in one pass (mobile/src/lib/code-tint.ts). The text of a block
 * is never changed, an unknown language stays plain, and what is toned is what the names say.
 */
import { describe, expect, it, vi } from 'vitest';
import { TINT_MAX, tintCode, tints } from '../mobile/src/lib/code-tint';

vi.mock('@m/ui/icon-data', async () => await import('../mobile/src/ui/icon-data'));
const MD = '../mobile/src/lib/md';
const { renderMarkdown } = (await import(/* @vite-ignore */ MD)) as { renderMarkdown: (t: string, streaming?: boolean) => string };

const plain = (html: string) =>
  html
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');
const tone = (html: string, cls: string) => [...html.matchAll(new RegExp(`<span class="${cls}">([^<]*)</span>`, 'g'))].map((m) => plain(m[1]));

const TS = `// evict on lookup
validate(id: string): SessionCheck {
  const session = this.sessions.get(id);
  if (!session) return { ok: false, reason: 'missing' };
  return { ok: true, ttl: 30_000, tag: \`a\${1}<b>\` };
}`;

describe('the text is the code', () => {
  for (const [lang, code] of [
    ['ts', TS],
    ['bash', `# log in\ncurl -si -c jar.txt -H 'content-type: application/json' "$HOST/auth#frag" | jq .\necho \${x#y} $#`],
    ['json', `{\n  "ok": true,\n  "user": { "id": "u_1", "n": -1.5e3 },\n  "tags": ["a", null]\n}`],
    ['python', `@task(10)\ndef me(self):\n    """doc "quoted" here"""\n    self.client.get("/me")  # trailing\n    return None`],
    ['rust', `fn first<'a>(x: &'a str, y: &'a str) -> &'a str { let c = 'x'; x }`],
    ['sql', `SELECT id, 'it''s' FROM orders -- newest\nWHERE total > 10;`],
    ['yaml', `name: relay # the api\nport: 3000\npath: "a#b"`],
    ['html', `<a href="x">&amp;</a>`],
  ] as const) {
    it(`${lang}: nothing added, nothing lost, nothing unescaped`, () => {
      const html = tintCode(code, lang);
      expect(plain(html)).toBe(code);
      expect(html.replace(/<span class="t-[a-z]">|<\/span>/g, '')).not.toMatch(/[<>]/);
    });
  }
  it('an unterminated string or comment at the end of a streaming block is still the code', () => {
    for (const cut of [10, 37, 71, 120, 150]) expect(plain(tintCode(TS.slice(0, cut), 'ts'))).toBe(TS.slice(0, cut));
    expect(plain(tintCode('x = """open', 'py'))).toBe('x = """open');
    expect(plain(tintCode('/* open', 'ts'))).toBe('/* open');
  });
});

describe('what is toned', () => {
  const html = tintCode(TS, 'ts');
  it('comments, strings, numbers and constants', () => {
    expect(tone(html, 't-c')).toEqual(['// evict on lookup']);
    expect(tone(html, 't-s')).toEqual(["'missing'", '`a${1}<b>`']);
    expect(tone(html, 't-n')).toEqual(['false', 'true', '30_000']);
  });
  it('keywords, names that are called, types', () => {
    expect(tone(html, 't-k')).toEqual(['string', 'const', 'this', 'if', 'return', 'return']);
    expect(tone(html, 't-f')).toEqual(['validate', 'get']);
    expect(tone(html, 't-t')).toEqual(['SessionCheck']);
  });
  it('a JSON name keeps the code\'s ink, a value is a string', () => {
    const j = tintCode('{ "id": "u_1", "on": true }', 'json');
    expect(tone(j, 't-s')).toEqual(['"u_1"']);
    expect(tone(j, 't-n')).toEqual(['true']);
  });
  it('a shell\'s hash is a comment only at a line\'s start or after a space; a variable is a constant', () => {
    const s = tintCode('# one\ncurl "$HOST/a#b" $HOME/x#y # two', 'bash');
    expect(tone(s, 't-c')).toEqual(['# one', '# two']);
    expect(tone(s, 't-n')).toEqual(['$HOME']);
  });
  it('a Rust lifetime is no string', () => {
    expect(tone(tintCode(`fn f<'a>(x: &'a str) { let c = 'x'; }`, 'rust'), 't-s')).toEqual(["'x'"]);
  });
  it('SQL keywords in either case', () => {
    expect(tone(tintCode('SELECT a from t', 'sql'), 't-k')).toEqual(['SELECT', 'from']);
  });
});

describe('what stays plain', () => {
  it('a language it does not know, and a block too long to be worth the pass', () => {
    expect(tints('ts')).toBe(true);
    expect(tints('html')).toBe(false);
    expect(tints('constructor')).toBe(false);
    expect(tintCode('const a = 1;', 'html')).toBe('const a = 1;');
    const long = 'const a = 1;\n'.repeat(Math.ceil(TINT_MAX / 13) + 1);
    expect(tintCode(long, 'ts')).not.toContain('<span');
  });
  it('a block with no language, and a diff (which has its own colours)', () => {
    expect(renderMarkdown('```\nconst a = 1;\n```')).toContain('<code>const a = 1;</code>');
    const d = renderMarkdown('```diff\n- const a = 1;\n+ const a = 2;\n```');
    expect(d).toContain('dl-add');
    expect(d).not.toContain('t-k');
  });
  it('a fenced block in an answer is toned, and its text is what Copy reads', () => {
    const html = renderMarkdown('```ts\nconst a = "x";\n```');
    expect(html).toContain('<span class="t-k">const</span>');
    expect(plain(/<code>([\s\S]*?)<\/code>/.exec(html)![1])).toBe('const a = "x";');
  });
});

describe('a shell line', () => {
  it('a path, a URL and a flag stay whole in one ink', () => {
    const s = tintCode('curl -s -b jar.txt http://localhost:3000/me | jq .', 'bash');
    expect(s).not.toContain('t-p');
    expect(tone(s, 't-n')).toEqual([]);
  });
});
