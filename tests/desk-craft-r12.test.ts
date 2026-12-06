import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** Round 9 of the desktop track (stills r12): space at the conversation's end, a tablet for fingers, pictures. */
const read = (f: string) => readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
const rule = (css: string, sel: string) => {
  const i = css.indexOf(`${sel} {`);
  expect(i, sel).toBeGreaterThanOrEqual(0);
  return css.slice(i, css.indexOf('}', i));
};

describe('space at the conversation’s end', () => {
  const css = read('src/features/timeline/timeline.css');

  it('the last row rests about 40 px over the pane', () => {
    expect(rule(css, '.tl-content')).toContain('padding: 28px 0 calc(var(--dock-h, 150px) + 6px);');
  });

  it('a little way from the end what comes down dissolves over the pane’s top, never at the end over the band', () => {
    // A pseudo-element beside the away layer, never an element of its own over the scroller.
    const fade = rule(css, '.tl-jump-pair::before');
    expect(fade).toContain('pointer-events: none');
    expect(fade).toContain('opacity: 0');
    expect(fade).not.toMatch(/animation|mask/);
    expect(rule(css, '.tl-jump-pair')).toContain('display: contents');
    expect(rule(css, '.tl[data-near] > .tl-jump-pair::before')).toContain('opacity: 1');
    const tl = read('src/features/timeline/Timeline.tsx');
    expect(tl).toContain('data-near={(near && !away) || undefined}');
    expect(tl).not.toContain('tl-foot-fade');
    // A view restored within STICK of its end keeps its end: no dissolve.
    expect(tl).toContain('setNear(!stuck.current && dist > STICK && dist > NEAR);');
  });
});

describe('a tablet for fingers', () => {
  const web = read('src/web/web.css');

  it('home’s chips, Preview and the context figure answer a finger over 44 px', () => {
    expect(web).toMatch(/:is\(\.icon-btn, [^)]*\.hc, \.preview-btn, \.ctx-meter\)::after \{[^}]*width: max\(100%, 44px\);[^}]*height: max\(100%, 44px\);/);
  });

  it('the sidebar’s head and a folder’s header are 44 px rows', () => {
    expect(rule(web, 'html[data-web][data-touch] :is(.side-new, .sgroup-head)')).toContain('height: 44px');
  });

  it('the dock stands higher over the screen’s edge, on the keys as before', () => {
    expect(rule(web, 'html[data-web][data-touch]:not([data-keys]) .dock')).toContain('padding-bottom: 24px');
    expect(read('src/web/viewport.ts')).toContain('root.dataset.keys');
  });
});

describe('a picture in a chat', () => {
  it('is sampled finer than the cells it is drawn in, and softened once', () => {
    const field = read('src/art/field.ts');
    expect(field).toContain('const IMAGE_ROWS = 480;');
    expect(field).toContain('lum: blurred(lum, w, h, 1), rgb: blurredRgb(rgb, w, h)');
  });
});
