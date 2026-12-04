/**
 * N23: the dock's composer is made again for every chat; its words roll over from the old chat's as
 * one motion (bar-roll.ts), a side whose words did not change stands still, nothing reads the layout.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { changedSides } from '../src/features/composer/bar-roll';

const read = (p: string) => readFileSync(path.join(__dirname, '..', p), 'utf8');

describe('the composer bar in a change of chat', () => {
  it('rolls only the sides whose words changed', () => {
    const was = { leftText: 'Ask first', rightText: 'Demo Large·High' };
    expect(changedSides(was, { leftText: 'Ask first', rightText: 'Demo Mini·Low' })).toEqual({ left: false, right: true });
    expect(changedSides(was, { leftText: 'Plan', rightText: 'Demo Large·High' })).toEqual({ left: true, right: false });
    expect(changedSides(was, { leftText: 'Plan', rightText: 'Demo Mini·Low' })).toEqual({ left: true, right: true });
    expect(changedSides(was, { ...was })).toBeNull();
    expect(changedSides(null, was)).toBeNull();
  });

  it('copies and rolls without reading the layout, on the reel of the title', () => {
    const code = read('src/features/composer/bar-roll.ts').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    expect(code).not.toMatch(/getBoundingClientRect|offset(Top|Left|Width|Height)|getComputedStyle|client(Width|Height)/);
    expect(code).toMatch(/reel\(way\(was\.sessionId, sessionId\)\)/);
    // A copy belongs to one change: taken once, and too old a copy rolls nothing.
    expect(code).toMatch(/kept = null;/);
    expect(code).toMatch(/now - was\.at > FRESH_MS/);
    // The attach disc holds its place and never moves.
    expect(code).toMatch(/style\.visibility = 'hidden'/);
  });

  it('is kept as the old composer goes and rolled in by the new one only in a change between chats', () => {
    const src = read('src/features/composer/Composer.tsx');
    const at = src.indexOf('rollBar(el, sessionId)');
    expect(at).toBeGreaterThan(0);
    const effect = src.slice(src.lastIndexOf('useLayoutEffect(', at), src.indexOf('}, []);', at));
    expect(effect).toMatch(/variant !== 'session'/);
    expect(effect).toMatch(/closest\('\.stage-body'\)\?\.hasAttribute\('data-session-swap'\)/);
    expect(effect).toMatch(/return \(\) => keepBar\(el, sessionId\);/);
    const css = read('src/features/composer/composer.css');
    expect(css).toMatch(/\.bar-ghost \{[^}]*position: absolute;[^}]*width: max-content;/);
    expect(css).toMatch(/\.bar-ghost-right \{\s*right: 0;/);
  });
});
