import { describe, expect, it } from 'vitest';
import { BLOCKS, FOOT_AWAY, FOOT_NEAR, GAP_FADE, HEAD_FADE, LINE_AIR, lineAt, measureCovers, PANE_INSET, type Cover, type Line } from '../src/features/timeline/whole-edges';

/**
 * The review of desk round 11 (S1, S3, S6), as behaviour: the whole-line covers measured over a page of known
 * lines at the interface's zooms. The page's rects and carets are in the viewport's px, the stylesheet's
 * lengths in layout px; a cover must cover its line in layout px at 90, 100 and 120%, and its air and dissolve
 * must never reach the next line (a tight code block's lines stand 4 px apart).
 */

/** A page of lines in layout px from `.tl`'s top, seen through `zoom` with `.tl` at viewport `top`. */
const page = (lines: Line[], zoom: number, top = 40) => (y: number): Line | null => {
  const ly = (y - top) / zoom;
  const l = lines.find((l) => l.top <= ly && l.bottom >= ly);
  return l ? { top: top + l.top * zoom, bottom: top + l.bottom * zoom, ...(l.block ? { block: true } : null) } : null;
};

/** What a cover leaves of a line in a fade, as the stylesheet draws it (layout px). */
const headLeft = (c: Cover | null, l: Line) => (c ? Math.max(0, l.bottom - c.solid) : l.bottom);

const ZOOMS = [0.9, 1, 1.2];

describe('under the bar', () => {
  for (const zoom of ZOOMS) {
    it(`covers a cut line whole at ${zoom * 100}%, and its dissolve ends before the next line`, () => {
      // Body text: 17 px of glyph box, 5 px apart. The first line's lower half stands in the 12 px fade.
      const lines = [
        { top: -9, bottom: 8 },
        { top: 13, bottom: 30 },
        { top: 35, bottom: 52 },
      ];
      const { head } = measureCovers({ top: 40, bottom: 840, zoom, dock: 150, zone: null, probe: page(lines, zoom) });
      expect(head).not.toBeNull();
      expect(headLeft(head, lines[0])).toBe(0);
      // Solid to the line's edge and a little air, never into the next line.
      expect(head!.solid + head!.fade).toBeLessThan(lines[1].top);
    });

    it(`fits a tight code block’s 4 px gap at ${zoom * 100}%`, () => {
      const lines = [
        { top: -6, bottom: 9 },
        { top: 13, bottom: 28 },
      ];
      const { head } = measureCovers({ top: 40, bottom: 840, zoom, dock: 150, zone: null, probe: page(lines, zoom) });
      expect(head!.solid).toBeGreaterThanOrEqual(9);
      expect(head!.solid + head!.fade).toBeLessThanOrEqual(lines[1].top - 1);
    });
  }

  it('leaves a line clear of the fade, a line wholly above its solid part, and a tall block', () => {
    const view = (lines: Line[]) => measureCovers({ top: 0, bottom: 800, zoom: 1, dock: 150, zone: null, probe: page(lines, 1, 0) }).head;
    expect(view([{ top: HEAD_FADE, bottom: HEAD_FADE + 17 }])).toBeNull();
    expect(view([{ top: -20, bottom: 2 }])).toBeNull();
    expect(view([{ top: -100, bottom: 8 }])).toBeNull();
    expect(view([])).toBeNull();
  });

  it('with no line near under it keeps its whole air and dissolve', () => {
    const head = measureCovers({ top: 0, bottom: 800, zoom: 1, dock: 150, zone: null, probe: page([{ top: -9, bottom: 8 }], 1, 0) }).head;
    expect(head).toEqual({ solid: 8 + LINE_AIR, fade: GAP_FADE });
  });
});

