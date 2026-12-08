import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { clearDelay, firstZero, rowWordsCss, settleMs, steerLanding, STRETCH_MAX, stretchLeft } from '../src/features/composer/flight';
import { headAt, planSignal, stretchAt, stretchEase, type SignalSpec } from '../src/features/composer/signal-shape';

// N2 (cook/briefs/n2-send-steer.md): a send and a steer without a flash or a jump. Films and tables in
// cook/stills/n2/ (harness cook/harness/n2/n2.mjs); these hold the rules the fixes rest on.
// Line endings as the checkout has them (a Windows checkout writes CRLF); the patterns below say \n.
const src = (p: string) => readFileSync(new URL(`../src/features/${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

describe('N2: a sent card rides up with the conversation instead of standing over it', () => {
  const flight = src('composer/flight.ts');
  it('aims, before the line arrives, at where the row is drawn then, and rides the rest of the rise', () => {
    expect(flight).toMatch(/let ride = rideOf\(f, to, f\.plan\.land \+ later\)/);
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

describe('N2b: a card whose row is still under the dock opens once the row is out', () => {
  const plain = (wait = 0): SignalSpec => ({ from: { x: 1200, y: 820, edge: true, r: 20 }, to: { left: 960, top: 640, width: 277, height: 43, radii: [18, 18, 6, 18] }, kind: 'bubble', tone: 0.6, wait });
  it('waits until the row is drawn clear of the dock, within a bound', () => {
    // The row comes up from 90 px under its place on an even glide of 0.5 px per ms; 20 px of room.
    const below = (ms: number) => Math.max(0, 90 - 0.5 * ms);
    expect(clearDelay(40, below, 20)).toBe(104);
    expect(below(40 + clearDelay(40, below, 20))).toBeLessThanOrEqual(20.5);
    expect(clearDelay(200, below, 20)).toBe(0);
    expect(clearDelay(40, () => 500, 20, 320)).toBe(320);
    expect(clearDelay(40, below, Infinity)).toBe(0);
  });
  it('stretches the trip from where the head is, at its speed, and never moves it back or past the card', () => {
    const before = planSignal(plain(60));
    for (const t of [5, 40, 90, 130]) {
      const st = stretchAt(before, t, 120);
      const after = planSignal({ ...before.spec, ...st });
      expect(after.land).toBeCloseTo(before.land + (t < before.land ? 120 : 0), 5);
      // Up to the stretch, the head is where it was; after it, it only goes on, and arrives at the new landing.
      for (let u = 0; u <= Math.min(t, before.land); u += 4) expect(headAt(after, u)).toBeCloseTo(headAt(before, u), 1);
      let last = headAt(after, t);
      for (let u = t; u <= after.land + 20; u += 2) {
        const h = headAt(after, u);
        expect(h).toBeGreaterThanOrEqual(last - 0.01);
        expect(h).toBeLessThanOrEqual(after.reach + 0.01);
        last = h;
      }
      expect(headAt(after, after.land)).toBeCloseTo(after.reach, 3);
      if (st.stretch) for (const s of st.stretch.segs) expect(s.k).toBeLessThanOrEqual(3);
    }
    expect(stretchEase(0, 2)).toBe(0);
    expect(stretchEase(1, 2)).toBe(1);
  });
  it('is aimed at in the frame the follow is made, also after the line has left, and the ripple moves with the landing', () => {
    const flight = src('composer/flight.ts');
    expect(flight).toMatch(/const later = below \? stretchLeft\(clearDelay\(f\.plan\.land, below, room\), f\.stretched\) : 0;/);
    // However often it is aimed, a line takes at most STRETCH_MAX longer in all.
    expect(stretchLeft(320, 0)).toBe(Math.min(320, STRETCH_MAX));
    expect(stretchLeft(320, STRETCH_MAX - 100)).toBe(100);
    expect(stretchLeft(320, STRETCH_MAX)).toBe(0);
    expect(flight).toMatch(/if \(pass === 0 && later > 0\) f\.stretched = \(f\.stretched \?\? 0\) \+ later;/);
    expect(flight).toMatch(/if \(\(t < f\.plan\.launch - 8 \|\| later > 0\) && f\.signal\)/);
    expect(flight).toMatch(/stretchAt\(f\.plan, t, later\)/);
    expect(flight).toMatch(/if \(later > 0\) landBeat\(f\);/);
  });
});

describe('N2b: a queued message\'s words land on the row\'s own words', () => {
  const cs = { fontSize: '13px', lineHeight: 'normal', fontFamily: 'Inter', fontWeight: '400', letterSpacing: 'normal' };
  it('stand on the row\'s line, not the text\'s own line height', () => {
    const css = rowWordsCss(cs, { text: 494, row: 484, rowWidth: 740, padding: 10, z: 1 });
    expect(css).not.toMatch(/line-height/);
    expect(css).toMatch(/padding-left:10\.00px;/);
  });
  it('take the row\'s padding while the tray is still out of the layout', () => {
    expect(rowWordsCss(cs, { text: 0, row: 0, rowWidth: 0, padding: 10, z: 1.25 })).toMatch(/padding-left:10\.00px;/);
    expect(rowWordsCss(cs, { text: 617.5, row: 605, rowWidth: 925, padding: 10, z: 1.25 })).toMatch(/padding-left:10\.00px;/);
  });
});

describe('N2b: one clock, taken from the first frame itself', () => {
  it('puts time zero a frame before the frame the layers first show in, not before the task after it', () => {
    // The frame came at 1000; the task after it ran behind a long task, at 1140.
    expect(firstZero(1000, 1140)).toBe(1000 - 16);
    expect(firstZero(null, 1140)).toBe(1140 - 16);
    expect(firstZero(1200, 1140)).toBe(1140 - 16);
    const flight = src('composer/flight.ts');
    expect(flight).toMatch(/requestAnimationFrame\(\(ts\) => \{\n\s*frameAt = ts;\n\s*nextTask\(\(\) => go\(firstZero\(ts, performance\.now\(\)\)\)\);/);
    expect(flight).toMatch(/window\.setTimeout\(\(\) => go\(firstZero\(frameAt, performance\.now\(\)\)\), 160\);/);
  });
});

describe('N2b: a steer aims at the dock\'s edge until its row is there', () => {
  it('lands just clear of the dock when the conversation reaches it, else a gap under its last row', () => {
    expect(steerLanding(783, 43, 900)).toBe(783 - 6 - 43);
    expect(steerLanding(783, 43, 400)).toBe(400 + 26);
    expect(steerLanding(783, 43, null)).toBe(783 - 6 - 43);
  });
  it('slows the line while its row is not there, and reads the dock with the tray standing on it', () => {
    const flight = src('composer/flight.ts');
    expect(flight).toMatch(/if \(bubble && steer\) holdForRow\(f\);/);
    expect(flight).toMatch(/const dockTop = dockCard\?\.height \? Math\.min\(dockCard\.top, dockTray\?\.height \? dockTray\.top : Infinity\) \/ z : null;/);
    expect(flight).toMatch(/const dock = f\.read\.dock \?\? Infinity;/);
  });
});

describe('N2b: a steer taken in the air hands over at its tone', () => {
  it('starts the row at the copy\'s tone and fades it to its own, never a step', () => {
    const flight = src('composer/flight.ts');
    expect(flight).toMatch(/if \(f\.dest === 'timeline' && f\.target && f\.target !== shown\) toneOn\(f\.target, parseFloat\(f\.inner\.style\.opacity \|\| '1'\)\);/);
    expect(flight).toMatch(/play\(card, \[\{ opacity: from \}, \{ opacity: own \}\], \{ duration: TONE_MS, easing: EASE_OUT \}\);/);
  });
});

describe('N2b: a follow that has not started is counted from now', () => {
  it('reads a pending start as the frame after now, and aims again each frame until it starts', () => {
    const glide = src('composer/stack-glide.ts');
    expect(glide).toMatch(/ahead && start === null \? Math\.max\(r\.t0, performance\.now\(\)\) \+ PENDING_START/);
    expect(glide).toMatch(/export function runPending\(/);
    const flight = src('composer/flight.ts');
    expect(flight).toMatch(/if \(below && !f\.reaim && runPending\(landingEl\(f\)\?\.closest\('\.tl-content'\)\)\)/);
  });
});

describe('N2b: a row the agent moved while its card was in the air', () => {
  it('glides from the card by a time that grows with the root of the distance', () => {
    expect(settleMs(0)).toBe(200);
    expect(settleMs(30)).toBe(200);
    expect(settleMs(108)).toBeGreaterThan(300);
    expect(settleMs(400)).toBe(420);
  });
  it('plays no take glide of its own while hidden under the card, and a card in view never goes past its row', () => {
    expect(src('timeline/User.tsx')).toMatch(/if \(el\.hasAttribute\('data-flight'\) && el\.style\.opacity === '0'\) return;/);
    const flight = src('composer/flight.ts');
    // Also a shift made just before the landing: it plays on into the frames the card shows in.
    expect(flight).toMatch(/if \(f\.dest === 'timeline' && ey > 0\.6\) ey = Math\.min\(ey, downTo\(f, t\)\);/);
    // A row that leaves the tray while a turn runs goes into it as a steer (its tone, its hold for the row).
    expect(src('composer/QueueTray.tsx')).toMatch(/launchFromTray\(el, q\.text, sessionId, q\.submitId \?\? q\.id, running\)/);
  });
});

describe('N2b: before its first frame a message is never late', () => {
  it('aims on a clock that has not started as at its zero', () => {
    const flight = src('composer/flight.ts');
    expect(flight).toMatch(/const t = f\.started \? performance\.now\(\) - f\.t0 : 0;/);
    expect(flight).toMatch(/\(!f\.started \|\| performance\.now\(\) - f\.t0 < f\.plan\.land - 16\)\) aim\(f\);/);
  });
});
