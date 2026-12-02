import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

// "ResizeObserver loop completed with undelivered notifications" (1 to 6 a run in round 2): the dock's
// observer wrote --dock-h, which also sized the band of light (`.session-light`), a box the field's own
// observer watches higher in the tree, after that observer had been served. Measured headlessly over the
// round-2 scenes (scratch/n16/probe.mjs ro: limit cards, panel tabs, widgets, resizes): 6 to 7 loops a
// run before, none after. The band now reads --dock-band, written a frame later.
describe('no ResizeObserver loop from the dock', () => {
  it('sizes the band of light from --dock-band, not from --dock-h', () => {
    const css = src('src/features/session/session.css');
    const light = css.slice(css.indexOf('.session-light {'), css.indexOf('}', css.indexOf('.session-light {')));
    expect(light).toMatch(/height:[^;]*var\(--dock-band/);
    const grid = css.slice(css.indexOf('.session-light > .dither-grid::after {'));
    expect(grid.slice(0, grid.indexOf('}'))).toMatch(/var\(--dock-band/);
  });

  it("writes --dock-band from the dock's observer only in the next frame", () => {
    const view = src('src/features/session/SessionView.tsx');
    const start = view.indexOf('const ro = new ResizeObserver(() => {');
    const body = view.slice(start, view.indexOf('ro.observe(el);', start));
    expect(body).toMatch(/--dock-h/);
    const band = body.indexOf('--dock-band');
    expect(band).toBeGreaterThan(-1);
    expect(body.lastIndexOf('requestAnimationFrame(', band)).toBeGreaterThan(-1);
    // Nothing else in the observer's own callback may size the band.
    const direct = body.split('\n').filter((l) => !l.includes('requestAnimationFrame(') && !l.trim().startsWith('//'));
    expect(direct.join('\n')).not.toMatch(/--dock-band/);
  });
});
