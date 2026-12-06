import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { SEAT_GAP, seatLift } from '../src/features/prompts/seat';

/**
 * Desk round 10: the tablet speaks touch, the top fade spares content, a waiting card seated under its
 * turn, quieter figures and content.
 */
const read = (p: string) => readFileSync(resolve(__dirname, '..', p), 'utf8').replace(/\r\n/g, '\n');
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const rule = (css: string, sel: string) => new RegExp(`(?:^|\\n)${esc(sel)} \\{([^}]*)\\}`).exec(css)?.[1] ?? '';

describe('the tablet speaks touch', () => {
  const web = read('src/web/web.css');

  it('the top bar’s actions, the acts row and the composer’s glyphs are touch sized, every rule under touch', () => {
    expect(rule(web, 'html[data-web][data-touch] .topbar-actions .icon-btn')).toContain('--ib: 40px');
    expect(rule(web, 'html[data-web][data-touch] .topbar .icon-btn svg')).toContain('width: 20px');
    // A slot folded away stays folded.
    expect(web).toContain('html[data-web][data-touch] :is(.topbar-search, .topbar-panel):not([data-away]) {');
    expect(rule(web, 'html[data-web][data-touch] :is(.turn-copy, .turn-fork) svg')).toContain('width: 18px');
    expect(rule(web, 'html[data-web][data-touch] :is(.turn-copy, .turn-fork)::after')).toContain('width: 44px');
    expect(rule(web, 'html[data-web][data-touch] .turn-line')).toContain('min-height: 44px');
    expect(rule(web, 'html[data-web][data-touch] .cmp-attach svg')).toContain('width: 18px');
    // The discs and chips answer a finger over 44 px (the reach every small control has on touch).
    const reach = rule(web, 'html[data-web][data-touch] :is(.icon-btn, .srow-act, .sgroup-tool, .cq-act, .rail-tab, .chip, .tb-chip, .cmp-attach, .side-tool, .hc, .preview-btn, .ctx-meter)::after');
    expect(reach).toContain('width: max(100%, 44px)');
    expect(reach).toContain('height: max(100%, 44px)');
  });

  it('no key glyphs on touch (Settings keeps its list), and the send hint says what a tap does', () => {
    expect(rule(web, 'html[data-web][data-touch] .kbds:not(.set-body .kbds)')).toContain('display: none');
    expect(rule(web, 'html[data-web][data-touch] .cmp-hint-keys')).toContain('display: none');
    expect(rule(web, 'html[data-web][data-touch] .cmp-hint-touch')).toContain('display: contents');
    const composer = read('src/features/composer/Composer.tsx');
    const hint = composer.slice(composer.indexOf('const SendHint'), composer.indexOf('const SendHint') + 1400);
    expect(hint).toContain('<span>Send queues</span>');
    expect(hint).toContain('<span>Steer from the queue</span>');
    expect(hint.slice(hint.indexOf('cmp-hint-touch'))).not.toMatch(/Kbd|Ctrl|↵/);
    const css = read('src/features/composer/composer.css');
    expect(rule(css, '.cmp-hint-touch')).toContain('display: none');
  });

  it('the drawer wears the glass of a floating layer: grain over the solid glass ink and a cast that reads', () => {
    const drawer = rule(web, 'html[data-web][data-drawer] .app-side');
    expect(drawer).toContain('background: var(--grain) 0 0 / var(--grain-size), var(--glass-solid);');
    expect(drawer).toContain('var(--rim-inner), var(--shadow-glass)');
    expect(drawer).toMatch(/40px 0 96px -12px rgb\(0 0 0 \/ 0\.86\)/);
  });
});

describe('the top fade spares content', () => {
  it('ends 12 px under the bar', () => {
    const css = read('src/features/timeline/timeline.css');
    expect(rule(css, '.tl::before')).toContain('height: 12px;');
  });
});

describe('a waiting card seated under its turn', () => {
  it('rises to stand 40 px under the last row while the conversation fits', () => {
    expect(SEAT_GAP).toBe(40);
    // X-question of r12: the turn's line ended at 275, the card stood at 470.
    expect(seatLift(470, 275, true)).toBe(155);
    // Already close, or the conversation reaches the card: it stays.
    expect(seatLift(310, 275, true)).toBe(0);
    expect(seatLift(300, 400, true)).toBe(0);
  });

  it('never moves while the conversation scrolls, and never without a row to stand under', () => {
    expect(seatLift(470, 275, false)).toBe(0);
    expect(seatLift(470, 0, true)).toBe(0);
    expect(seatLift(Number.NaN, 275, true)).toBe(0);
  });

  it('lifts the card’s holder inside the slot, never the slot the dock and the leaving copy measure', () => {
    const dock = read('src/features/prompts/PromptDock.tsx');
    expect(dock).toContain('<div ref={ref} className="pd-seat">');
    expect(dock).toContain('seatCard(ref.current, sessionId)');
    const seat = read('src/features/prompts/seat.ts');
    expect(seat).toContain('seat.style.translate');
    expect(seat).not.toMatch(/slot\.style/);
  });

  // The first r13 still: measured to the dock's whole height, the band's crest glowed in mid-air under the card.
  it('the band of light under the dock leaves out the room of a card that has risen', () => {
    const seat = read('src/features/prompts/seat.ts');
    expect(seat).toContain("host.style.setProperty('--dock-seat'");
    expect(seat).toContain("host.style.removeProperty('--dock-seat')");
    const css = read('src/features/session/session.css');
    expect(css.match(/var\(--dock-band, var\(--dock-h, 126px\)\) - var\(--dock-seat, 0px\) - 3px/g)).toHaveLength(2);
  });
});

describe('quieter figures and content', () => {
  it('a count beside words is one step quieter than a diff’s marks, in the same two hues', () => {
    const tokens = read('src/styles/tokens.css');
    expect(tokens).toContain('--add-text: oklch(0.77 0.11 150);');
    expect(tokens).toContain('--del-text: oklch(0.7 0.13 24);');
    expect(rule(read('src/features/timeline/timeline.css'), '.t-add')).toContain('var(--add-text)');
    expect(rule(read('src/features/timeline/timeline.css'), '.t-del')).toContain('var(--del-text)');
    expect(rule(read('src/components/diff.css'), '.dv-add')).toContain('var(--add-text)');
    expect(rule(read('src/components/diff.css'), '.dv-del')).toContain('var(--del-text)');
  });

  it('a picture that cannot be shown is a deep well, never a lighter slab', () => {
    const theme = read('src/features/genui/theme.ts');
    expect(theme).toContain('img[data-sable-pic=off]{background:${NO_PIC} center/20px no-repeat,rgb(0 0 0/.24)}');
    expect(theme).not.toContain('rgb(255 255 255/.035)');
  });

  it('the widget’s hover edge begins under the row above, not in its words', () => {
    const css = read('src/features/genui/genui.css');
    expect(rule(css, '.gw > .gw-frame > .gw-edge')).toContain('margin: 4px -18px 0;');
  });
});
