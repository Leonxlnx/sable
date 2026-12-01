import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The tablet layout (mobile/src/web/split.css) at the desktop's measures: the owner found "the bottom too
// big" on an iPad. The safe area is counted once (the composer keeps clear of the home indicator, the stage
// keeps the desktop's 8 px), the composer is no taller than the desktop's 88 px pane, and the rows of the
// conversation are the desktop's height (a touch more for a finger), never the phone's 44.
const css = readFileSync('mobile/src/web/split.css', 'utf8');

/** The declarations of the one rule whose selector is exactly `selector`. */
function rule(selector: string): Record<string, string> {
  const at = css.split('\n').findIndex((l) => l.trim() === `${selector} {`);
  expect(at, selector).toBeGreaterThanOrEqual(0);
  const out: Record<string, string> = {};
  for (const line of css.split('\n').slice(at + 1)) {
    if (line.trim() === '}') break;
    const m = /^\s*([a-z-]+):\s*(.+);\s*$/.exec(line);
    if (m) out[m[1]] = m[2];
  }
  return out;
}
const px = (v: string) => Number(/^(\d+)px$/.exec(v)?.[1] ?? NaN);

describe('the tablet layout at the desktop measures', () => {
  it('counts the bottom safe area once', () => {
    expect(rule('.wstage').margin).toBe('var(--wgap)');
    const foot = rule('.wstage .chat-foot');
    expect(foot.padding).toBe('0 24px max(16px, calc(var(--sab) - var(--wgap)))');
    expect(foot.translate).toBe('none');
    expect(css).not.toMatch(/pane-foot|pane-lift/);
  });

  it('keeps the composer within the desktop pane height', () => {
    const input = rule('.wstage .composer-input');
    const bar = rule('.wstage .composer-bar');
    const pane = rule('.wstage .composer').padding.split(' ').map(px);
    expect(pane[0] + px(input['min-height']) + px(bar.height) + pane[2]).toBeLessThanOrEqual(88);
  });

  it('gives the conversation rows the desktop height', () => {
    expect(rule(':root[data-split]')['--wline-h'] ?? css.match(/--wline-h:\s*(\d+px)/)?.[1]).toBeDefined();
    for (const h of css.matchAll(/--wline-h:\s*(\d+)px/g)) expect(Number(h[1])).toBeLessThanOrEqual(34);
    expect(rule('.wstage :is(.work-line, .bg-line)').height).toBe('var(--wline-h)');
    expect(rule('.wstage .step-line')['min-height']).toBe('var(--wline-h)');
    expect(rule('.wstage .turn-acts .check-offer')['font-size']).toBe('var(--t-small)');
  });
});
