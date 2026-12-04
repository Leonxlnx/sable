/**
 * N23: in a change of chat the top bar names the chat the stage shows and rolls its title and crumbs
 * over in the commit that shows the new conversation; the bar itself stays above the veil.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { wayOf } from '../src/app/title-roll';

const read = (p: string) => readFileSync(path.join(__dirname, '..', p), 'utf8');

/** A sidebar of rows in this order, as far as `wayOf` looks at it. */
function list(order: string[]) {
  const rows = new Map(order.map((id, i) => [id, { i, compareDocumentPosition: (o: { i: number }) => (o.i < i ? 2 : 4) }]));
  return { querySelector: (sel: string) => rows.get(/data-id="([^"]+)"/.exec(sel)?.[1] ?? '') ?? null } as unknown as ParentNode;
}

describe('the title roll', () => {
  it('rolls up when the new chat stands below the old one, down when above, up when either is not listed', () => {
    const l = list(['a', 'b', 'c']);
    expect(wayOf('a', 'c', l)).toBe(-1);
    expect(wayOf('c', 'a', l)).toBe(1);
    expect(wayOf('a', 'zz', l)).toBe(-1);
    expect(wayOf('a', 'b', null)).toBe(-1);
  });

  it('reads no layout in the commit that shows the new chat', () => {
    const src = read('src/app/title-roll.ts');
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    expect(code).not.toMatch(/getBoundingClientRect|offset(Top|Left|Width|Height)|getComputedStyle|client(Width|Height)/);
    // The copy leaves the way the list went, the new parts roll in on the same clock (the composer's reel).
    expect(code).toMatch(/reel\(way\(was\.key, key\)\)/);
    expect(code).toMatch(/ROLL_MS/);
  });

  it('names the chat on the stage, once the bar names a chat at all', () => {
    const app = read('src/app/App.tsx');
    const bar = app.slice(app.indexOf('function Topbar('), app.indexOf('<header className="topbar">'));
    expect(bar).toMatch(/const lagged = useLaggedStore\(selectBarSession, shallow, BAR_LAG\)/);
    expect(bar).toMatch(/barOf\(s, shownId\)/);
    expect(bar).toMatch(/const session = lagged \? shown : undefined;/);
    expect(bar).toMatch(/useTitleRoll\(line, session\?\.id\)/);
    expect(app).toMatch(/<Topbar panelShown=\{railShown\} shownId=\{sessionId\} \/>/);
    expect(app).toMatch(/<div className="topbar-title" ref=\{line\}>/);
  });

  it('leaves the bar out of the veil in a change between two chats', () => {
    const css = read('src/features/session/session.css');
    expect(css).toMatch(/\.stage-body\[data-session-swap\] > \.veil \{\s*top: 0;/);
    // No :has() over the stage for it (it made the bar a layer of its own above the veil).
    expect(css).not.toMatch(/:has\(> \.stage-body\[data-session-swap\]\)/);
    const app = read('src/app/app.css');
    expect(app).toMatch(/\.title-ghost \{[^}]*position: absolute;[^}]*inset: 0;/);
  });
});
