import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SWAP_CROSS_MS, SWAP_FRESH_MS, crossAt, crossFrom, swapsAtOnce } from '../src/features/timeline/live-title';

const css = readFileSync(new URL('../src/features/timeline/timeline.css', import.meta.url), 'utf8');

/** The `from` block of a keyframes rule. */
function fromOf(name: string): string {
  const m = css.match(new RegExp(`@keyframes ${name} \\{\\s*from \\{([^}]*)\\}`));
  return m ? m[1] : '';
}

describe('a checkpoint closing never blanks the end of the running turn', () => {
  it('a title that changes is never gone: the old word and the new one cross, and always add up to one', () => {
    // The frame of the change shows the old word whole; the last frame the new one whole.
    expect(crossAt(0)).toEqual({ old: 1, now: 0 });
    expect(crossAt(SWAP_CROSS_MS)).toEqual({ old: 0, now: 1 });
    expect(crossAt(SWAP_CROSS_MS * 3)).toEqual({ old: 0, now: 1 });
    for (let t = 0; t <= SWAP_CROSS_MS; t += 7) {
      const c = crossAt(t);
      expect(c.old + c.now).toBeCloseTo(1, 10);
      // Never a frame with no word: one of the two is at least half there.
      expect(Math.max(c.old, c.now)).toBeGreaterThanOrEqual(0.5);
    }
    // A change that comes while the last word is still coming in leaves from where that word stands: no step up.
    expect(crossFrom(SWAP_CROSS_MS / 2)).toBeCloseTo(0.5, 10);
    expect(crossFrom(SWAP_CROSS_MS * 2)).toBe(1);
    expect(crossFrom(0)).toBe(0);
    const c = crossAt(0, crossFrom(SWAP_CROSS_MS / 2));
    expect(c.old).toBeCloseTo(0.5, 10);
    expect(c.old + c.now).toBeCloseTo(1, 10);
    // The line draws it so: the new title is the line's own, the old one a copy over it that takes no room.
    const view = readFileSync(new URL('../src/features/timeline/TurnView.tsx', import.meta.url), 'utf8');
    expect(view).not.toMatch(/data-out/);
    expect(view).toMatch(/play\(g, \[\{ opacity: cross\.from \}, \{ opacity: 0 \}\], \{ duration: SWAP_CROSS_MS, delay: wait, easing: 'linear'/);
    expect(view).toMatch(/play\(el, \[\{ opacity: 1 - cross\.from \}, \{ opacity: 1 \}\], \{ duration: SWAP_CROSS_MS, delay: wait, easing: 'linear'/);
    expect(css).toMatch(/\.work-title-old \{[^}]*position: absolute;/);
    expect(css).not.toMatch(/\.work-live-title\[data-out\]/);
  });

  it('the live line still arriving takes its first real title at once, an older one crosses', () => {
    expect(swapsAtOnce(1000, 1000)).toBe(true);
    expect(swapsAtOnce(1000, 1000 + SWAP_FRESH_MS - 1)).toBe(true);
    expect(swapsAtOnce(1000, 1000 + SWAP_FRESH_MS)).toBe(false);
    expect(swapsAtOnce(1000, 9000)).toBe(false);
    // Longer than the line's own arrival (next-in, 160 ms), shorter than a held title (900 ms).
    expect(SWAP_FRESH_MS).toBeGreaterThan(160 + SWAP_CROSS_MS);
    expect(SWAP_FRESH_MS).toBeLessThan(900);
  });

  it('the summary of a closed checkpoint is on screen from its first frame: no delay, never from nothing', () => {
    const rule = css.match(/\.work-head\[data-landed\] > \* \{([^}]*)\}/)?.[1] ?? '';
    expect(rule).toMatch(/animation: land-in \d+ms var\(--ease-out\) backwards;/);
    const from = fromOf('land-in');
    const o = Number(from.match(/opacity: ([\d.]+)/)?.[1]);
    expect(o).toBeGreaterThanOrEqual(0.4);
    expect(from).not.toMatch(/transform|translate/);
  });

  it("the next live line's words start part way in, as the note above arrives from nothing", () => {
    const o = Number(fromOf('next-in').match(/opacity: ([\d.]+)/)?.[1]);
    expect(o).toBeGreaterThanOrEqual(0.3);
    expect(css).toMatch(/\.tl-work\[data-next\]\[data-live\] > \.work-head :is\(\.work-label, \.work-time\) \{\s*animation: next-in \d+ms var\(--ease\) backwards;/);
    expect(css).not.toMatch(/\.tl-work\[data-next\][^{]*\{\s*animation:\s*fade-in/);
  });
});
