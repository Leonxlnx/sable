import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { sizedAll } from '../src/features/timeline/follow';
import { frameContent } from '../src/features/genui/WidgetFrame';

// 6 Dec: a chat that ends on a widget this window had never drawn moved every line above the widget by 15 to 25 px
// after the first visible frame (the widget's frame drew it some hundreds of ms after the open, and the kept end
// moved everything above it). Nothing could know that height before: no window had drawn it. The open now keeps
// its text unseen until such a widget in view has its height (bounded), and shows it in its final place.

const box = (o: Partial<{ isConnected: boolean; sizing: boolean; anims: number }>) => ({
  isConnected: o.isConnected ?? true,
  hasAttribute: (n: string) => n === 'data-sizing' && !!o.sizing,
  getAnimations: () => Array.from({ length: o.anims ?? 0 }),
});

describe('an open waits for the widgets it draws for the first time (follow.ts sizedAll)', () => {
  it('waits while a box still sizes or its height is still on its way', () => {
    expect(sizedAll([box({ sizing: true })])).toBe(false);
    expect(sizedAll([box({ anims: 1 })])).toBe(false);
    expect(sizedAll([box({}), box({ sizing: true })])).toBe(false);
  });
  it('lets go once every box has its height, and never waits for a box that left the page', () => {
    expect(sizedAll([box({}), box({})])).toBe(true);
    expect(sizedAll([box({ isConnected: false, sizing: true })])).toBe(true);
    expect(sizedAll([])).toBe(true);
  });
  it('lands a first draw at its measured height, also below the stand-in', () => {
    // Settled at 120 px under a 160 px stand-in: at once when it may shrink (a first draw), else held.
    expect(frameContent({ off: false, settled: true, h: 120, floor: 160, reserve: 160, shrink: true }).content).toBe(120);
    expect(frameContent({ off: false, settled: true, h: 120, floor: 160, reserve: 160, shrink: false }).content).toBe(160);
    expect(frameContent({ off: false, settled: true, h: 184, floor: 160, reserve: 160 }).content).toBe(184);
  });
});

describe('the parts that hold it', () => {
  const frame = readFileSync('src/features/genui/WidgetFrame.tsx', 'utf8');
  const tl = readFileSync('src/features/timeline/Timeline.tsx', 'utf8');
  const css = readFileSync('src/features/timeline/timeline.css', 'utf8');
  it('a widget of history drawn for the first time says so on its box, and its first height is not animated', () => {
    expect(frame).toContain('const [firstDraw] = useState(() => final && remembered == null && !streamed.current && !whole);');
    expect(frame).toContain('const unsized = firstDraw && !settled && !stopped && !empty;');
    expect(frame).toContain('data-sizing={unsized || undefined}');
    expect(frame).toContain('if (h === null || anim || unsized) return;');
    expect(frame).toContain('shrink: (firstDraw && !anim) || (held !== null && held === h)');
  });
  it('the open looks once, after its end is kept, at the boxes in view, and lets go in a frame before its layout', () => {
    expect(tl).toMatch(/pin\(\);\s*return holdForWidgets\(\);/);
    expect(tl).toContain(".querySelectorAll<HTMLElement>('.gw-box[data-sizing]')");
    expect(tl).toContain('if (sizedAll(boxes) || performance.now() - t0 > SIZING_MAX_MS) return release();');
    expect(tl).toMatch(/const SIZING_MAX_MS = \d+;/);
    // The skeleton does not ask the chat again: the chat is read.
    expect(tl).toContain('<Reading sessionId={sessionId} stall={false} />');
  });
  it('hides the text by opacity alone (a hidden frame is throttled and would never measure)', () => {
    expect(css).toMatch(/\.tl\[data-sizing\] > \.tl-scroll > \.tl-content \{\s*opacity: 0;\s*\}/);
    expect(css).not.toMatch(/\.tl\[data-sizing\][^{]*\.tl-content[^{]*\{[^}]*(visibility|display)/);
  });
});
