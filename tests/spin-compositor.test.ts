import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { Ring } from '@/art/Logo';

/**
 * Chromium turns a spinning <svg> on the window's main thread: a full frame (style, paint, layerize) at
 * every display refresh for as long as a chat works. Measured in the packaged app with 34 agents working
 * (brief J, 1 Dec): 3.3 s of the main thread every 4 s, 2.0 s with the turning box an HTML element.
 * The working marks turn a span that holds a still svg.
 */
it('the working ring turns a span, never its svg', () => {
  const html = renderToStaticMarkup(createElement(Ring, { size: 12 }));
  expect(html).toMatch(/^<span class="ring ring-active /);
  expect(html).not.toMatch(/<svg[^>]*class="[^"]*ring-active/);
});

it('no stylesheet spins an svg element of the working marks', () => {
  const css = readFileSync(path.join(__dirname, '../src/art/art.css'), 'utf8') + readFileSync(path.join(__dirname, '../src/features/session/work-mark.css'), 'utf8');
  expect(css).toMatch(/\.ring-active\s*\{[^}]*animation:\s*spin/);
  const tsx = readFileSync(path.join(__dirname, '../src/features/session/WorkMark.tsx'), 'utf8');
  expect(tsx).toMatch(/<span className="tb-agent-arc"/);
  expect(tsx).not.toMatch(/<svg className="tb-agent-arc"/);
});
