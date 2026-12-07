/**
 * Cook r17 on the phone (critic r35): a table in the conversation has its final layout from its first row. A cell
 * never wraps (a figure, a short word and a code name stand whole), a table wider than its card scrolls sideways in
 * its well under a soft edge where more is, and only a prose cell wraps, at its spaces, in a box of a fixed width,
 * so no row that arrives later changes an earlier one. (Its layout in a real page: tests/mobile-edges-r10.test.ts.)
 * The press: the field's first draw of a send is drawn ahead and split over two frames, and the turn a send starts has
 * its live line in the commit that takes the stand-in's place.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { halfRows, WARM_MAX, WARM_WAVE, warmDone } from '../mobile/src/lib/field-press';
import { beatCell, CHAT_BAND, HILL_LOW, HOME_BAND, RIM_CALM, RIM_CREST, RIM_EDGE, RIM_FULL, RIM_HILL, RIM_IN, rimCell, rimHill, rimOver } from '../mobile/src/lib/band';
import { groupTurns, shapeOf } from '../mobile/src/lib/turns';
// (md.ts reaches the icons through the app's alias and is read as tests/phone-markdown.test.ts reads it: the root
// type-check does not resolve the app's own aliases)
vi.mock('@m/ui/icon-data', async () => await import('../mobile/src/ui/icon-data'));
const MD = '../mobile/src/lib/md';
const { tablePlan, renderMarkdown, PROSE_CHARS, PROSE_BOX } = (await import(/* @vite-ignore */ MD)) as {
  tablePlan: (html: string) => string;
  renderMarkdown: (t: string, streaming?: boolean) => string;
  PROSE_CHARS: number;
  PROSE_BOX: number;
};

