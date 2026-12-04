/**
 * The sidebar's list over many chats (the owner, 4 Dec: "bugs mit sidebar scrolling etc. und
 * scrollbar da"). Two faults found with 60 chats starting and ending work:
 *  - while the list scrolled, its shield (the clear layer that keeps sliding rows from hovering)
 *    reached 4 px past the rows, so the list was wider than its box: a horizontal bar came up at its
 *    foot with every wheel, took 10 px of the list's height and gave them back 140 ms after the
 *    wheel stopped (the list jumped at its end, a bar showed);
 *  - a change of order (a chat starting work moves to the top of its folder, a folder to the top of
 *    the list) let the browser's scroll anchoring follow whichever row it had chosen: the list
 *    jumped from 700 to 328 px and showed another folder. The list now keeps what was in view
 *    standing (`viewShift`, measured by layout, never by a drawn box) and only what changed its place
 *    moves.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { placeIn, viewShift } from '../src/features/sidebar/flip';

const read = (p: string) => '\n' + readFileSync(path.join(__dirname, '..', p), 'utf8').replace(/\r\n/g, '\n');
const css = read('src/features/sidebar/sidebar.css');
const flip = read('src/features/sidebar/flip.tsx');
const sidebar = read('src/features/sidebar/Sidebar.tsx');

function rule(sheet: string, selector: string): string {
  const head = `\n${selector} {`;
  const at = sheet.indexOf(head);
  expect(at, `rule ${selector}`).toBeGreaterThanOrEqual(0);
  return sheet.slice(at, sheet.indexOf('\n}', at));
}

describe('the list never scrolls sideways', () => {
  it('clips what is wider than its rows, so no horizontal bar comes and goes with the wheel', () => {
    expect(rule(css, '.side-list')).toMatch(/overflow-x:\s*hidden;/);
  });

  it('the shield reaches no further right than the rows', () => {
    const shield = rule(css, '.side-shield::before');
    const inset = /inset:\s*([^;]+);/.exec(shield)?.[1].trim().split(/\s+/) ?? [];
    expect(inset).toHaveLength(4);
    expect(parseFloat(inset[1])).toBeGreaterThanOrEqual(0);
  });

  it('its bar is the thin one base.css draws: no scrollbar-color or scrollbar-width in the sidebar', () => {
    expect(css).not.toMatch(/scrollbar-color/);
    expect(css).not.toMatch(/scrollbar-width\s*:\s*(?!none)/);
    expect(rule(css, '.side-list::-webkit-scrollbar')).toMatch(/width:\s*var\(--side-inset\)/);
  });
});

describe('a change of order keeps what is in view standing', () => {
  it('moves the view by what most of the items in it moved together', () => {
    // A chat above the view started work and went to the top of its folder: three rows below it
    // in its folder moved down a row, the seventeen others in view did not move: nothing scrolls.
    expect(viewShift([...Array(17).fill(0), 30, 30, 30, -366])).toBe(0);
    // A folder came in above (Pinned appeared): everything in view moved down by its height.
    expect(viewShift(Array(20).fill(64))).toBe(64);
    // The folder in view went to the top of the list: its rows moved up together, they stay in view.
    expect(viewShift([...Array(14).fill(-372), ...Array(5).fill(0)])).toBe(-372);
    // Half pixels of layout are one move; a tie keeps the shorter move.
    expect(viewShift([30.2, 29.9, 30.1, 0, 0, 0])).toBe(0);
    expect(viewShift([])).toBe(0);
  });

  it('reads places by layout (offsets up to the scroller), never by a drawn box under a slide', () => {
    type N = { offsetTop: number; offsetParent: N | null; clientTop?: number; contains?: (n: unknown) => boolean };
    const scroller: N = { offsetTop: 999, offsetParent: null, clientTop: 0 };
    const section: N = { offsetTop: 300, offsetParent: scroller, clientTop: 0 };
    const row: N = { offsetTop: 62, offsetParent: section };
    scroller.contains = (n) => n === section || n === row;
    expect(placeIn(row as unknown as HTMLElement, scroller as unknown as HTMLElement)).toBe(362);
    // Not inside the scroller: no place.
    const stray: N = { offsetTop: 5, offsetParent: null };
    expect(placeIn(stray as unknown as HTMLElement, scroller as unknown as HTMLElement)).toBeNull();
    expect(flip).not.toMatch(/holdView[\s\S]{0,600}getBoundingClientRect/);
  });

  it('turns the browser\'s own anchoring off for the change, keeps the top and a drop of the person\'s', () => {
    const seen = flip.slice(flip.indexOf('private seen()'), flip.indexOf('private holdView('));
    expect(seen).toContain("scroller.style.overflowAnchor = 'none';");
    expect(seen).toContain("scroller.scrollTop > 0 && !scroller.querySelector('[data-dropped]')");
    // Given back once the change is laid out and the slides are set, whatever happens in them.
    expect(flip).toMatch(/finally \{\s*snap\?\.seen\?\.scroller\.style\.removeProperty\('overflow-anchor'\);/);
    // The slides start from where things were drawn: the view's own move is part of it.
    expect(flip).toContain('const dy = (was - (rects[i].top - base.top) + held) / z;');
    // The list's outer Flip keeps its view.
    expect(sidebar).toContain('<Flip order={order} className="side-rows" beforeMeasure={releaseFolderDrag} exit keepView=".side-list">');
  });
});
