import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { holderRef, markHolder } from '../src/lib/holder-mark';
import { KEY_HOLDERS, KEYS_ATTR, keyHolders, startKeysWithin } from '../src/lib/keys-within';

// Chrome keeps ONE invalidation set for every :has() that stands before a combinator (the union of
// all their right-hand parts) and applies it to the whole subtree of each element such a rule anchors
// on, on nearly every change of the page. Measured in the packaged app (scratch/n25, warm changes of
// chat): 36 such selectors made 60% of the style time; with them gone it fell from ~2,400 ms to
// ~1,000 ms over six switches. A :has() in the subject (`.x:has(…)` styling `.x`) restyles only its
// anchor and stays allowed. Holders say what is inside them with an attribute instead
// (lib/holder-mark.ts, lib/keys-within.ts).

function cssFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = path.join(dir, f);
    return statSync(p).isDirectory() ? cssFiles(p) : f.endsWith('.css') ? [p] : [];
  });
}

/** Top-level parts of a selector list (commas outside parentheses). */
function split(sel: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const c of sel) {
    if (c === '(') depth++;
    if (c === ')') depth--;
    if (c === ',' && !depth) {
      out.push(cur.trim());
      cur = '';
    } else cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** Compounds of one complex selector at the top level (combinators outside parentheses). */
function compounds(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const c of s.trim()) {
    if (c === '(') depth++;
    if (c === ')') depth--;
    if (!depth && (c === ' ' || c === '>' || c === '+' || c === '~')) {
      if (cur.trim()) out.push(cur.trim());
      cur = '';
    } else cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** The argument lists of the compound's own :is(), :where() and :not() (never what a :has() holds). */
function inner(compound: string): string[] {
  const lists: string[] = [];
  for (let i = 0; i < compound.length; i++) {
    const m = /^:(is|where|not|has)\(/.exec(compound.slice(i));
    if (!m) continue;
    const start = i + m[0].length;
    let depth = 1;
    let j = start;
    for (; j < compound.length && depth; j++) {
      if (compound[j] === '(') depth++;
      if (compound[j] === ')') depth--;
    }
    if (m[1] !== 'has') lists.push(compound.slice(start, j - 1));
    i = j - 1;
  }
  return lists;
}

/** Whether a selector has a :has() before a combinator, at the top level or inside :is()/:where()/:not(). */
function hasBeforeCombinator(sel: string): boolean {
  return split(sel).some((s) => {
    const parts = compounds(s);
    if (parts.slice(0, -1).some((c) => c.includes(':has('))) return true;
    return parts.some((c) => inner(c).some(hasBeforeCombinator));
  });
}

/** Every style rule's selector, with the selectors of the rules it is nested in. */
function rules(css: string): { sel: string; outer: string[] }[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const out: { sel: string; outer: string[] }[] = [];
  const stack: string[] = [];
  let buf = '';
  for (const c of text) {
    if (c === '{') {
      const head = buf.trim().replace(/\s+/g, ' ');
      buf = '';
      stack.push(head);
      if (head && !head.startsWith('@') && !/^(from|to|\d)/.test(head)) out.push({ sel: head, outer: stack.slice(0, -1).filter((h) => !h.startsWith('@')) });
    } else if (c === '}') {
      stack.pop();
      buf = '';
    } else if (c === ';') buf = '';
    else buf += c;
  }
  return out;
}

const files = cssFiles('src');

describe('a :has() only ever styles its own anchor', () => {
  it('reads the stylesheets', () => {
    expect(files.length).toBeGreaterThan(30);
    expect(files.some((f) => f.endsWith(path.join('styles', 'ui.css')))).toBe(true);
  });

  it('finds the shapes it forbids', () => {
    expect(hasBeforeCombinator('body:has(.onb) .wc-sep')).toBe(true);
    expect(hasBeforeCombinator('.a:has(+ .b) + .b')).toBe(true);
    expect(hasBeforeCombinator(':is(.r:has(:focus-visible) > .acts, .x)')).toBe(true);
    expect(hasBeforeCombinator('.x, .srow:has(:focus-visible) .srow-acts')).toBe(true);
    expect(hasBeforeCombinator('.srow:has(:focus-visible)')).toBe(false);
    expect(hasBeforeCombinator('.tg > .tl-item:has(> .agent.check)')).toBe(false);
    expect(hasBeforeCombinator('.x:has(.a .b)::after')).toBe(false);
    expect(hasBeforeCombinator(':is(.composer, .cmp-card):is(:focus-within, :has([aria-expanded="true"]))')).toBe(false);
  });

  it('has no :has() before a combinator in any stylesheet', () => {
    const bad: string[] = [];
    for (const f of files) {
      for (const r of rules(readFileSync(f, 'utf8'))) {
        if (hasBeforeCombinator(r.sel)) bad.push(`${f}: ${r.sel}`);
        // Nested in a rule with :has(): `&` there names the anchor, so a combinator after it is the same thing.
        else if (r.outer.some((o) => o.includes(':has(')) && compounds(r.sel.replace(/^&/, '')).length > 1) bad.push(`${f}: ${r.outer.join(' { ')} { ${r.sel}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('keeps the holders the stylesheet names by data-keys and data-* marks', () => {
    const all = files.map((f) => readFileSync(f, 'utf8')).join('\n');
    for (const [holder] of KEY_HOLDERS) expect(all).toMatch(new RegExp(`\\${holder}(:not\\([^)]*\\))?\\[data-keys\\]`));
    for (const sel of ['html[data-onb] .wc-sep', '.app[data-rail] .topbar', '.stage-body[data-home] .tl::before', '.session[data-find] .tl-content', '.topbar-crumb[data-lane]', '[data-gw-wait]']) expect(all).toContain(sel);
  });
});

// ── the marks ──

class FakeEl {
  attrs = new Map<string, string>();
  constructor(
    public classes: string[],
    public parentElement: FakeEl | null = null,
  ) {}
  matches(sel: string) {
    return sel.split(',').some((one) => one.trim().split('.').filter(Boolean).every((c) => this.classes.includes(c)));
  }
  setAttribute(k: string, v: string) {
    this.attrs.set(k, v);
  }
  removeAttribute(k: string) {
    this.attrs.delete(k);
  }
  hasAttribute(k: string) {
    return this.attrs.has(k);
  }
}

describe('keyHolders: holders around the focused element, as :has(:focus-visible) found them', () => {
  const list = new FakeEl(['side-list']);
  const row = new FakeEl(['srow'], list);
  const inside = new FakeEl(['srow-in'], row);
  const btn = new FakeEl(['srow-main'], inside);
  const card = new FakeEl(['fcard']);
  const foot = new FakeEl(['fcard-foot'], card);
  const open = new FakeEl(['fcard-open'], foot);
  const act = new FakeEl(['fcard-act'], card);
  const el = (x: FakeEl) => x as unknown as Element;

  it('marks every holder round a focus-visible element, never the element itself', () => {
    expect(keyHolders(el(btn), true)).toEqual([row]);
    expect(keyHolders(el(row), true)).toEqual([]);
  });

  it('marks nothing for a focus the keys did not bring, or no focus', () => {
    expect(keyHolders(el(btn), false)).toEqual([]);
    expect(keyHolders(null, true)).toEqual([]);
  });

  it('a file card counts only its open button', () => {
    expect(keyHolders(el(open), true)).toEqual([card]);
    expect(keyHolders(el(act), true)).toEqual([]);
  });
});

describe('markHolder and holderRef', () => {
  it('counts per holder and attribute: two marks never clear each other', () => {
    const h = new FakeEl(['tl-item']);
    const a = markHolder(h as unknown as Element, 'data-gw-wait');
    const b = markHolder(h as unknown as Element, 'data-gw-wait');
    expect(h.hasAttribute('data-gw-wait')).toBe(true);
    a();
    a();
    expect(h.hasAttribute('data-gw-wait')).toBe(true);
    b();
    expect(h.hasAttribute('data-gw-wait')).toBe(false);
    expect(() => markHolder(null, 'data-x')()).not.toThrow();
  });

  it('a ref marks while its element is attached, with a cleanup or with null', () => {
    const session = new FakeEl(['session']);
    const bar = new FakeEl(['cfind'], session);
    const ref = holderRef((e) => e.parentElement, 'data-find');
    const cleanup = ref(bar as unknown as Element);
    expect(session.hasAttribute('data-find')).toBe(true);
    cleanup?.();
    expect(session.hasAttribute('data-find')).toBe(false);
    ref(bar as unknown as Element);
    expect(session.hasAttribute('data-find')).toBe(true);
    ref(null);
    expect(session.hasAttribute('data-find')).toBe(false);
  });
});

describe('startKeysWithin: the mark follows the focus, also when its element is removed', () => {
  it('marks on focus, and lets go after an input that took the focused element away', () => {
    const frames: (() => void)[] = [];
    vi.stubGlobal('requestAnimationFrame', (f: () => void) => frames.push(f));
    const on = new Map<string, () => void>();
    const row = Object.assign(new FakeEl(['srow']), { isConnected: true });
    const field = Object.assign(new FakeEl(['srow-name', ':focus-visible'], row), { isConnected: true });
    const body = new FakeEl(['body']);
    const doc = { activeElement: body as FakeEl | null, body, documentElement: new FakeEl(['html']), addEventListener: (k: string, f: () => void) => on.set(k, f), defaultView: null };
    startKeysWithin(doc as unknown as Document);
    doc.activeElement = field;
    on.get('focusin')!();
    expect(row.hasAttribute(KEYS_ATTR)).toBe(true);
    // Enter: the key arrives while the field still has the focus, then the page removes the field.
    on.get('keydown')!();
    expect(row.hasAttribute(KEYS_ATTR)).toBe(true);
    doc.activeElement = body;
    expect(frames.length).toBe(1);
    frames[0]();
    expect(row.hasAttribute(KEYS_ATTR)).toBe(false);
    // Nothing marked: an input asks for no frame.
    on.get('click')!();
    expect(frames.length).toBe(1);
    vi.unstubAllGlobals();
  });
});
