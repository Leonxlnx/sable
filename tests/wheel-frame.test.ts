import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { unheardReader } from '../src/features/timeline/follow';

// The owner, 6 Dec: in a chat with a tall widget he could not scroll any more, "it holds me stuck". Measured in
// the packaged app (scratch/wobble/wheel.mjs, the wheel through the browser's own routing): at the end of a chat
// whose last turn holds a widget, every wheel step over the widget took the conversation 120 px up and the
// conversation's scroll handler pinned it straight back in the same frame; the page heard no wheel at all.

describe('a wheel over a widget is the reader’s (follow.ts unheardReader)', () => {
  const up = { top: 14600, lastTop: 14720 };
  it('takes an upward scroll with the pointer on a frame and no wheel heard for the reader, also while the content grows', () => {
    expect(unheardReader({ heard: false, overFrame: true, laidOut: false, ...up })).toBe(true);
    expect(unheardReader({ heard: false, overFrame: true, laidOut: true, ...up })).toBe(true);
  });
  it('takes an upward scroll that no layout can have made for the reader (a wheel over a frame the page never saw the pointer enter)', () => {
    expect(unheardReader({ heard: false, overFrame: false, laidOut: false, ...up })).toBe(true);
  });
  it('leaves everything else as it was', () => {
    // Layout pulling the view up with the pointer elsewhere: pinned back to the end, as before.
    expect(unheardReader({ heard: false, overFrame: false, laidOut: true, ...up })).toBe(false);
    // A wheel the conversation heard is the reader's anyway (not this rule's to decide).
    expect(unheardReader({ heard: true, overFrame: true, laidOut: false, ...up })).toBe(false);
    // Down, or within a pixel: nothing to decide.
    for (const top of [14720, 14719.5, 14800]) expect(unheardReader({ heard: false, overFrame: true, laidOut: false, top, lastTop: 14720 })).toBe(false);
  });
  it('is what the conversation reads its scrolls by', () => {
    const tl = readFileSync('src/features/timeline/Timeline.tsx', 'utf8');
    const scroll = tl.slice(tl.indexOf('const onScroll = useCallback('), tl.indexOf('// A plain passive listener: a scroll event'));
    expect(scroll).toContain('const fromFrame = unheardReader({ heard: byReader, overFrame: overFrame.current, laidOut, top, lastTop: lastTop.current });');
    expect(scroll).toContain('const laidOut = el.scrollHeight !== seen.current.h || el.clientHeight !== seen.current.c;');
    // The reader lets go of the end, the frames let the rest of the gesture through, and no pin answers it.
    expect(scroll).toMatch(/if \(byReader \|\| fromFrame\) \{\s*stuck\.current = false;/);
    expect(scroll).toContain('if (byReader || fromFrame || !stuck.current) readerScrolls();');
    // A reading place still to be restored is given up once the reader moved (the keys, the bar, a frame).
    expect(scroll).toMatch(/if \(restoreTo\.current !== null\) \{\s*if \(!byReader && !\(fromFrame && overFrame\.current\)\) return;\s*restoreTo\.current = null;/);
    // Where the pointer rests is known from the scroller's own pointerover (no listener of a frame's own).
    expect(tl).toContain("(overFrame.current = (e.target as Element | null)?.tagName === 'IFRAME')");
    expect(tl).toContain("el.addEventListener('pointerover', onOver, { passive: true });");
    expect(tl).toContain("el.addEventListener('pointerleave', onLeave, { passive: true });");
  });
});
