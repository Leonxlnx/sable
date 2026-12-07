/**
 * Cook r14 on the phone (critic r24): the field where it meets the interface. The light falls to ink before an edge it
 * cannot pass (the keys, the screen's foot), its top over the bar is a shaped rise, a wide screen keeps the cells off the
 * empty margins, home's list goes into ink before the first cell, pairing's light keeps to the content's axis with its
 * controls on calm ground, and the field draws no more often than every `FIELD_FRAME_MS`.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AXIS_SIDE, axisLight, CALM_GAP, CALM_KEEP, CALM_RAMP, calmRow, CHAT_BAND, FEATHER_LOW, FOOT_RAMP, footFade, footGain, gutter, GUTTER_KEEP, GUTTER_MIN, hill, HILL_LOW, HOME_BAND, INK_SOLID, inkRows, bandInk, FOOT_KEEP, KEY_KEEP, KEY_RAMP, rimCell, featherGain } from '../mobile/src/lib/band';

const src = (rel: string) => readFileSync(new URL(`../mobile/src/${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

describe('the light falls to ink before an edge it cannot pass', () => {
  // cook r15: never to black. The light is dimmer at an edge, not gone (tests/mobile-r15.test.ts has the levels).
  it('over the keys: a low level on the edge, whole KEY_RAMP px over it, never fuller lower down', () => {
    expect(footFade(0, true)).toBeCloseTo(KEY_KEEP, 9);
    expect(footFade(KEY_RAMP, true)).toBe(1);
    expect(footFade(400, true)).toBe(1);
    let last = -1;
    for (let up = 0; up <= KEY_RAMP + 4; up += 2) {
      const f = footFade(up, true);
      expect(f).toBeGreaterThanOrEqual(last);
      last = f;
    }
    // half way up a pane the light is back above a half: it still passes behind the glass
    expect(footFade(60, true)).toBeGreaterThan(0.5);
  });

  it('at the screen\'s foot: a share on the edge, whole FOOT_RAMP px over it; under the pane dimmer than behind its upper part (cook r16)', () => {
    expect(footFade(0)).toBeCloseTo(FOOT_KEEP, 9);
    expect(footFade(FOOT_RAMP)).toBe(1);
    expect(footFade(32)).toBeLessThan(0.65);
    expect(footFade(32)).toBeGreaterThan(FOOT_KEEP);
    expect(footFade(120)).toBe(1);
    expect(FOOT_RAMP).toBeGreaterThanOrEqual(36);
    expect(KEY_RAMP).toBeGreaterThan(FOOT_RAMP);
  });

  it('a cell near the edge is dimmer too, never under the feather\'s least', () => {
    expect(footGain(1)).toBe(1);
    expect(footGain(0)).toBeCloseTo(FEATHER_LOW, 9);
    expect(footGain(0.5)).toBeGreaterThan(footGain(0.2));
  });

  it('the Field applies it to the cells, their colour and the tint, on both kinds of edge', () => {
    const f = src('ui/Field.tsx');
    expect(f).toContain('footFade(box.height - (y + 0.5) * CELL, kbUp)');
    expect(f).toContain('* (footK.length ? footK[y] : 1);');
    expect(f).toContain('footGain(footK[y])');
    // the free and the rim cells behind and under the pane follow the same share
    expect(f).toContain('sideCells[i] * paneK[i] * (0.55 + 0.9 * flow[i])');
  });
});

describe('the light\'s top is a shaped rise', () => {
  it('a crest right of the middle, a lower shoulder on the left, a dip between and low sides: no even carpet', () => {
    const crest = hill(0.69);
    const shoulder = hill(0.24);
    const dip = hill(0.46);
    expect(crest).toBeGreaterThan(0.95);
    expect(shoulder).toBeLessThan(crest - 0.1);
    expect(shoulder).toBeGreaterThan(dip + 0.1);
    expect(hill(0)).toBeLessThan(0.55);
    expect(hill(1)).toBeLessThan(0.62);
    for (let u = 0; u <= 1; u += 0.02) {
      expect(hill(u)).toBeGreaterThanOrEqual(HILL_LOW);
      expect(hill(u, 1)).toBeLessThanOrEqual(1);
      // the grain moves it by a tenth of its rise at the most
      expect(Math.abs(hill(u, 1) - hill(u, 0))).toBeLessThanOrEqual(0.2 * (1 - HILL_LOW) + 1e-9);
    }
  });

  it('the free cells and the light\'s own cells over the bar both stand on it', () => {
    const f = src('ui/Field.tsx');
    expect(f).toContain('freeWander = live.current.free ? hillCols : new Float32Array(0);');
    expect(f).toContain('rimCell(upBar, cellsUp * rimHill(hillCols[x]),');
  });
});

describe('a wide screen keeps the cells off the empty margins', () => {
  it('whole across the pane, down to GUTTER_KEEP at the screen\'s side; a phone is left as it is', () => {
    // a tablet: the pane 100..720 of 820
    expect(gutter(400, 100, 720, 820)).toBe(1);
    expect(gutter(100, 100, 720, 820)).toBe(1);
    expect(gutter(0, 100, 720, 820)).toBeCloseTo(GUTTER_KEEP, 9);
    expect(gutter(820, 100, 720, 820)).toBeCloseTo(GUTTER_KEEP, 9);
    expect(gutter(50, 100, 720, 820)).toBeLessThan(0.7);
    expect(gutter(50, 100, 720, 820)).toBeCloseTo(gutter(770, 100, 720, 820), 9);
    // a phone: 10 px beside the pane is no gutter
    expect(GUTTER_MIN).toBeGreaterThan(20);
    for (const x of [0, 5, 200, 410]) expect(gutter(x, 10, 402, 412)).toBe(1);
    // no pane read: nothing changes
    expect(gutter(3, 0, 0, 820)).toBe(1);
  });
});

describe('home: a list goes into ink before the first cell', () => {
  // cook r15: the ink no longer reaches up over rows nothing covers; it is still whole where the first cell stands
  it('the ink is whole over the bar at least as high as the cells rise', () => {
    // (cook r17: the cells rise as a feather to the ink's top, never past it: no cell over a row that is whole)
    expect(HOME_BAND.cells).toBeLessThanOrEqual(HOME_BAND.rise);
    expect(HOME_BAND.rise).toBe(HOME_BAND.solid + HOME_BAND.ramp);
    const CELL = 2;
    const rows = inkRows(HOME_BAND, CELL);
    expect(rows).toBe(HOME_BAND.ramp / CELL);
    // where the ink is under seven tenths (a row passing there still reads) the cells are few and dim: under a tenth
    // lit, at six tenths of their colour or less (cook r17; r16 kept them out of there altogether)
    const cut = 100;
    let seen = 0;
    for (let up = 0; up <= HOME_BAND.rise; up += 1) {
      if (bandInk(cut + (HOME_BAND.rise - up) / CELL, cut, rows) > 0.7) continue;
      seen++;
      let n = 0;
      for (let i = 0; i < 1000; i++) if (rimCell(up, HOME_BAND.cells, 1, (i + 0.5) / 1000)) n++;
      expect(n / 1000).toBeLessThan(0.1);
      expect(featherGain(up / HOME_BAND.cells)).toBeLessThan(0.62);
    }
    expect(seen).toBeGreaterThan(8);
    // a chat's band is as it was
    expect(inkRows(CHAT_BAND, CELL)).toBe((CHAT_BAND.rise - INK_SOLID) / CELL);
  });

  it('home uses it, and the list ends clear over the taller ink', () => {
    expect(src('screens/Home.tsx')).toContain('const FOOT_BAND = HOME_BAND;');
    const css = src('styles/home.css');
    const pad = /\.home-pad \{[^}]*\+ (\d+)px\);/.exec(css);
    expect(pad).not.toBeNull();
    // (the last row's words stand 14 px or more inside the row: the row's box may dip into the ink's first px)
    expect(Number(pad![1])).toBeGreaterThanOrEqual(HOME_BAND.rise - 14);
    expect(src('screens/Chat.tsx')).toContain('const FOOT_BAND = CHAT_BAND;');
  });
});

describe('pairing: the light under the content\'s axis, its controls on calm ground', () => {
  it('a mound about the middle, the same on both sides', () => {
    expect(axisLight(0.5)).toBe(1);
    expect(axisLight(0)).toBeLessThan(AXIS_SIDE + 0.08);
    for (const u of [0.1, 0.25, 0.4]) {
      expect(axisLight(u)).toBeCloseTo(axisLight(1 - u), 9);
      expect(axisLight(u)).toBeLessThan(axisLight(u + 0.05));
    }
  });

  it('from just over the controls down the cells are under a half; the crest stands higher', () => {
    expect(calmRow(0)).toBeCloseTo(CALM_KEEP, 9);
    expect(calmRow(-80)).toBeCloseTo(CALM_KEEP, 9);
    expect(calmRow(CALM_GAP)).toBeCloseTo(CALM_KEEP, 9);
    expect(calmRow(CALM_GAP + CALM_RAMP)).toBe(1);
    expect(calmRow(300)).toBe(1);
    expect(CALM_KEEP).toBeLessThan(0.5);
  });

  it('both pairing fields name their controls, mirror their currents and fall to ink at the foot', () => {
    const pair = src('screens/Pair.tsx');
    expect(pair.match(/fine indicator axis="\.pair-actions" active=\{busy\} \/>/g)?.length).toBe(2);
    const f = src('ui/Field.tsx');
    // (cook r16: the source laid on after, capped at the light's own peak: tests/mobile-r16.test.ts)
    expect(f).toContain('base[i] *= axisLight((x + 0.5) / cols) * footK[y];');
    // (cook r16: the mirrored currents are in each cell's phase, `fillPhase`)
    expect(f).toContain('const mir = !!(live.current.band || live.current.axis);');
    expect(f).toContain('(mir ? 0.5 - Math.abs(nx - 0.5) : nx)');
  });
});

describe('the band follows a bar that moved without changing size', () => {
  it('the insets tell their listeners, and the Field shapes again only when its bar stands elsewhere', () => {
    const kb = src('lib/keyboard.ts');
    expect(kb).toContain('edgeSubs.forEach((f) => f());');
    expect(kb).toContain('export function onEdges(f: () => void) {');
    const f = src('ui/Field.tsx');
    expect(f).toMatch(/onEdges\(\(\) => \{\s+if \(edgeRaf\) return;\s+edgeRaf = requestAnimationFrame\(\(\) => \{\s+edgeRaf = 0;\s+if \(cutOf\(\) === cutRow\) return;\s+shape\(\);/);
    expect(f).toContain('offEdges();');
  });

  it('offline, the stage\'s light is low but the foot\'s band keeps its ink whole (a list\'s rows never read over its cells)', () => {
    const css = src('styles/home.css');
    expect(css).toContain('.home[data-offline] > .field:not(.foot-field) {\n  opacity: 0.38;');
    expect(css).not.toContain('.home[data-offline] > .field {');
  });
});

describe('the field\'s cost while a chat streams', () => {
  it('no draw sooner than FIELD_FRAME_MS after the last, but one that takes cells from under words', () => {
    const f = src('ui/Field.tsx');
    expect(f).toContain('export const FIELD_FRAME_MS = 30;');
    // (cook r15: and a send's first frames, tests/mobile-r15.test.ts)
    expect(f).toMatch(/const due = whole \|\| urgent \|\| \(at - drawnAt >= FIELD_FRAME_MS - 1 /);
    // a frame that is not due asks for the next one (nothing asked for is lost)
    expect(f).toMatch(/if \(!due\) \{\s+raf = requestAnimationFrame\(loop\);\s+return;/);
    // (cook r15: unless clearing the rows the cells left is enough for that frame, `cutFree`)
    expect(f).toContain('if (less && !(only && !live.current.hidden && cutFree())) urgent = true;');
    expect(f).toContain('if (!less || (only && cutFree())) return kick();');
  });

  it('the free ink is followed in steps, rounded down (never more room than there is)', () => {
    const f = src('ui/Field.tsx');
    expect(f).toContain('export const FREE_STEP = 16;');
    expect(f).toContain('freeEnd = Math.floor((barTop - el.getBoundingClientRect().top) / FREE_STEP) * FREE_STEP;');
  });

  it('a draw is timed only for a rig that asked', () => {
    expect(src('ui/Field.tsx')).toContain('if (!log) return drawNow();');
  });
});
