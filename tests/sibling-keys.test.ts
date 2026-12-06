import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { pickPreviews } from '../src/features/rail/browser-store';

// Two siblings with one key: React keeps one of them by that key and may leave the other's old node in the
// page on every update. It shipped once in the phone's chat head (word and clock keyed alike: "S \ F \ F",
// every old word left standing while a turn ran, fixed in c976c27).

function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = path.join(dir, f);
    if (f === 'node_modules' || f === 'android' || f === 'dist') return [];
    return statSync(p).isDirectory() ? tsxFiles(p) : f.endsWith('.tsx') ? [p] : [];
  });
}

/** A key attribute's expression as written, or null when the element has none. */
function keyOf(el: ts.JsxElement | ts.JsxSelfClosingElement, sf: ts.SourceFile): string | null {
  const attrs = ts.isJsxElement(el) ? el.openingElement.attributes : el.attributes;
  for (const a of attrs.properties) {
    if (!ts.isJsxAttribute(a) || a.name.getText(sf) !== 'key' || !a.initializer) continue;
    const text = ts.isJsxExpression(a.initializer) ? (a.initializer.expression?.getText(sf) ?? '') : a.initializer.getText(sf);
    return text.replace(/^'(.*)'$/, '"$1"').replace(/\s+/g, ' ');
  }
  return null;
}

/** The keys one child position may hold: an element, or either side of `&&`, `||`, `??` and `?:`. */
function slot(node: ts.Node | undefined, sf: ts.SourceFile): { key: string; at: number }[] {
  if (!node) return [];
  if (ts.isParenthesizedExpression(node) || ts.isJsxExpression(node)) return slot(node.expression, sf);
  if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
    const key = keyOf(node, sf);
    return key === null ? [] : [{ key, at: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1 }];
  }
  if (ts.isBinaryExpression(node) && [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(node.operatorToken.kind))
    return [...slot(node.left, sf), ...slot(node.right, sf)];
  if (ts.isConditionalExpression(node)) return [...slot(node.whenTrue, sf), ...slot(node.whenFalse, sf)];
  return [];
}

/**
 * Siblings that share a key expression: children of one element or fragment, or items of one array
 * literal. Alternatives of one position (the two sides of a `?:`) never stand together and may share.
 */
function sameKeySiblings(source: string, file = 'x.tsx'): string[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const check = (children: readonly ts.Node[]) => {
    const slots = children.map((c) => slot(c, sf)).filter((s) => s.length);
    for (let i = 0; i < slots.length; i++)
      for (let j = i + 1; j < slots.length; j++)
        for (const a of slots[i]) for (const b of slots[j]) if (a.key === b.key) found.push(`${file}:${a.at}/${b.at} key={${a.key}}`);
  };
  const visit = (node: ts.Node) => {
    if (ts.isJsxElement(node) || ts.isJsxFragment(node)) check(node.children);
    if (ts.isArrayLiteralExpression(node)) check(node.elements);
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

describe('sibling keys', () => {
  it('finds the shape that shipped (two spans of one fragment keyed alike)', () => {
    const shipped = `function WorkWords({ w }) {
      return (
        <>
          <span key={w.line || 'Working'} className="chat-work-text">{w.line || 'Working'}</span>
          {now >= 1000 && <span key={w.line || 'Working'} className="chat-work-meta num">{clock}</span>}
        </>
      );
    }`;
    expect(sameKeySiblings(shipped)).toHaveLength(1);
    // The fix (c976c27): each its own key.
    expect(sameKeySiblings(shipped.replace("key={w.line || 'Working'} className=\"chat-work-text\"", 'key={`w:${w.line}`}'))).toEqual([]);
    // Alternatives of one place may share a key; two places may not.
    expect(sameKeySiblings('const a = <div>{x ? <A key="k" /> : <B key="k" />}</div>;')).toEqual([]);
    expect(sameKeySiblings('const a = <div><A key="k" />{x && <B key="k" />}</div>;')).toHaveLength(1);
    expect(sameKeySiblings('const a = [<A key="k" />, <B key="k" />];')).toHaveLength(1);
  });

  it('no two siblings share a key expression, on the desktop or the phone', () => {
    const root = path.resolve(__dirname, '..');
    const files = [...tsxFiles(path.join(root, 'src')), ...tsxFiles(path.join(root, 'mobile', 'src'))];
    expect(files.length).toBeGreaterThan(100);
    const found = files.flatMap((f) => sameKeySiblings(readFileSync(f, 'utf8'), path.relative(root, f)));
    expect(found).toEqual([]);
  });

  it('lists of words an agent or a person wrote are keyed by place too', () => {
    // Option labels (Codex's requestUserInput is not deduplicated, a missing label is ''), the person's picks
    // (their own words may repeat a picked option), git's push addresses, Codex's setup warnings.
    const read = (f: string) => readFileSync(path.resolve(__dirname, '..', f), 'utf8');
    for (const f of ['src/features/prompts/QuestionCard.tsx', 'src/features/triage/TriageCard.tsx']) expect(read(f)).not.toMatch(/key=\{o\.label\}/);
    expect(read('src/features/timeline/ToolDetails.tsx')).not.toMatch(/className="qa-chip" key=\{a\}/);
    expect(read('src/features/rail/PullRequest.tsx')).not.toMatch(/<li key=\{u\}>/);
    expect(read('src/features/settings/Agents.tsx')).not.toMatch(/key=\{w\.text\}/);
  });
});

describe('pickPreviews', () => {
  const at = (url: string, label: string, ts: number, order = 0) => ({ t: { url, label }, ts, order });

  it('lists one address once, whoever named it', () => {
    // An answer named the page with its path; a run in the Terminal tab announced the same address by its host.
    const out = pickPreviews([at('http://localhost:5173/app/', 'localhost:5173/app', 20), at('http://localhost:5173/app/', 'localhost:5173', 10, 1)], 4);
    expect(out).toEqual([{ url: 'http://localhost:5173/app/', label: 'localhost:5173/app' }]);
  });

  it('keeps one per label, newest first, within the limit', () => {
    const out = pickPreviews(
      [at('http://127.0.0.1:3000/', 'localhost:3000', 5), at('http://localhost:3000/', 'localhost:3000', 9, 1), at('http://localhost:4000/', 'localhost:4000', 7, 2), at('http://localhost:5000/', 'localhost:5000', 1, 3)],
      2,
    );
    expect(out.map((t) => t.url)).toEqual(['http://localhost:3000/', 'http://localhost:4000/']);
    expect(new Set(out.map((t) => t.url)).size).toBe(out.length);
  });
});
