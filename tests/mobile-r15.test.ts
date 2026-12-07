/**
 * Cook r15 on the phone (critic r27): the field's lower edge is dimmer, never black and never cut at its fullest; home's
 * fade stands where rows meet the bar; pairing's light has a source and, on its side, a band of its own; a send's first
 * frames are urgent for the field; the chat head never stands without its work line.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { axisSource, CALM_GAP, CALM_KEEP, CALM_UNDER, calmRow, FOOT_KEEP, footFade, footGain, HOME_BAND, KEY_KEEP, KEY_RAMP, LAND_FULL, LAND_REACH, landBand, SOURCE_GAIN, SOURCE_U } from '../mobile/src/lib/band';

const src = (rel: string) => readFileSync(new URL(`../mobile/src/${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

describe('the lower edge: dimmer, never black, never the brightest cells cut', () => {
  it('the screen\'s foot keeps a third to two thirds of the light on the edge', () => {
    expect(FOOT_KEEP).toBeGreaterThanOrEqual(0.33);
    expect(FOOT_KEEP).toBeLessThanOrEqual(0.66);
    expect(footFade(0)).toBeCloseTo(FOOT_KEEP, 9);
    // and its cells keep more than half their colour there
    expect(footGain(footFade(0))).toBeGreaterThan(0.5);
  });

  it('the keys: a low level on the edge over a ramp longer than a pane is tall, no step anywhere', () => {
    // (more than at the screen's foot: the strip between the pane and the keys lies in the pane's own shade)
    expect(KEY_KEEP).toBeGreaterThanOrEqual(0.4);
    expect(KEY_KEEP).toBeLessThanOrEqual(0.7);
    expect(KEY_RAMP).toBeGreaterThanOrEqual(110);
    let last = footFade(0, true);
    for (let up = 2; up <= KEY_RAMP; up += 2) {
      const f = footFade(up, true);
      // never more than a twentieth of the light between two cells: no ruled row
      expect(f - last).toBeLessThan(0.05);
      expect(f).toBeGreaterThanOrEqual(last);
      last = f;
    }
    expect(last).toBe(1);
  });
});

describe('home: the fade belongs where rows meet the bar', () => {
  it('the ink starts 38 px over the bar; the list\'s room after its last row is more than that', () => {
    expect(HOME_BAND.rise).toBeLessThanOrEqual(40);
    // (cook r16: the cells rise higher than the whole ink, sparse and dim, but stay 10 px under a row that ends `rise` over the bar)
    expect(HOME_BAND.cells).toBeLessThanOrEqual(HOME_BAND.rise - 10);
    const pad = Number(/\.home-pad \{[^}]*\+ (\d+)px\);/.exec(src('styles/home.css'))?.[1]);
    expect(pad).toBeGreaterThanOrEqual(HOME_BAND.rise + 14);
    expect(pad).toBeLessThanOrEqual(72);
  });
});

describe('pairing: a source low in the frame, a band of its own on its side', () => {
  it('the source is fullest at the foot a little right of the middle and gone higher up and at the sides', () => {
    expect(axisSource(SOURCE_U, 0)).toBeCloseTo(1 + SOURCE_GAIN, 9);
    expect(SOURCE_U).toBeGreaterThan(0.5);
    expect(axisSource(SOURCE_U, 0.5)).toBeLessThan(1.01);
    expect(axisSource(0.05, 0)).toBeLessThan(1.01);
    expect(axisSource(0.5, 0.05)).toBeGreaterThan(axisSource(0.5, 0.15));
  });

  it('the calm lies round the controls only: whole again under them', () => {
    // beside the controls
    expect(calmRow(-20, -30)).toBeCloseTo(CALM_KEEP, 9);
    // just under them
    expect(calmRow(-80, CALM_GAP)).toBeCloseTo(CALM_KEEP, 9);
    // and further down the light is whole again
    expect(calmRow(-200, CALM_GAP + CALM_UNDER)).toBe(1);
    // with no lower edge given it is r14's
    expect(calmRow(-80)).toBeCloseTo(CALM_KEEP, 9);
  });

  it('a phone on its side: a band from the foot to a third of the height, under the words', () => {
    expect(landBand(0)).toBe(LAND_FULL);
    expect(LAND_REACH).toBeLessThanOrEqual(0.37);
    expect(landBand(LAND_REACH)).toBe(0);
    expect(landBand(0.9)).toBe(0);
    expect(landBand(0.1)).toBeGreaterThan(landBand(0.3));
    const f = src('ui/Field.tsx');
    expect(f).toContain('if (cols > rows) base[i] = y < cutRow ? 0 : landBand(up);');
    expect(f).toContain('calmRow(axisTop - (y + 0.5) * CELL, (y + 0.5) * CELL - axisEnd)');
  });
});

describe('the press: its own frames go first', () => {
  it('the field holds what can wait for the first frames of a send', () => {
    const f = src('ui/Field.tsx');
    const ms = Number(/export const SEND_HOLD_MS = (\d+);/.exec(f)?.[1]);
    expect(ms).toBeGreaterThanOrEqual(32);
    expect(ms).toBeLessThanOrEqual(64);
    expect(f).toContain("const due = whole || urgent || (at - drawnAt >= FIELD_FRAME_MS - 1 && !(beat && beat.kind === 'send' && at - beat.at < SEND_HOLD_MS));");
  });

  it('less free ink clears the rows the cells left and draws the rest with the next frame, never a whole draw in the frame a line arrives', () => {
    const f = src('ui/Field.tsx');
    expect(f).toContain('if (!less || (only && cutFree())) return kick();');
    expect(f).toContain('const only = f < freePx && floor === freeFloor && rimRows() >= rimDrawn;');
    // the cut clears alpha only, over whole rows above the new reach, and puts just those rows
    expect(f).toMatch(/for \(let i = from \* cols \* 4 \+ 3, end = row \* cols \* 4; i < end; i \+= 4\) d\[i\] = 0;\s+ctx\.putImageData\(img, 0, 0, 0, from, cols, row - from\);/);
  });
});

describe('the chat head never stands without its work line', () => {
  it('a new word (and its clock) enters from half strength, never from nothing', () => {
    const css = src('styles/chat.css');
    const from = /@keyframes work-text-in \{\s*from \{\s*opacity: ([\d.]+);/.exec(css);
    expect(from).not.toBeNull();
    expect(Number(from![1])).toBeGreaterThanOrEqual(0.4);
    // both spans use it and nothing else hides them
    expect(css.match(/animation: work-text-in 160ms var\(--ease-out\) both;/g)?.length).toBe(2);
  });
});
