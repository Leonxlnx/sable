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
