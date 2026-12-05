/**
 * The owner's composer (4 Dec, 0.2.66): the conversation's words read clearly through the pane
 * ("bug ui in prompt bar dahinter so halb durchsichtig"). Two faults together:
 *  - the stage's body clipped with a clip-path (0.2.45, so home's field reaches behind the bar),
 *    and under it Chromium's backdrop blur of every glass in the stage (the composer's frost,
 *    "Jump to latest", the find bar) left the conversation out: the words stood sharp behind the
 *    thin pane. The body now clips its sides with `overflow-x: clip`, which is no effect node.
 *  - the conversation was cut only where the composer's cove begins, so its words passed behind the
 *    pane's upper part by design. It now ends where the dock's contents begin (`dockTop`): nothing
 *    of it stands behind the pane, its strips or a prompt card.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { cardTop, dockTop } from '@/features/session/dock-top';

const read = (p: string) => '\n' + readFileSync(path.join(__dirname, '..', p), 'utf8').replace(/\r\n/g, '\n');
const app = read('src/app/app.css');
const session = read('src/features/session/session.css');
const composer = read('src/features/composer/composer.css');
const timeline = read('src/features/timeline/timeline.css');

function rule(css: string, selector: string): string {
  const head = `\n${selector} {`;
  const at = css.indexOf(head);
  expect(at, `rule ${selector}`).toBeGreaterThanOrEqual(0);
  return css.slice(at, css.indexOf('\n}', at));
}

describe('the glass in the stage blurs the conversation', () => {
  it('nothing between the stage and the composer\'s frost is an effect that keeps the conversation out of its backdrop', () => {
    const chain: [string, string][] = [
      [app, '.app'],
      [app, '.stage'],
      [app, '.stage-body'],
      [session, '.stage-dock'],
      [session, '.dock'],
      [session, '.dock-inner'],
      [composer, '.composer'],
    ];
    for (const [css, sel] of chain) {
      const r = rule(css, sel);
      expect(r, sel).not.toMatch(/clip-path\s*:/);
      expect(r, sel).not.toMatch(/(^|[^-])filter\s*:/);
      expect(r, sel).not.toMatch(/mask(-image)?\s*:/);
      expect(r, sel).not.toMatch(/opacity\s*:/);
    }
  });

  it('the stage body clips its sides with overflow-x: clip', () => {
    expect(rule(app, '.stage-body')).toMatch(/overflow-x:\s*clip;/);
  });

  it('the composer still blurs what is behind it', () => {
    expect(rule(composer, '.cmp-frost')).toMatch(/backdrop-filter:\s*var\(--blur-pane\)/);
  });
});

describe('no word of the conversation stands behind the dock', () => {
  it('the scroller is cut at --dock-cut, less the room under the conversation', () => {
    expect(rule(timeline, '.tl-scroll')).toMatch(/clip-path:\s*inset\(0 0 max\(0px, calc\(var\(--dock-cut, 0px\) - var\(--tl-foot\)\)\) 0\)/);
  });

  type Box = { offsetHeight?: number; offsetTop?: number; card?: boolean; inner?: Box | null };
  const fake = (b: Box): HTMLElement =>
    ({
      offsetHeight: b.offsetHeight ?? 0,
      offsetTop: b.offsetTop ?? 0,
      querySelector: (sel: string) => (sel === '.dock-inner' ? (b.inner ? fake(b.inner) : null) : sel === '.cmp-card' ? (b.card ? {} : null) : null),
    }) as unknown as HTMLElement;

  it('the cut is where the dock\'s contents begin: the farthest strip or a card, not the cove', () => {
    // A dock of 108 (the plain composer and the dock's 18 under it): the pane's top edge.
    expect(dockTop(fake({ offsetHeight: 108, inner: { offsetTop: 0, card: true } }))).toBe(108);
    // A queue tray and a permission card above the pane: their top.
    expect(dockTop(fake({ offsetHeight: 412, inner: { offsetTop: 0, card: true } }))).toBe(412);
    // Should the dock ever pad its top, the cut stays on the contents.
    expect(dockTop(fake({ offsetHeight: 130, inner: { offsetTop: 12, card: true } }))).toBe(118);
  });

  it('no composer, no cut', () => {
    expect(dockTop(fake({ offsetHeight: 120, inner: { offsetTop: 0, card: false } }))).toBe(0);
    expect(dockTop(fake({ offsetHeight: 120, inner: null }))).toBe(0);
  });

  it("the pane's own top for the follow's room comes from the layout, never a drawn box (review of round 9)", () => {
    // The dock (offsetParent of its inner part) holds the composer's card 10 px into its inner part, a stack of 52 above it.
    const dock = { offsetHeight: 160, offsetTop: 740, offsetParent: null } as Record<string, unknown>;
    const inner = { offsetTop: 52, offsetParent: dock };
    const card = {
      offsetTop: 10,
      offsetParent: inner,
      // Gliding in from home: its drawn box is far from its place, and is never read.
      getBoundingClientRect: () => {
        throw new Error('drawn box read');
      },
    };
    dock.querySelector = (sel: string) => (sel === '.cmp-card' ? card : null);
    expect(cardTop(dock as unknown as HTMLElement)).toBe(160 - 62);
    dock.querySelector = () => null;
    expect(cardTop(dock as unknown as HTMLElement)).toBe(0);
  });
});
