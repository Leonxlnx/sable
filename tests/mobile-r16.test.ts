/**
 * Cook r16 on the phone (critic r31): the pairing light's source is a glow, never a flame; the light rises behind the
 * pane's upper edge as a ramp, not a hem, and is dimmer under the pane than over it; the sheets are glass (one even
 * rim) with the field falling off before their edge and the chosen row a flat pill; a table fits its card (its cells
 * wrap, a code word breaks after its underscores), never a word cut at the edge. (The live row's kind:
 * tests/mobile-live-words.test.ts.)
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { AXIS_TOP_STEP, FOOT_KEEP, FOOT_RAMP, footFade, HOME_BAND, rimCell, RIM_EDGE, RIM_FULL, RIM_UNDER, SOURCE_KNEE, sourceCap } from '../mobile/src/lib/band';
import { SHEET_CELLS_UP, SHEET_EDGE, sheetCells, sheetTint } from '../mobile/src/lib/haze';
// (md.ts reaches the icons through the app's alias and is read as tests/phone-markdown.test.ts reads it: the root
// type-check does not resolve the app's own aliases)
vi.mock('@m/ui/icon-data', async () => await import('../mobile/src/ui/icon-data'));
const MD = '../mobile/src/lib/md';
const { tableBreaks } = (await import(/* @vite-ignore */ MD)) as { tableBreaks: (html: string) => string };

