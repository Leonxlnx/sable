/**
 * N23: after an open the older turns are built one group per task; the effect that watches for a fast
 * scroll up re-ran with every one and read the scroll position in it: a forced style and layout of the
 * whole conversation per group, instead of one at the frame. Its first reading was never used (the
 * first scroll event has no speed). And the first commit builds a view and a half, not three.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { VIEWS } from '../src/features/timeline/build-window';

const src = readFileSync(path.join(__dirname, '../src/features/timeline/TurnView.tsx'), 'utf8');

describe('the build after an open', () => {
  it('reads the scroll position only in a scroll event', () => {
    const at = src.indexOf('// Scrolling up fast');
    const effect = src.slice(at, src.indexOf("sc.addEventListener('scroll', onScroll", at));
    const setup = effect.slice(0, effect.indexOf('const onScroll'));
    expect(setup).not.toMatch(/scrollTop|getBoundingClientRect|offset(Top|Height)|client(Height|Width)/);
    expect(effect.slice(effect.indexOf('const onScroll'))).toMatch(/const st = sc\.scrollTop;/);
  });

  it('opens on a view and a half of the newest turns', () => {
    expect(VIEWS).toBe(1.5);
  });
});
