/**
 * A triple click on a chat's name renames it in place (the sidebar row, the session header's title):
 * the second click opens the field with the whole name selected, and the third, which lands on the
 * field that just replaced the name, keeps it as it opened (lib/click-chain.ts).
 */
import { describe, expect, it } from 'vitest';
import { CLICK_CHAIN_MS, clickIntent, continuesChain, keepsSelection, markClickOpen, takeClickOpen } from '@/lib/click-chain';

describe('click intent by count', () => {
  it('one click opens, two and three rename, a keyboard click is left to the caller', () => {
    expect(clickIntent(1)).toBe('open');
    expect(clickIntent(2)).toBe('rename');
    expect(clickIntent(3)).toBe('rename');
    expect(clickIntent(4)).toBe('rename');
    expect(clickIntent(0)).toBe('none');
  });

  it('only the presses after the first keep the name from being selected', () => {
    expect(keepsSelection(0)).toBe(false);
    expect(keepsSelection(1)).toBe(false);
    expect(keepsSelection(2)).toBe(true);
    expect(keepsSelection(3)).toBe(true);
  });
});

describe('the press that continues the clicks', () => {
  it('a primary press soon after the opening continues it', () => {
    expect(continuesChain(1000, 1000, 0)).toBe(true);
    expect(continuesChain(1000, 1000 + CLICK_CHAIN_MS - 1, 0)).toBe(true);
  });

  it('a press after the multi-click time, another button, or a field not opened by clicks does not', () => {
    expect(continuesChain(1000, 1000 + CLICK_CHAIN_MS, 0)).toBe(false);
    expect(continuesChain(1000, 1100, 2)).toBe(false);
    expect(continuesChain(-Infinity, 1100, 0)).toBe(false);
    // A clock that went backwards is no continuation.
    expect(continuesChain(1000, 900, 0)).toBe(false);
  });

  it('the opening mark is read once: a field opened later from the menu or F2 is not part of it', () => {
    markClickOpen(500);
    expect(takeClickOpen()).toBe(500);
    expect(takeClickOpen()).toBe(-Infinity);
  });
});
