import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// N2 (cook/briefs/n2-send-steer.md): a send and a steer without a flash or a jump. Films and tables in
// cook/stills/n2/ (harness cook/harness/n2/n2.mjs); these hold the rules the fixes rest on.
const src = (p: string) => readFileSync(new URL(`../src/features/${p}`, import.meta.url), 'utf8');

describe('N2: a sent card rides up with the conversation instead of standing over it', () => {
  const flight = src('composer/flight.ts');
  it('aims, before the line arrives, at where the row is drawn then, and rides the rest of the rise', () => {
    expect(flight).toMatch(/let ride = rideOf\(f, to, f\.plan\.land\)/);
    expect(flight).toMatch(/f\.signal\.retarget\(f\.box, ride\.ride\)/);
    expect(flight).toMatch(/top: to\.top \+ ride\.lower/);
    // The canvas and the card's layer on one ride: the layer by `translate` on `el`, the late correction
    // on `inner` without it (never the ride twice).
    expect(flight).toMatch(/fromKey\(f, f\.el, frames, \{ duration: n \* ride\.step, delay: ride\.at \}\)/);
    expect(flight).toMatch(/shiftAt\(\{ shifts: f\.plan\.shifts \}, at\)/);
    // The final place counts the ride's end.
    expect(flight).toMatch(/rideEnd\(f\.plan\.spec\.ride\)/);
  });
  it('opens clear of the dock, and a rise found after the line left still moves the landing before it arrives', () => {
    expect(flight).toMatch(/if \(f\.signal && f\.dest === 'timeline' && !f\.plan\.spec\.ride && t < f\.plan\.land - 16\)/);
    expect(flight).toMatch(/const dur = due \|\| Math\.max\(160, f\.plan\.land - t\)/);
    // Aimed in the frame the conversation's rise or follow is made (a timer or the next frame came too late).
    expect(flight).toMatch(/onRun\(\(el\) => \{/);
    expect(src('composer/stack-glide.ts').match(/madeRun\(el\);/g)?.length).toBe(2);
    // A steer's row is the bridge's: its line waits a little, so the landing is aimed at the follow first.
    expect(flight).toMatch(/bubble && steer \? STEER_WAIT/);
    expect(flight).toMatch(/const lower = Math\.max\(0, Math\.min\(at, dock - RIDE_CLEAR - \(to\.top \+ to\.height\)\)\)/);
  });
});

describe('N2: a taken steer plays no second entrance', () => {
  it('comes out of its waiting tone by the card’s own transition, with no swell', () => {
    const user = src('timeline/User.tsx');
    expect(user).not.toMatch(/scale\(1\.012\)|scale\(0\.985\)/);
    const css = src('timeline/timeline.css');
    expect(css).toMatch(/\.user-card \{[^}]*transition: opacity var\(--d-3\)/);
  });
});
