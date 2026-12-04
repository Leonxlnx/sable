/**
 * N23: the sidebar's selection pill glides from where the old one was drawn, on the list's spring, from
 * the first frame (it used to measure a frame late from a remembered place that went stale: it jumped,
 * or slid in from 666 px away, and stood hidden for that frame). Both places are read as the open is
 * asked for, before React draws it; the commit that puts the new pill in reads no layout.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(path.join(__dirname, '..', p), 'utf8');

describe('the selection pill', () => {
  const src = read('src/features/sidebar/SessionRow.tsx');
  const pill = src.slice(src.indexOf('// ── sliding active pill ──'), src.indexOf('// ── status mark ──'));
  const effect = pill.slice(pill.indexOf('useLayoutEffect('), pill.indexOf('}, [id]);'));

  it('reads the old pill and the new row in the store write that asks for the open', () => {
    const watch = pill.slice(pill.indexOf('function watchPill'), pill.indexOf('/** The list'));
    expect(watch).toMatch(/useStore\.subscribe\(/);
    expect(watch).toMatch(/to === p\.ui\.activeSessionId/);
    expect(watch).toMatch(/dy: old\.getBoundingClientRect\(\)\.top - row\.getBoundingClientRect\(\)\.top/);
  });

  it('starts in the commit that moves it, reading no layout there, never a frame later or hidden', () => {
    expect(effect).toMatch(/move\.to !== id/);
    expect(effect).not.toMatch(/getBoundingClientRect|offset(Top|Height)|client(Height|Width)|scrollTop/);
    expect(pill).not.toMatch(/requestAnimationFrame|opacity: 0/);
    expect(src).toMatch(/\{active && <ActivePill id=\{session\.id\} \/>\}/);
  });

  it('travels on the list spring the sidebar uses', () => {
    expect(pill).toMatch(/spring\(440, 40\)/);
    expect(effect).toMatch(/duration: PILL_GLIDE\.duration, easing: PILL_GLIDE\.easing/);
  });
});
