import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { agentsHeader, agentsHeaderParts } from '../src/features/rail/now-model';

const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

/**
 * 2 Dec, the packaged 0.2.58, a chat with 37 sub-agents and the side panel at its default width:
 * the head read "2 working · 1 report pending · 2 failed · 3…". The ellipsis cut "31 done" inside
 * its figure, which reads as three. A count that has no room goes whole.
 */
describe('the Agents tab’s head never cuts a figure', () => {
  it('the counts are pieces, the most pressing first, and joined they are the line as before', () => {
    const n = { working: 2, running: 0, pending: 1, failed: 2, done: 31 };
    expect(agentsHeaderParts(n)).toEqual(['2 working', '1 report pending', '2 failed', '31 done']);
    expect(agentsHeader(n)).toBe('2 working · 1 report pending · 2 failed · 31 done');
    expect(agentsHeaderParts({ working: 0, running: 0, serving: 1 })).toEqual(['1 serving']);
    expect(agentsHeaderParts({ working: 0, running: 0 })).toEqual([]);
  });

  it('the tab draws each count as its own piece on one clipped line, the dot leading the count it belongs to', () => {
    const tab = read('../src/features/rail/AgentsTab.tsx');
    expect(tab).toMatch(/headParts\.map\(\(p\) => \(\s*<span key=\{[^}]+\} className="agx-head-part"/);
    expect(tab).not.toMatch(/agx-head-meta num truncate/);
    // The whole line stays the name a screen reader and the tooltip give.
    expect(tab).toMatch(/className="rail-bar-meta agx-head-meta num" title=\{head \|\| undefined\} aria-label=\{head \|\| undefined\}/);
    const css = read('../src/features/rail/agents.css');
    const meta = /\.rail-bar-meta\.agx-head-meta \{([^}]+)\}/.exec(css)![1];
    expect(meta).toMatch(/flex-wrap: wrap/);
    expect(meta).toMatch(/max-height: 1lh/);
    expect(meta).toMatch(/overflow: hidden/);
    expect(css).toMatch(/\.agx-head-part \+ \.agx-head-part::before \{\s*content: '·'/);
    expect(/\.agx-head-part \{([^}]+)\}/.exec(css)![1]).toMatch(/white-space: nowrap/);
  });
});