describe('above the dock', () => {
  for (const zoom of ZOOMS) {
    for (const [name, zone] of [['away', FOOT_AWAY], ['near', FOOT_NEAR]] as const) {
      it(`covers the line the ${name} fade cuts from its upper edge at ${zoom * 100}%`, () => {
        const dock = 160;
        const height = 760;
        const pane = height - (dock - PANE_INSET);
        // A line standing across the fade's upper part, another above it 5 px clear.
        const cut = { top: pane - zone.top + 6, bottom: pane - zone.top + 24 };
        const above = { top: cut.top - 23, bottom: cut.top - 5 };
        const lines = [above, cut];
        const top = 40;
        const { foot } = measureCovers({ top, bottom: top + height * zoom, zoom, dock, zone, probe: page(lines, zoom, top) });
        expect(foot).not.toBeNull();
        // Solid from the pane's top past the line's top: nothing of it is left in a dissolve.
        expect(pane - foot!.solid).toBeLessThanOrEqual(cut.top);
        // The dissolve stops short of the line above.
        expect(pane - foot!.solid - foot!.fade).toBeGreaterThanOrEqual(above.bottom + 1);
      });
    }
  }

  it('lays nothing at the end (no fade), nor for a line wholly in the solid ink', () => {
    const lines = [{ top: 700, bottom: 717 }];
    expect(measureCovers({ top: 0, bottom: 760, zoom: 1, dock: 150, zone: null, probe: page(lines, 1, 0) }).foot).toBeNull();
    const pane = 760 - (150 - PANE_INSET);
    const solid = [{ top: pane - 40, bottom: pane - 23 }];
    expect(measureCovers({ top: 0, bottom: 760, zoom: 1, dock: 150, zone: FOOT_AWAY, probe: page(solid, 1, 0) }).foot).toBeNull();
  });
});

/**
 * Round 13 (the r20 critic, D02c and wide D02c): a cover laid over a diff's label left the block an empty rim over
 * a band of nothing 70 to 100 px tall above the pane. A cover hides at most one line of running text, never a
 * block (code, diff, table, widget, picture, card): a block shows its own top and goes under the fade.
 */
describe('a cover never hides a block', () => {
  const dock = 160;
  const height = 760;
  const pane = height - (dock - PANE_INSET);
  for (const zoom of ZOOMS) {
    it(`under the bar a block's cut line stays at ${zoom * 100}%`, () => {
      const lines = [{ top: -6, bottom: 9, block: true }, { top: 13, bottom: 28, block: true }];
      expect(measureCovers({ top: 40, bottom: 840, zoom, dock: 150, zone: null, probe: page(lines, zoom) }).head).toBeNull();
    });

    it(`above the dock a block's line in the fade stays, and so does the lead-in above it, at ${zoom * 100}%`, () => {
      const zone = FOOT_AWAY;
      // "The change that centralized expiry, in short:" then the diff's label and its first row in the fade.
      const lead = { top: pane - zone.top - 8, bottom: pane - zone.top + 8 };
      const label = { top: lead.bottom + 3, bottom: lead.bottom + 15, block: true };
      const top = 40;
      const { foot } = measureCovers({ top, bottom: top + height * zoom, zoom, dock, zone, probe: page([lead, label], zoom, top) });
      expect(foot).toBeNull();
    });

    it(`a block whose top stands just over the solid ink still keeps the lead-in above it at ${zoom * 100}%`, () => {
      const zone = FOOT_AWAY;
      const lead = { top: pane - zone.top - 6, bottom: pane - zone.top + 12 };
      const rim = { top: pane - zone.solid - 3, bottom: pane - zone.solid + 10, block: true };
      const top = 40;
      expect(measureCovers({ top, bottom: top + height * zoom, zoom, dock, zone, probe: page([lead, rim], zoom, top) }).foot).toBeNull();
    });

    it(`a text line under a block in the fade is still covered, and the cover leaves the block, at ${zoom * 100}%`, () => {
      const zone = FOOT_AWAY;
      // A code block's last row high in the fade, then a paragraph's line crossing the fade's lower part.
      const row = { top: pane - zone.top - 10, bottom: pane - zone.top + 4, block: true };
      const text = { top: pane - zone.top + 10, bottom: pane - zone.top + 27 };
      const top = 40;
      const { foot } = measureCovers({ top, bottom: top + height * zoom, zoom, dock, zone, probe: page([row, text], zoom, top) });
      expect(foot).not.toBeNull();
      // Solid up past the text line's top, and its dissolve ends before the block's row.
      expect(pane - foot!.solid).toBeLessThanOrEqual(text.top);
      expect(pane - foot!.solid - foot!.fade).toBeGreaterThanOrEqual(row.bottom);
    });
  }

  it('the away fade is short: solid where the pill stands, gone 74 px over the pane', () => {
    expect(FOOT_AWAY.solid).toBe(50);
    expect(FOOT_AWAY.top).toBeLessThanOrEqual(74);
  });

  it('the blocks are code, diffs, tables, widgets, pictures, file cards, error cards, plans, messages and terminals', () => {
    for (const sel of ['.cb', '.dv-body', '.md-tablewrap', 'table', '.gw', 'figure', 'img', '.fcard', '.notice-error', '.plan', '.user-card', '.term']) expect(BLOCKS.split(', ')).toContain(sel);
  });
});

