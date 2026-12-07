import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { DiffHunk, FileDiff } from '@shared/protocol';
import { hiddenRuns, indentOf, INDENT_MAX } from '../src/components/DiffView';
import { HORIZON_ZOOM_MIN, horizonOf, horizonZoom } from '../src/art/field';
import { PICTURE_HORIZON_CHAT, PICTURE_HORIZON_HOME } from '../src/art/ground';
import { REPORT_WIDGET } from '../server/providers/demo-widgets';

/**
 * Desk round 17 (`cook/briefs/desk-r17.md`, the r27 critic): a diff's hidden runs in the gutter's numbers and a
 * wrapped line's hanging step, a picture's horizon under the dock, an opened turn's checkpoints without a second
 * "Worked", and a Demo report whose figures agree.
 */
const read = (p: string) => readFileSync(p, 'utf8');
const rule = (css: string, sel: string) => {
  const i = css.indexOf(`${sel} {`);
  return i < 0 ? '' : css.slice(i, css.indexOf('}', i));
};
const diff = (hunks: DiffHunk[], status: FileDiff['status'] = 'modified'): FileDiff => ({ path: 'a.ts', status, additions: 0, deletions: 0, hunks });
const hunk = (oldStart: number, oldLines: number, newStart: number, newLines: number): DiffHunk => ({ oldStart, oldLines, newStart, newLines, lines: [] });

describe('a hidden run is counted in the gutter’s numbers', () => {
  it('names the new file’s lines between the hunks round it (r27 D04: "Lines 5–7" between 5 and 9)', () => {
    // A hunk adds one line after line 1: old 1..5 is new 1..6, so old 6..8 is new 7..9 (old 5–7 was what it said before).
    const d = diff([hunk(1, 5, 1, 6), hunk(9, 2, 10, 2), hunk(18, 3, 20, 4)]);
    // The first hunk ends on new 6, the second starts on new 10: 7–9 lie between; then 12–19.
    expect(hiddenRuns(d)).toEqual([null, 'Lines 7–9 unchanged', 'Lines 12–19 unchanged']);
  });

  it('says one line as one, and nothing where the hunks touch', () => {
    expect(hiddenRuns(diff([hunk(1, 3, 1, 3), hunk(5, 2, 5, 2), hunk(7, 1, 7, 1)]))).toEqual([null, 'Line 4 unchanged', null]);
  });

  it('a run before the first hunk starts at line 1', () => {
    expect(hiddenRuns(diff([hunk(4, 3, 4, 4)]))).toEqual(['Lines 1–3 unchanged']);
  });

  it('a pure insertion or removal points at the line before it (unified convention)', () => {
    // "@@ -5,0 +6,2 @@": two lines after old line 5. Before 0.3.13 no run was shown before such a hunk.
    expect(hiddenRuns(diff([hunk(5, 0, 6, 2), hunk(9, 1, 12, 1)]))).toEqual(['Lines 1–5 unchanged', 'Lines 8–11 unchanged']);
    // "@@ -6,2 +5,0 @@": old 6 and 7 removed after new line 5.
    expect(hiddenRuns(diff([hunk(6, 2, 5, 0), hunk(12, 1, 10, 1)]))).toEqual(['Lines 1–5 unchanged', 'Lines 6–9 unchanged']);
  });

  it('a new file has no run; a file that is gone counts in its old numbers', () => {
    expect(hiddenRuns(diff([hunk(0, 0, 1, 4)], 'added'))).toEqual([null]);
    expect(hiddenRuns(diff([hunk(1, 4, 0, 0)], 'deleted'))).toEqual([null]);
    expect(hiddenRuns(diff([hunk(3, 2, 0, 0)], 'deleted'))).toEqual(['Lines 1–2 unchanged']);
  });

  it('is the one rule DiffView builds its separators with (the Changes tab, an edit step, a review)', () => {
    const src = read('src/components/DiffView.tsx');
    expect(src).toContain('const gaps = hiddenRuns(diff);');
    expect(src).not.toMatch(/Lines \$\{prevEnd\}/);
  });
});

describe('a wrapped line in the side panel', () => {
  it('reads its own indent, tabs at the body’s tab size, held for deep lines', () => {
    expect(indentOf('const a = 1;')).toBe(0);
    expect(indentOf('    this.ttlMs = x;')).toBe(4);
    expect(indentOf('\t\treturn;')).toBe(4);
    expect(indentOf(' '.repeat(40) + 'x')).toBe(INDENT_MAX);
  });

  it('goes on a clear step past the line’s own indent, with no mark beside it', () => {
    const code = rule(read('src/features/rail/rail.css'), '.ch-diff .dv-code');
    expect(code).toContain('--hang: calc(var(--ind, 0ch) + 4ch)');
    expect(code).toContain('padding-left: var(--hang)');
    expect(code).toContain('text-indent: calc(-1 * var(--hang))');
    // A hairline down the continuation read as the code's own `|` (round 17's first try): none.
    expect(code).not.toContain('background');
    expect(read('src/components/DiffView.tsx')).toContain("style={indentStyle(row.text)}");
  });
});

/** A picture `h` rows tall whose rows have the light `f(v)` (v 0 at the top, 1 at the foot). */
const picture = (f: (v: number) => number, w = 8, h = 240) => {
  const lum = new Float32Array(w * h);
  for (let y = 0; y < h; y++) lum.fill(f(y / h), y * w, (y + 1) * w);
  return { w, h, lum };
};

