/**
 * Home's field lies under the top bar's controls (home.css draws `.home` a bar's height above the
 * stage's body). The body must not cut the strip behind the bar: `overflow:
 * hidden` there cut the field at the bar's lower edge, so every way to the new-chat view (a
 * folder's or a project's new chat, the palette, the logo) stood under a plain black bar.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (p: string) => '\n' + readFileSync(path.join(__dirname, '..', p), 'utf8').replace(/\r\n/g, '\n');
const app = read('src/app/app.css');
const home = read('src/features/home/home.css');

function rule(css: string, selector: string): string {
  const head = `\n${selector} {`;
  const at = css.indexOf(head);
  expect(at, `rule ${selector}`).toBeGreaterThanOrEqual(0);
  return css.slice(at, css.indexOf('\n}', at));
}

describe('the strip under the top bar on home', () => {
  it('home reaches up behind the bar', () => {
    expect(rule(home, '.home')).toMatch(/inset:\s*calc\(var\(--topbar-h\) \* -1\) 0 0 0/);
  });

  it('the stage body clips its sides only, so the bar keeps the field, never with overflow: hidden', () => {
    const body = rule(app, '.stage-body');
    expect(body).not.toMatch(/(^|[^-])overflow\s*:/);
    expect(body).not.toMatch(/overflow-y\s*:/);
    expect(body).toMatch(/overflow-x:\s*clip;/);
    // A clip-path here took the conversation out of every glass's blur (tests/glass-blur.test.ts).
    expect(body).not.toMatch(/clip-path\s*:/);
    // A rounded clip over the scrollers would send every wheel step to the main thread.
    expect(body).not.toMatch(/round/);
  });

  it('the veil of a view change covers the strip too, inside the sheet corners', () => {
    const veil = rule(app, '.stage-body > .veil');
    expect(veil).toMatch(/top:\s*calc\(var\(--topbar-h\) \* -1\)/);
    expect(veil).toMatch(/border-radius:\s*calc\(var\(--r-xl\) - 1px\) calc\(var\(--r-xl\) - 1px\) 0 0/);
  });

  it('the field and its shade take the stage top corners', () => {
    expect(home).toMatch(/\.home > \.dither,\n\.home-veil \{\n\s*border-radius: calc\(var\(--r-xl\) - 1px\) calc\(var\(--r-xl\) - 1px\) 0 0;/);
  });
});
