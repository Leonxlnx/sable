/**
 * N23: the sidebar's selection pill glides from where the old one was drawn, on the list's spring, from
 * the first frame (it used to measure a frame late from a remembered place that went stale: it jumped,
 * or slid in from 666 px away).
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(path.join(__dirname, '..', p), 'utf8');

describe('the selection pill', () => {
  const src = read('src/features/sidebar/SessionRow.tsx');
  const pill = src.slice(src.indexOf('// ── sliding active pill ──'), src.indexOf('// ── status mark ──'));

  it('starts in the commit that moves it, from the old pill as drawn, never a frame later or hidden', () => {
    expect(pill).toMatch(/useLayoutEffect\(/);
    expect(pill).not.toMatch(/requestAnimationFrame|opacity: 0/);
    // The old pill tells where it was drawn as it goes (its glide included).
    expect(pill).toMatch(/return \(\) => \{[\s\S]*pillWas = \{ top: el\.getBoundingClientRect\(\)\.top/);
    expect(pill).toMatch(/const dy = was\.top - el\.getBoundingClientRect\(\)\.top;/);
  });

  it('travels on the list spring the sidebar uses', () => {
    expect(pill).toMatch(/spring\(440, 40\)/);
    expect(pill).toMatch(/duration: PILL_GLIDE\.duration, easing: PILL_GLIDE\.easing/);
  });
});
