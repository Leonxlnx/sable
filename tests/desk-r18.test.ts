import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CALM_KNEE, CALM_SLOPE, DONE_TROUGH, Field, FOOT_FALL, FOOT_KEEP, footEdge, groundBand, pictureCalm } from '../src/art/field';

/**
 * Desk round 18 (`cook/briefs/desk-r18.md`, the r31 critic): no capsule of ink over the dock, the band falling off
 * before the stage's foot, a picture's bright horizon calmed behind the column only, one form for a checkpoint's line.
 */
const read = (p: string) => readFileSync(p, 'utf8');
const rule = (css: string, sel: string) => {
  const i = css.indexOf(`${sel} {`);
  return i < 0 ? '' : css.slice(i, css.indexOf('}', i));
};

describe('away from the end the cover lies over the column alone', () => {
  const css = read('src/features/timeline/timeline.css');

  it('ends just past the column with straight sides, no capsule over the band (r31 D02c, G-gallery)', () => {
    for (const sel of ['.tl::after', '.tl-jump-pair::before']) {
      const r = rule(css, sel);
      // 6 px since round 19 (desk-r19.test.ts): at 24 px its shoulders still showed past the pane at 1920.
      expect(r).toContain('width: min(calc(var(--column) + 12px), 100%)');
      // The sides are quarter ellipses, never the 60 or 120 px reach of the old rounded ends.
      expect(r).not.toMatch(/radial-gradient\((60|120)px/);
      expect(r.match(/radial-gradient\(6px \d+px at (0|100)% 100%/g)).toHaveLength(2);
      expect(r).not.toMatch(/mask|animation/);
    }
  });
});

describe('the turn’s end lands on the band’s own light', () => {
  it('has no trough behind the done beat’s crest: no band of ink between the landing crest and the pane (r31 S03b)', () => {
    expect(DONE_TROUGH).toBe(0);
    expect(read('src/art/field.ts')).toContain('this.front(cx, cy + R, r, 0.26, 0.06, amp, -0.02, false, false, DONE_TROUGH);');
  });

  it('lifts what the column lets through without the bloom: the crest never lights the void as a bar in mid-air', () => {
    const src = read('src/art/field.ts');
    expect(src).toMatch(/colBeat = colK;\s+if \(open > 0\) colK \+= \(1 - colK\) \* open;/);
    expect(src).toContain('(colK >= 0 ? (colBeat >= 0 ? colBeat : colK) : 1) * (this.colD > 0 ? 1 - this.glassAt(px, py) : 1)');
  });
});

describe('the band falls off before the stage’s foot', () => {
  it('keeps all of itself above FOOT_FALL of the column’s foot and FOOT_KEEP on the edge, easing between', () => {
    expect(footEdge(1)).toBe(1);
    expect(footEdge(FOOT_FALL)).toBe(1);
    expect(footEdge(0)).toBeCloseTo(FOOT_KEEP, 9);
    expect(footEdge(-0.01)).toBeCloseTo(FOOT_KEEP, 9);
    let last = 0;
    for (let u = 0; u <= FOOT_FALL; u += FOOT_FALL / 20) {
      const k = footEdge(u);
      expect(k).toBeGreaterThanOrEqual(last - 1e-12);
      last = k;
    }
    // 60 px of a 180 px foot.
    expect(FOOT_FALL * 180).toBeGreaterThan(50);
    expect(FOOT_FALL * 180).toBeLessThan(80);
  });

  it('so the band’s light peaks above the stage’s lower edge, behind the pane, not on the last row (r31 T02, T03)', () => {
    const H = 1180;
    const foot = 180 / H;
    const at = (px: number) => groundBand(0.5, 1 - px / H, 820 / H) * footEdge(px / H / foot);
    // The last rows under the pane against 60 px up (the pane's lower half).
    expect(at(4)).toBeLessThan(at(60) * 0.6);
    expect(at(12)).toBeLessThan(at(60));
    // Above the fall nothing changes.
    expect(at(120)).toBe(groundBand(0.5, 1 - 120 / H, 820 / H));
    expect(read('src/art/field.ts')).toContain('* near * footEdge((1 - py) / this.colFootH);');
  });
});

describe('a chat’s picture is calmed behind the column only', () => {
  it('keeps what is under the knee and slows what is over it', () => {
    expect(pictureCalm(0.1)).toBe(0.1);
    expect(pictureCalm(CALM_KNEE)).toBe(CALM_KNEE);
    expect(pictureCalm(0.7)).toBeCloseTo(CALM_KNEE + (0.7 - CALM_KNEE) * CALM_SLOPE, 9);
    expect(pictureCalm(0.7)).toBeLessThan(0.3);
    // Monotonic: a brighter part is never darker than a dimmer one.
    expect(pictureCalm(0.9)).toBeGreaterThan(pictureCalm(0.6));
  });

  it('is nowhere without a picture or a column (home, a pattern): the margins and home are as before', () => {
    const look = { variant: 'streaks', palette: 'forest', focus: [0.5, 0.5], gain: 1.6, speed: 0, seed: 3.7, full: true, react: 0, column: [392 / 900, 110 / 900, 0.82, 180 / 900, 0.18] } as never;
    const f = new Field(look);
    f.step(look, 0, 1.6);
    expect(f.calmAt(0.8, 0.5)).toBe(0);
    const src = read('src/art/field.ts');
    // Where it applies: behind the text (from CALM_FROM of the column's hold), not in the foot, not in the bloom.
    expect(src).toContain('let w = sstep(CALM_FROM, CALM_WHOLE, 1 - this.columnAt(px));');
    expect(src).toContain('w *= 1 - this.footAt(py);');
    expect(src).toContain('if (!(this.sides > 0) || this.colD <= 0 || !this.px) return 0;');
    // The picture's own colour is scaled as a whole (its hue kept), for Soft and Dither alike (Field.pictureAt).
    expect(src).toContain('const calm = this.calmAt(px, py);');
    expect(src).toContain('const f = 1 - calm * (1 - pictureCalm(l) / l);');
  });
});

describe('one form for a checkpoint’s line one level in', () => {
  it('drops the bare word when no time is known ("1 step"), and stands in --text-3', () => {
    const view = read('src/features/timeline/TurnView.tsx');
    expect(view).toContain('const bare = !thought && !took && run.count > 0;');
    expect(view).toContain('<span className="work-label num" data-bare={bare || undefined}>');
    const css = read('src/features/timeline/timeline.css');
    expect(css).toMatch(/\.fold-run\.nest \.work-word,\s*\.fold-run\.nest \.work-label\[data-bare\] \{\s*display: none;/);
    expect(rule(css, '.fold-run.nest .work-label[data-bare] + .work-time::before')).toContain('display: none');
    expect(rule(css, '.fold-run.nest .work-line .work-time')).toContain('color: var(--text-3)');
    expect(css).not.toMatch(/\.fold-run\.nest \.work-line \{\s*color: var\(--text-4\)/);
  });

  it('the phone reads the same rows the same way', () => {
    const tsx = read('mobile/src/screens/Timeline.tsx');
    expect(tsx).toContain('const bare = !thought && !took && run.count > 0;');
    expect(tsx).toContain('<span className="work-title" data-bare={bare || undefined}>');
    const css = read('mobile/src/styles/chat.css');
    expect(css).toContain(':is(.tp, .tp-in)[data-nest] .work:not([data-live]) .work-title[data-bare] {');
    expect(css).toContain(':is(.tp, .tp-in)[data-nest] .work:not([data-live]) .work-title[data-bare] + .work-meta::before {');
  });
});

describe('amber means waiting on you, also in the Demo’s widgets', () => {
  it('the latency widget marks a route over budget by its dithered overrun and the dashed budget line, no amber dot', () => {
    const src = read('server/providers/demo-widgets.ts');
    expect(src).not.toContain('.lw-val.is-over::before');
    expect(src).toContain('.lw-budget{');
    expect(src).toContain('.lw-over{');
  });
});
