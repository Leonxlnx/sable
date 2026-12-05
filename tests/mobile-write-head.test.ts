/**
 * Phone 2.34: the write head of a streaming answer stands at its newest words (mobile/src/lib/write-head.ts).
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { writeHead } from '../mobile/src/lib/write-head';

/** A tree of the few things the walk reads: `tag(...kids)`, a string is a text node. */
type N = { tagName?: string; nodeType: number; textContent: string; kids: N[]; cls: string[]; lastChild: N | null; previousSibling: N | null; lastElementChild: N | null; classList: { contains: (c: string) => boolean } };
function el(tag: string, ...kids: (N | string)[]): N {
  const [name, ...cls] = tag.split('.');
  const nodes = kids.map((k) => (typeof k === 'string' ? ({ nodeType: 3, textContent: k, kids: [], cls: [], lastChild: null, previousSibling: null, lastElementChild: null, classList: { contains: () => false } } as N) : k));
  nodes.forEach((n, i) => (n.previousSibling = nodes[i - 1] ?? null));
  const els = nodes.filter((n) => n.nodeType === 1);
  return { tagName: name.toUpperCase(), nodeType: 1, textContent: nodes.map((n) => n.textContent).join(''), kids: nodes, cls, lastChild: nodes.at(-1) ?? null, previousSibling: null, lastElementChild: els.at(-1) ?? null, classList: { contains: (c) => cls.includes(c) } };
}
const head = (root: N) => writeHead(root as unknown as Element) as unknown as N | null;

describe('the write head', () => {
  it('a paragraph: at its end, also when it ends in a mark or a chip', () => {
    const p = el('p', 'uses ', el('strong', 'opaque'));
    expect(head(el('div', el('h2', 'Title'), p))).toBe(p);
  });
  it('a list: in its last item, however deep, never after the list', () => {
    const deep = el('li', 'Owns the TTL');
    const root = el('div', el('p', 'x'), el('ul', el('li', el('code', 'SessionStore'), '\n', el('ul', el('li', 'Holds'), '\n', deep), '\n'), '\n'));
    expect(head(root)).toBe(deep);
  });
  it('a loose list item and a quote: in their last paragraph', () => {
    const p = el('p', 'second');
    expect(head(el('div', el('ol', el('li', el('p', 'first'), p))))).toBe(p);
    const q = el('p', 'quoted');
    expect(head(el('div', el('blockquote', q)))).toBe(q);
  });
  it('words after a nested block belong to the item itself', () => {
    const li = el('li', el('ul', el('li', 'inner')), 'and then');
    expect(head(el('div', el('ul', li)))).toBe(li);
  });
  it('no head in code, a table or a widget\'s place, or with nothing written', () => {
    expect(head(el('div', el('p', 'x'), el('div.md-code', el('pre', 'a'))))).toBeNull();
    expect(head(el('div', el('div.md-table', el('table'))))).toBeNull();
    expect(head(el('div', el('div.md-widget')))).toBeNull();
    expect(head(el('div'))).toBeNull();
  });
  it('the mark is the one the style draws, and it moves with every write', () => {
    const root = path.join(__dirname, '..', 'mobile', 'src');
    expect(readFileSync(path.join(root, 'styles/chat.css'), 'utf8')).toContain('.md[data-streaming] [data-head]::after {');
    const tl = readFileSync(path.join(root, 'screens/Timeline.tsx'), 'utf8');
    expect(tl).toContain("head.current?.removeAttribute('data-head');");
    expect(tl).toContain('head.current = writeHead(el);');
  });
});

describe('the live line while the agent writes', () => {
  it('is out of sight whatever animates its opacity', () => {
    const css = readFileSync(path.join(__dirname, '..', 'mobile', 'src', 'styles/chat.css'), 'utf8').replace(/\r\n/g, '\n');
    const rule = /\.work\[data-quiet\] \{[^}]*\}/.exec(css)![0];
    expect(rule).toContain('opacity: 0;');
    expect(rule).toContain('visibility: hidden;');
  });
});
