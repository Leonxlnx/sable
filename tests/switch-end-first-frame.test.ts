/**
 * N23: a conversation that opens stands at its end in its first frame (the tome's first frame stood
 * 1,030 px above its end and the next jumped there).
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(path.join(__dirname, '..', p), 'utf8');

describe('the end of a conversation that opens', () => {
  it('is kept from the first frame: the size observer starts in the commit that builds the view', () => {
    const src = read('src/features/timeline/Timeline.tsx');
    const at = src.indexOf('const ro = new ResizeObserver(() => {');
    expect(at).toBeGreaterThan(0);
    const open = src.lastIndexOf('use', src.lastIndexOf('(() => {', at));
    expect(src.slice(open, open + 'useLayoutEffect'.length)).toBe('useLayoutEffect');
  });
});

describe('the newest turn of a conversation that opens', () => {
  it('is laid out for real from its first commit, never stood in for', () => {
    const src = read('src/features/timeline/TurnView.tsx');
    expect(src).toMatch(/<TurnView key=\{g\.key\} turn=\{g\} newest=\{i === groups\.length - 1\} \/>/);
    expect(src).toMatch(/running \|\| newest \? undefined :/);
    expect(src).toMatch(/data-newest=\{newest \|\| undefined\}/);
    const css = read('src/features/timeline/timeline.css');
    expect(css).toMatch(/\.tg:not\(\[data-state='running'\], \[data-newest\]\) \{\s*content-visibility: auto;/);
  });
});

describe('the last piece of a long text', () => {
  it('is laid out for real from its first commit, never stood in for at its estimate', () => {
    const md = read('src/components/Markdown.tsx');
    expect(md).toMatch(/data-end=\{b === pieces\[pieces\.length - 1\]\[1\] \|\| undefined\}/);
    expect(md).toMatch(/style=\{b === pieces\[pieces\.length - 1\]\[1\] \? undefined :/);
    const css = read('src/components/markdown.css');
    expect(css).toMatch(/\.md-piece\[data-end\] \{\s*content-visibility: visible;/);
  });
});