describe('lineAt reads the glyphs’ box at a point', () => {
  // A fake page: text nodes whose characters stand in known boxes (viewport px).
  const text = (top: number, bottom: number) => ({ nodeType: 3, length: 10, top, bottom });
  type Node = ReturnType<typeof text>;
  const range = (node: Node, offset: number) => {
    const r = {
      startContainer: node,
      startOffset: offset,
      setStart(_n: Node, _o: number) {},
      setEnd(_n: Node, _o: number) {},
      getClientRects: () => [{ top: node.top, bottom: node.bottom, height: node.bottom - node.top }],
    };
    return r;
  };
  const doc = (hits: Record<number, Node>) => ({ caretRangeFromPoint: (x: number) => (hits[x] ? range(hits[x], 3) : null) });
  const scroller = (d: unknown, inside = true) => ({ ownerDocument: d, contains: () => inside }) as unknown as HTMLElement;

  it('merges the boxes found at each x that cross y, and ignores those that do not', () => {
    const a = text(100, 117);
    const b = text(99, 118);
    const far = text(140, 157);
    const d = doc({ 10: a, 20: b, 30: far });
    expect(lineAt(scroller(d), [10, 20, 30, 40], 108)).toEqual({ top: 99, bottom: 118 });
    // In the gap between lines a caret still lands on the nearest line; its box does not cross y.
    expect(lineAt(scroller(d), [30], 120)).toBeNull();
  });

  it('a line inside a block is marked as one, and a block with no text at the point too', () => {
    const inCode = { ...text(100, 117), parentElement: { closest: (sel: string) => (sel === BLOCKS ? {} : null) } };
    const d = doc({ 10: inCode as Node });
    expect(lineAt(scroller(d), [10], 108)).toEqual({ top: 100, bottom: 117, block: true });
    // A picture: no caret, but the element at the point is a block.
    const pic = { caretRangeFromPoint: () => null, elementFromPoint: () => ({ closest: (sel: string) => (sel === BLOCKS ? {} : null) }) };
    expect(lineAt(scroller(pic), [10], 108)).toEqual({ top: 108, bottom: 108, block: true });
    // Plain text with no block round it stays a plain line.
    const plain = { ...text(100, 117), parentElement: { closest: () => null } };
    expect(lineAt(scroller(doc({ 10: plain as Node })), [10], 108)).toEqual({ top: 100, bottom: 117 });
  });

  it('nothing outside the conversation, and nothing where the page has no caret lookup', () => {
    const d = doc({ 10: text(100, 117) });
    expect(lineAt(scroller(d, false), [10], 108)).toBeNull();
    expect(lineAt(scroller({}), [10], 108)).toBeNull();
  });
});

describe('the covers keep the wheel on the compositor', () => {
  it('each cover is a layer of its own that takes no pointer (a squashed head cover failed the compositor’s hit test)', async () => {
    const { readFileSync } = await import('node:fs');
    const css = readFileSync(new URL('../src/features/timeline/timeline.css', import.meta.url), 'utf8');
    const rule = /\.tl-covers::before,\s*\.tl-covers::after \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(rule).toContain('pointer-events: none;');
    expect(rule).toContain('will-change: opacity;');
    expect(rule).not.toMatch(/animation:/);
  });
});