const src = (rel: string) => readFileSync(new URL(`../mobile/src/${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const rule = (css: string, sel: string) => {
  const i = css.indexOf(`${sel} {`);
  expect(i, sel).toBeGreaterThanOrEqual(0);
  return css.slice(i, css.indexOf('}', i));
};

describe('pairing: the source is a glow, never a flame (critic r31 P07k)', () => {
  it('the light with the source never passes the light’s own peak, and is untouched under the knee', () => {
    const peak = 0.8;
    for (let l = 0; l <= 3; l += 0.05) {
      expect(sourceCap(l, peak)).toBeLessThanOrEqual(peak + 1e-9);
      if (l <= SOURCE_KNEE * peak) expect(sourceCap(l, peak)).toBeCloseTo(l, 9);
    }
    // monotonic and smooth through the knee: no step in the light
    let last = 0;
    for (let l = 0; l <= 2; l += 0.01) {
      const v = sourceCap(l, peak);
      expect(v).toBeGreaterThanOrEqual(last);
      expect(v - last).toBeLessThanOrEqual(0.0101);
      last = v;
    }
    expect(sourceCap(0.5, 0)).toBe(0.5);
  });

  it('the Field lays the source on capped at the peak, and no cell of an axis screen takes the top step', () => {
    const f = src('ui/Field.tsx');
    expect(f).toContain('base[i] = sourceCap(base[i] * axisSource((x + 0.5) / cols, up), axisPeak);');
    expect(f).toContain('if (onAxisNow && k > AXIS_TOP_STEP) k = AXIS_TOP_STEP;');
    // the source is no longer multiplied in before the peak is known
    expect(f).not.toContain('* axisSource((x + 0.5) / cols, up) * footK[y]');
    expect(AXIS_TOP_STEP).toBe(2);
  });
});

describe('the pane’s crest: a ramp rising behind its upper edge, not a hem (critic r31 P01, P02, X04, X05)', () => {
  const share = (up: number, reach = 36) => {
    let n = 0;
    for (let i = 0; i < 2000; i++) if (rimCell(up, reach, 1, (i + 0.5) / 2000)) n++;
    return n / 2000;
  };
  it('fullest behind the pane, a part of it on the edge, thinning over it to nothing, no step anywhere', () => {
    expect(share(-RIM_UNDER)).toBeCloseTo(RIM_FULL, 2);
    expect(share(0)).toBeCloseTo(RIM_FULL * RIM_EDGE, 2);
    expect(RIM_EDGE).toBeLessThan(0.8);
    let last = share(-RIM_UNDER - 4);
    for (let up = -RIM_UNDER; up < 36; up += 2) {
      const s = share(up);
      expect(s).toBeLessThanOrEqual(last + 0.002);
      expect(last - s).toBeLessThan(0.05);
      last = s;
    }
    expect(share(36)).toBe(0);
    // a shoulder: a third of the way up more than half of the edge's share is left
    expect(share(12)).toBeGreaterThan(share(0) * 0.5);
  });

  it('over the edge no cell takes the brighter step (they lined the glass as a trim)', () => {
    for (let up = 0; up < 36; up += 1) for (let thr = 0; thr < 1; thr += 0.002) expect(rimCell(up, 36, 1.5, thr)).toBeLessThan(2);
  });

  it('home’s cells rise past the fringe, still under a row that ends `rise` px over the bar', () => {
    expect(HOME_BAND.cells).toBeGreaterThanOrEqual(24);
    expect(HOME_BAND.rise - HOME_BAND.cells).toBeGreaterThanOrEqual(10);
  });

  it('under the pane the light is dimmer than behind its upper part, never black (critic r31 P02)', () => {
    // the pane stands 32 px over the screen's foot and is some 100 px tall
    expect(footFade(16)).toBeLessThan(0.55);
    expect(footFade(32)).toBeLessThan(0.65);
    expect(footFade(110)).toBe(1);
    expect(footFade(0)).toBeCloseTo(FOOT_KEEP, 9);
    expect(FOOT_KEEP).toBeGreaterThanOrEqual(0.33);
    expect(FOOT_RAMP).toBeGreaterThan(90);
  });
});

describe('the sheets are glass (critic r31: "opaque grey slabs with no rim")', () => {
  it('one even hairline round the sheet, never brighter at the top; its sides run on below the screen', () => {
    const css = src('styles/sheets.css');
    const before = rule(css, '.sheet::before');
    expect(before).toContain('box-shadow: var(--rim-ring);');
    expect(before).toContain('inset: 0 0 -100lvh;');
    expect(before).not.toMatch(/gradient|inset 0 1px/);
    // the rim token is one even ring
    expect(src('styles/base.css')).toMatch(/--rim-ring: inset 0 0 0 1px rgb\(255 255 255 \/ 0\.\d+\);/);
  });

  it('a tablet’s sheet keeps the ring round all four corners', () => {
    const base = src('styles/base.css');
    const i = base.indexOf(':root .sheet::before {');
    expect(base.slice(i, base.indexOf('}', i))).toContain('border-radius: inherit;');
  });

  it('the chosen row is the flat pill and the check, no hairline', () => {
    const on = rule(src('styles/sheets.css'), '.mp-row[data-on]');
    expect(on).toContain('background-color: var(--fill-2);');
    expect(on).not.toContain('box-shadow');
  });

  it('the field falls off before the sheet’s edge: no cell on it, coming in over SHEET_EDGE px; the tint reaches it', () => {
    for (let x = 0; x < 400; x += 20) expect(sheetCells(0, x, 400)).toBe(0);
    expect(sheetCells(-2, 200, 400)).toBe(0);
    expect(sheetCells(4, 200, 400)).toBeLessThan(sheetCells(SHEET_EDGE, 200, 400) * 0.3);
    // the fullest cells stand clear over the edge, and none at the strip's top
    let best = 0;
    let at = 0;
    for (let up = 0; up < SHEET_CELLS_UP; up++) {
      const d = sheetCells(up, 200, 400);
      if (d > best) (best = d), (at = up);
    }
    expect(at).toBeGreaterThan(10);
    expect(sheetCells(SHEET_CELLS_UP, 200, 400)).toBe(0);
    expect(sheetTint(0, 200, 400)).toBeGreaterThan(0);
  });
});

describe('a table fits its card: never a word cut at the edge (critic r31 M06-end)', () => {
  it('a code word in a cell breaks after its underscores, slashes and dots; nothing is added to its text', () => {
    const html = '<table><tr><td><code>too_many_attempts</code></td><td><code>src/a.ts</code></td></tr></table>';
    const out = tableBreaks(html);
    expect(out).toContain('<code>too_<wbr>many_<wbr>attempts</code>');
    expect(out).toContain('<code>src/<wbr>a.<wbr>ts</code>');
    expect(out.replace(/<wbr>/g, '')).toBe(html);
  });

  it('only inside a table, never at a word’s end', () => {
    const p = '<p><code>too_many_attempts</code></p>';
    expect(tableBreaks(p)).toBe(p);
    expect(tableBreaks('<table><tr><td><code>a_</code></td></tr></table>')).toBe('<table><tr><td><code>a_</code></td></tr></table>');
    expect(tableBreaks('<p>a</p><table><tr><td><code>x_y</code></td></tr></table><p><code>x_y</code></p>')).toBe('<p>a</p><table><tr><td><code>x_<wbr>y</code></td></tr></table><p><code>x_y</code></p>');
  });

  it('the cells wrap at their words (a scroll stays only for a table whose narrowest columns pass the card)', () => {
    const css = src('styles/chat.css');
    const cell = rule(css, '.md-table th,\n.md-table td');
    expect(cell).toContain('white-space: normal;');
    expect(cell).not.toContain('nowrap');
    expect(rule(css, '.md-table code')).toContain('white-space: normal;');
    expect(css).toContain('overflow-x: auto;');
    expect(src('lib/md.ts')).toContain('unbracketFiles(tableBreaks(');
  });
});

describe('smaller gaps of the critic (cook r16)', () => {
  it('where new chats start: the plain check in the row’s ink, no ivory disc (X01-accounts)', () => {
    const on = rule(src('styles/screens.css'), '.ac-start[data-on] .ac-dot');
    expect(on).toContain('background: none;');
    expect(on).toContain('color: var(--text-2);');
    expect(on).not.toContain('var(--text);');
  });

  it('a question’s bars stand in a middle column of their own (P05b; measured in mobile-edges-r10)', () => {
    const head = rule(src('styles/sheets.css'), '.q-head');
    expect(head).toContain('grid-template-columns: 1fr auto 1fr;');
  });
});

describe('the field draws cheaper at 120 Hz (cook r16, second part)', () => {
  it('no sine per cell per draw: each cell’s phase is kept as sine and cosine and turned by the clock', () => {
    const f = src('ui/Field.tsx');
    expect(f).toContain('const band = Math.max(0, 0.5 + 0.5 * (phS[i] * turnC - phC[i] * turnS));');
    expect(f).not.toMatch(/Math\.sin\([^)]*- t \* 0\.3\)/);
    expect(f.match(/\(0\.8 \+ 0\.4 \* \(frS\[i\] \* turnC - frC\[i\] \* turnS\)\)/g)?.length).toBe(2);
    // the same streak as before, to float precision
    for (const a of [0, 0.7, 3.1, 9.4, 17.2]) for (const t of [0, 1.3, 40.7]) {
      const turned = Math.sin(a) * Math.cos(t * 0.3) - Math.cos(a) * Math.sin(t * 0.3);
      expect(Math.abs(turned - Math.sin(a - t * 0.3))).toBeLessThan(1e-9);
    }
  });

  it('a chat’s wave is worked out only near its ring, where its crest and trough are over a ten millionth', () => {
    const f = src('ui/Field.tsx');
    expect(f).toContain("const ringIn = waveR - (kind === 'send' ? 0.29 : 0.22);");
    expect(f).toContain('const ringOut = waveR + 0.22;');
    expect(f).toContain('if (!stage && (d < ringIn || d > ringOut)) waveHere = 0;');
    // at the bounds what is left out is under 1.2e-7
    expect(Math.exp(-((0.22 / 0.055) ** 2))).toBeLessThan(1.2e-7);
    expect(Math.exp(-(((0.29 - 0.09) / 0.05) ** 2))).toBeLessThan(1.2e-7);
  });
});