describe('a picture’s horizon lies under the dock', () => {
  // The harness's dusk: a dark sky that warms down to a band of light at about 0.62, ridges darker under it.
  const dusk = (v: number) => (v < 0.4 ? 0.02 + 0.05 * v : v < 0.62 ? 0.04 + ((v - 0.4) / 0.22) ** 2 * 0.36 : Math.max(0.06, 0.4 - (v - 0.62) * 1.6));

  it('finds where the band’s light begins, and nothing in an even picture or a lit sky', () => {
    const edge = horizonOf(picture(dusk));
    expect(edge).toBeGreaterThan(0.48);
    expect(edge).toBeLessThan(0.56);
    expect(horizonOf(picture(() => 0.2))).toBe(0);
    // Leaves under a pale sky (the light at the top): no horizon to move.
    expect(horizonOf(picture((v) => 0.5 - 0.3 * v))).toBe(0);
    // A faint swell (less than HORIZON_RISE over the sky) is no horizon either.
    expect(horizonOf(picture((v) => 0.02 + 0.04 * Math.exp(-(((v - 0.6) / 0.05) ** 2))))).toBe(0);
  });

  it('zooms the picture on its top edge so the edge lies where it is asked, within HORIZON_ZOOM_MIN', () => {
    // A chat 884 px tall: the dock's top 112 px over the stage's foot.
    const at = PICTURE_HORIZON_CHAT[0] + PICTURE_HORIZON_CHAT[1] / 884;
    const edge = 0.5;
    const z = horizonZoom(edge, at);
    expect(0.01 + at * z).toBeCloseTo(edge, 6);
    expect(horizonZoom(0.3, at)).toBe(HORIZON_ZOOM_MIN);
    // Already as low as asked (or lower): framed as before.
    expect(horizonZoom(0.9, 0.8)).toBe(0);
    expect(horizonZoom(0, at)).toBe(0);
    // Home: under the composer's row, a share of the stage (the same in Settings' preview).
    expect(PICTURE_HORIZON_HOME[1]).toBe(0);
    expect(PICTURE_HORIZON_HOME[0]).toBeGreaterThan(0.58);
  });

  it('is asked for by the chat’s ground and home, and `imageTop` keeps its precedence', () => {
    const b = read('src/art/Backdrop.tsx');
    expect(b).toContain('imageHorizon={wantsImage && !mini ? PICTURE_HORIZON_CHAT : null}');
    expect(b).toContain('imageHorizon={homePicture ? PICTURE_HORIZON_HOME : null}');
    const f = read('src/art/field.ts');
    expect(f).toContain('if (!this.imgTop && this.px && s.imageHorizon) this.imgTop = horizonZoom(');
    // A change of the zoom draws the picture again (the still look's key reads the zoom in use).
    expect(f).toContain('s.imageColour ?? 0, this.imgTop,');
  });
});

describe('an opened turn says Worked once', () => {
  const css = read('src/features/timeline/timeline.css');
  it('a checkpoint one level in drops the word and stands a tone under the turn’s line', () => {
    expect(rule(css, '.fold-run.nest .work-word')).toContain('display: none');
    expect(rule(css, '.fold-run.nest .work-line')).toContain('color: var(--text-4)');
    expect(read('src/features/timeline/TurnView.tsx')).toContain('<span className="work-word">Worked </span>');
  });

  it('the opened block is one container: no bracket is cut short', () => {
    expect(css).not.toMatch(/\.tg > \.fold-text\.nest::before \{\s*bottom: 12px/);
    expect(css).not.toMatch(/\.tg > \.fold-text\.nest \+ \.fold-run\.nest::before \{\s*top: 19px/);
    expect(rule(css, '.tg > .tl-fold.nest::before')).toMatch(/top: 0;\s*bottom: 0;/);
  });
});

describe('the Demo’s report agrees with itself and its turn', () => {
  const figures = (re: RegExp) => [...REPORT_WIDGET.matchAll(re)].map((m) => Number(m[1]));
  it('the Lines card is the table’s sum, in the stat’s ink with the coloured split small under it', () => {
    const add = figures(/<span class="rw-l"><span class="rw-add">\+(\d+)<\/span>/g);
    const del = figures(/<span class="rw-l"><span class="rw-del">−(\d+)<\/span>/g);
    const [a, d] = [add.reduce((s, n) => s + n, 0), del.reduce((s, n) => s + n, 0)];
    expect(REPORT_WIDGET).toContain(`<span class="stat-label">Lines changed</span><span class="stat-value">${a + d}</span><span class="rw-split"><span class="rw-add">+${a}</span> <span class="rw-del">−${d}</span></span>`);
    expect(REPORT_WIDGET).not.toMatch(/stat-value"><span class="rw-/);
  });

  it('names no time or step count of its own, and its routes are the grep’s hits', () => {
    expect(REPORT_WIDGET).not.toMatch(/minutes|steps/);
    const src = read('server/providers/demo-widgets.ts');
    const wrap = src.slice(src.indexOf('export const wrapUp'));
    const hits = wrap.slice(0, wrap.indexOf(']);')).match(/res\.status\(\d+\)\.json/g)?.length;
    expect(REPORT_WIDGET).toContain(`<span class="stat-value">${hits}</span>`);
    expect(REPORT_WIDGET).toContain(`<em>${hits} of ${hits} routes</em>`);
  });
});
