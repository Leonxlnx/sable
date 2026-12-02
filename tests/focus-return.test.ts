import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { returnTarget } from '../src/lib/focus-return';

const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const el = (connected: boolean, shown = true) => ({ isConnected: connected, getClientRects: () => ({ length: shown ? 1 : 0 }) });

/**
 * 2 Dec, ten minutes on the keyboard alone in the packaged 0.2.58: Ctrl+K, Escape, and the next
 * key reached nothing. Sable's dialogs open by state and have no trigger, so Radix gave focus back
 * to nothing (the body), after the palette and after Settings alike.
 */
describe('a dialog that closes gives the keyboard back', () => {
  it('to what had the focus when it opened, while that is still in the page and shown', () => {
    const field = el(true);
    const composer = el(true);
    expect(returnTarget(field, composer)).toBe(field);
  });

  it('to the composer when that is gone, hidden, or nothing had the focus', () => {
    const composer = el(true);
    expect(returnTarget(el(false), composer)).toBe(composer);
    expect(returnTarget(el(true, false), composer)).toBe(composer);
    expect(returnTarget(null, composer)).toBe(composer);
    expect(returnTarget(undefined, composer)).toBe(composer);
  });

  it('to nothing only when there is no field either (onboarding)', () => {
    expect(returnTarget(null, null)).toBeNull();
    expect(returnTarget(el(false), el(false))).toBeNull();
  });

  it('every dialog of the app and the palette use it; a handler that sent focus elsewhere is respected', () => {
    const ui = read('../src/ui/index.tsx');
    expect(ui).toMatch(/const giveBack = useFocusReturn\(open\);/);
    expect(ui).toMatch(/onCloseAutoFocus=\{\(e\) => \{\s*onCloseAutoFocus\?\.\(e\);\s*giveBack\(e\);\s*\}\}/);
    const palette = read('../src/features/palette/Palette.tsx');
    expect(palette).toMatch(/if \(ran\.current\) e\.preventDefault\(\);[^}]*giveBack\(e\);/s);
    const lib = read('../src/lib/focus-return.ts');
    expect(lib).toMatch(/if \(e\.defaultPrevented\) return;/);
    // Read while rendering the open, not in an effect: by then the dialog holds the focus.
    expect(lib).toMatch(/if \(open && !was\.current\) \{/);
    // A dialog that opens as this one closes keeps the keyboard.
    expect(lib).toMatch(/\[role="dialog"\]\[data-state="open"\]/);
  });
});
