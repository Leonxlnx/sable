import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { DiffHunk, FileDiff } from '@shared/protocol';
import { hiddenRuns, indentOf, INDENT_MAX } from '../src/components/DiffView';
import { REPORT_WIDGET } from '../server/providers/demo-widgets';

/**
 * Desk round 17 (`cook/briefs/desk-r17.md`, the r27 critic): a diff's hidden runs in the gutter's numbers and a
 * wrapped line's hanging step, an opened turn's checkpoints without a second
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

describe('an opened turn says Worked once', () => {
  const css = read('src/features/timeline/timeline.css');
  it('a checkpoint one level in drops the word and stands a tone under the turn’s line', () => {
    // Round 18: the bare word goes with it when no time is known, and the line stands in the turn's own --text-3 (desk-r18.test.ts).
    expect(css).toMatch(/\.fold-run\.nest \.work-word,\s*\.fold-run\.nest \.work-label\[data-bare\] \{\s*display: none;/);
    expect(rule(css, '.fold-run.nest .work-line .work-time')).toContain('color: var(--text-3)');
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