const src = (rel: string) => readFileSync(new URL(`../mobile/src/${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const rule = (css: string, sel: string) => {
  const i = css.indexOf(`${sel} {`);
  expect(i, sel).toBeGreaterThanOrEqual(0);
  return css.slice(i, css.indexOf('}', i));
};

const HEAD = '| Code | Status | Meaning | Client should |\n|---|:-:|---|---|\n';
const ROWS = [
  '| `missing_token` | 401 | No cookie or bearer header | Redirect to login |',
  '| `invalid_session` | 401 | Unknown token | Redirect to login |',
  '| `session_expired` | 401 | TTL elapsed with no activity | Re-authenticate, keep the draft |',
  '| `session_revoked` | 401 | Logged out elsewhere | Redirect to login |',
  '| `too_many_attempts` | 429 | Login rate limit hit | Wait for `Retry-After` |',
];
/** Each body row's cells: whether they are prose. */
const plan = (html: string) =>
  [...html.matchAll(/<tr>\s*((?:<td[\s\S]*?<\/td>\s*)+)<\/tr>/g)].map((r) => [...r[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((c) => c[1].startsWith('<span class="md-prose">')));

describe('a table has its final layout from its first row (critic r35 M06-sheet, m120__M06-end)', () => {
  it('a cell never wraps: no break is put into a code name, and a figure stands whole', () => {
    const css = src('styles/chat.css');
    expect(rule(css, '.md-table th,\n.md-table td')).toContain('white-space: nowrap;');
    expect(rule(css, '.md-table code')).toContain('white-space: nowrap;');
    const html = renderMarkdown(HEAD + ROWS.join('\n'));
    expect(html).not.toContain('<wbr');
    expect(html).toContain('<code>too_many_attempts</code>');
    expect(html).toMatch(/<td[^>]*>401<\/td>/);
  });

  it('only a prose cell wraps: longer than PROSE_CHARS with a space, in a box of one fixed width, at its spaces', () => {
    const long = 'a'.repeat(PROSE_CHARS - 5) + ' word';
    expect(long.length).toBe(PROSE_CHARS);
    const cell = (c: string) => `<table><tbody><tr><td>${c}</td></tr></tbody></table>`;
    expect(tablePlan(cell(long))).toBe(cell(long));
    expect(tablePlan(cell(long + 's'))).toBe(cell(`<span class="md-prose">${long}s</span>`));
    // one long word has no space to wrap at: it stays on its line
    expect(tablePlan(cell('x'.repeat(60)))).toBe(cell('x'.repeat(60)));
    // marks and entities do not count as words
    expect(tablePlan(cell('<code>a &amp; b</code> <strong>and more</strong>'))).toBe(cell('<code>a &amp; b</code> <strong>and more</strong>'));
    // a head's cell is never prose, and nothing outside a table is touched
    const th = `<table><thead><tr><th>${long} and more words</th></tr></thead></table>`;
    expect(tablePlan(th)).toBe(th);
    expect(tablePlan(`<p>${long} and more</p>`)).toBe(`<p>${long} and more</p>`);
    const box = rule(src('styles/chat.css'), '.md-prose');
    expect(box).toContain(`width: ${PROSE_BOX}ch;`);
    expect(box).toContain('white-space: normal;');
    expect(box).toContain('overflow-wrap: normal;');
  });

  it('the plan after the last row is the plan after the first: a row that arrives changes no earlier row', () => {
    const whole = plan(renderMarkdown(HEAD + ROWS.join('\n')));
    expect(whole).toHaveLength(5);
    expect(whole.flat().filter(Boolean)).toHaveLength(1);
    expect(whole[2][3]).toBe(true);
    for (let n = 1; n <= ROWS.length; n++) {
      // as it streams (the newest block, not cached) and settled
      expect(plan(renderMarkdown(HEAD + ROWS.slice(0, n).join('\n'), true))).toEqual(whole.slice(0, n));
      expect(plan(renderMarkdown(HEAD + ROWS.slice(0, n).join('\n')))).toEqual(whole.slice(0, n));
    }
  });

  it('a wide table scrolls in its well with a soft edge where more is, at either end', () => {
    const css = src('styles/chat.css');
    expect(css).toMatch(/\.md-table-in \{[^}]*overflow-x: auto;/);
    expect(rule(css, '.md-table::before')).toContain('opacity: 0;');
    expect(rule(css, '.md-table::before')).toContain('pointer-events: none;');
    expect(css).toMatch(/\.md-table::before \{\s*animation: md-edge-start linear both;\s*animation-timeline: --md-x;/);
    expect(css).toMatch(/@keyframes md-edge-start \{\s*0% \{\s*opacity: 0;/);
  });
});

describe('the press at 120 Hz: nothing of the field falls into its frames whole (critic r35 m120__M06-tiles)', () => {
  it('the first draw of a send is two halves: together exactly the rows of the draw, no row twice', () => {
    const cases: [number, number][][] = [[[120, 304]], [[40, 60], [200, 304]], [[0, 1]], [[10, 13], [20, 20], [30, 37]], []];
    for (const drawn of cases) {
      const a = halfRows(drawn, 1);
      const b = halfRows(drawn, 2);
      const rows = (rs: [number, number][]) => rs.flatMap(([y0, y1]) => Array.from({ length: y1 - y0 }, (_, i) => y0 + i));
      expect([...rows(a), ...rows(b)]).toEqual(rows(drawn));
      expect(Math.abs(rows(a).length - rows(b).length)).toBeLessThanOrEqual(1);
    }
    const f = src('ui/Field.tsx');
    // the first half in the frame the hold ends, the second with the next frame, before anything else is weighed
    expect(f).toContain("if (beat && beat.kind === 'send' && splitFor !== beat && !whole && !urgent) {");
    expect(f.indexOf('if (splitNext) {')).toBeLessThan(f.indexOf('const due = whole || urgent'));
    expect(f).toContain('const drawn = part ? halfRows(every, part) : every;');
  });

  it('the branch of the wave is drawn ahead: a wave that moves no cell, nothing put on the canvas, in idle time', () => {
    // no cell of a beat at the warm wave, whatever the crest and the threshold
    for (let bay = 0; bay < 1; bay += 1 / 16) expect(beatCell(1, WARM_WAVE, 1, 1, bay)).toBe(beatCell(1, 0, 1, 1, bay));
    expect(warmDone([])).toBe(false);
    expect(warmDone([21])).toBe(false);
    // the engine still settling: on; settled: done; never more than WARM_MAX
    expect(warmDone([21, 40])).toBe(false);
    expect(warmDone([21, 9])).toBe(true);
    expect(warmDone([9, 8.5])).toBe(true);
    expect(warmDone(Array.from({ length: WARM_MAX }, (_, i) => 5 * 2 ** i))).toBe(true);
    const f = src('ui/Field.tsx');
    expect(f).toMatch(/if \(warm\) return;\s+if \(\(whole \|\| all\) && !part\) ctx\.putImageData\(img, 0, 0\);/);
    expect(f).toContain('if (beat || raf) return;');
    expect(f).toContain('window.requestIdleCallback(fn, { timeout: 1200 })');
    expect(f).toContain("document.removeEventListener('input', onTyped, { capture: true });");
  });

  it('the turn a send starts is the running one from the frame its row is there, also before the chat says it works', () => {
    // the row as sent, the chat still idle: with the send still standing as on its way the turn runs (its live line shows)
    const ids = ['a'];
    const shape = shapeOf({ id: 'a', type: 'user', text: 'Explain', ts: 1, state: 'sent' } as never);
    expect(shape).toBe('U');
    expect(groupTurns(ids, shape, false).groups.at(-1)).toMatchObject({ kind: 'turn', state: 'done' });
    expect(groupTurns(ids, shape, true).groups.at(-1)).toMatchObject({ kind: 'turn', state: 'running' });
    const chat = src('screens/Chat.tsx');
    expect(chat).toContain('const bridging = !!entry && !standIn;');
    expect(chat).toContain('groupTurns(roots, shape, busy || bridging, checkOf)');
  });
});

describe('the crest over a pane: light, not a stitched edge (critic r35 P01, X04-newchat, X05-search)', () => {
  const share = (up: number, reach: number) => {
    let n = 0;
    for (let i = 0; i < 2000; i++) if (rimCell(up, reach, 1, (i + 0.5) / 2000)) n++;
    return n / 2000;
  };
  it('calm ink right over the rim: no cell on the edge or for 12 px over it (30 device px and more), whatever the grain', () => {
    expect(RIM_CALM * 2.625).toBeGreaterThanOrEqual(30);
    for (const reach of [HOME_BAND.cells, CHAT_BAND.cells, 20]) for (let up = 0; up < RIM_CALM; up += 0.5) for (const thr of [0, 0.001, 0.2]) expect(rimCell(up, reach, 1.5, thr)).toBe(0);
    // and under the edge the ramp comes in from nothing, so no row of cells lines the glass
    expect(rimCell(-0.5, 38, 1.5, 0.05)).toBe(0);
    expect(share(-RIM_IN, 38)).toBeGreaterThan(RIM_FULL * RIM_EDGE - 0.01);
  });

  it('over the calm a low crest and a long feather: no step, no row with more than a seventh lit, nothing at the reach', () => {
    const reach = HOME_BAND.cells;
    let last = 0;
    let peak = 0;
    let peakAt = 0;
    for (let up = RIM_CALM; up <= reach; up += 1) {
      const s = share(up, reach);
      expect(Math.abs(s - last)).toBeLessThan(0.05);
      if (s > peak) [peak, peakAt] = [s, up];
      last = s;
    }
    expect(last).toBe(0);
    expect(peak).toBeLessThan(1 / 7);
    expect(peak).toBeGreaterThan(0.06);
    expect(peak).toBeLessThanOrEqual(RIM_FULL * RIM_CREST);
    // the crest stands in the lower third of the cells' room, the feather takes the rest: 18 px and more on home
    expect(peakAt - RIM_CALM).toBeLessThan((reach - RIM_CALM) / 3);
    expect(reach - peakAt).toBeGreaterThanOrEqual(18);
    // falling all the way from the crest
    for (let up = peakAt + 1; up <= reach; up += 1) expect(rimOver(up, reach)).toBeLessThanOrEqual(rimOver(up - 1, reach));
    // a rise no taller than the calm has no cell over the edge at all
    expect(rimOver(8, RIM_CALM)).toBe(0);
  });

  it('the feather has room at every column (the hill alone left 3 px of cells over the calm), and ends at the ink', () => {
    expect(HOME_BAND.cells).toBe(HOME_BAND.rise);
    expect(rimHill(1)).toBe(1);
    expect(rimHill(HILL_LOW)).toBeCloseTo(RIM_HILL + (1 - RIM_HILL) * HILL_LOW, 9);
    expect(HOME_BAND.cells * rimHill(HILL_LOW) - RIM_CALM).toBeGreaterThanOrEqual(16);
    const f = src('ui/Field.tsx');
    expect(f).toContain('k = rimCell(upBar, cellsUp * rimHill(hillCols[x]),');
    expect(f).toContain('Math.max(cellsUp * (hillCols.length ? rimHill(hillCols[x]) : 1),');
  });
});
