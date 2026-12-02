/**
 * Opening a tab of the side panel reads no layout in its commit (N11: the Agents tab of a chat with many
 * sub-agents did a forced layout of the whole window in the commit that switched to it). The tab row's
 * boxes are read in the next frame, before it is painted, and a change of selection glides from there.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const src = readFileSync(path.join(__dirname, '../src/features/rail/Rail.tsx'), 'utf8');
const body = src.slice(src.indexOf('function useRowMotion'), src.indexOf('function RailTabs'));

describe('the tab row in a change of tab', () => {
  it('reads its boxes only in a frame callback, never in the commit', () => {
    const effect = body.slice(body.indexOf('useLayoutEffect('), body.indexOf('}, [ref, tab, layout]);'));
    const inFrame = effect.slice(effect.indexOf('requestAnimationFrame('));
    const inCommit = effect.slice(0, effect.indexOf('requestAnimationFrame('));
    // The reader is defined in the commit, called only inside the frame callback.
    expect(inCommit).not.toMatch(/=\s*read\(/);
    expect(inCommit.replace(/const read = [^\n]*\n/, '')).not.toMatch(/offset(Left|Width|Top|Height)|getBoundingClientRect/);
    expect(inFrame).toMatch(/const boxes = read\(seats\)/);
    // A change of selection waits for that read and glides from the boxes it had before.
    expect(effect).toMatch(/pending\.current = \{ tab, was: last\.current \}/);
    expect(inFrame).toMatch(/glide\(seats, p\.was, boxes\)/);
  });
});
