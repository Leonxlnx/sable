/**
 * Phone 2.37 (cook round 4): the running turn, the bar, one edge system. Source rules and small pure
 * pieces; the look itself is judged on stills (cook/stills/r04).
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { SCROLLED_AT, scrolledUnder } from '../mobile/src/lib/head-edge';
import { bandLight } from '../mobile/src/lib/band';
import { BAND_FULL } from '../mobile/src/lib/haze';

const root = path.join(__dirname, '..', 'mobile', 'src');
const src = (rel: string) => readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n');
const rule = (css: string, sel: string) => {
  const at = css.indexOf(`\n${sel} {`);
  expect(at, sel).toBeGreaterThanOrEqual(0);
  return css.slice(at, css.indexOf('}', at) + 1);
};

describe('the head is a real edge', () => {
  it('something stands under the head once its scroller has moved past a hair', () => {
    expect(scrolledUnder(0)).toBe(false);
    expect(scrolledUnder(SCROLLED_AT)).toBe(false);
    expect(scrolledUnder(SCROLLED_AT + 1)).toBe(true);
  });
  it('solid ink to its lower edge, no fade; a hairline there only while something is under it', () => {
    const css = src('styles/chat.css');
    const ink = /\.chat-head::before,\n\.sub-head::before \{[^}]*\}/.exec(css)![0];
    expect(ink).toContain('inset: 0;');
    expect(ink).toContain('background: var(--bg);');
    expect(ink).not.toContain('gradient');
    expect(/\.chat-head::after,\n\.sub-head::after \{[^}]*\}/.exec(css)![0]).toContain('opacity: 0;');
    expect(css).toMatch(/\.screen\[data-scrolled\] > \.chat-head::after,\n\.screen\[data-scrolled\] > \.sub-head::after \{\n  opacity: 1;/);
    expect(src('main.tsx')).toContain('installHeadEdge();');
  });
  it('one listener for every screen, in the capture phase, writing only on a change', () => {
    const ts = src('lib/head-edge.ts');
    expect(ts).toContain("{ capture: true, passive: true }");
    expect(ts).toContain("if (under !== screen.hasAttribute('data-scrolled'))");
  });
});

describe('the prompt bar', () => {
  it('the mode is a bare chip with its icon alone: one filled disc on the bar, never three like discs', () => {
    const css = src('styles/chat.css');
    const mode = rule(css, '.mode-chip');
    expect(mode).toContain('background-color: transparent;');
    expect(mode).not.toContain('box-shadow');
    expect(rule(css, '.tool-key')).toContain('box-shadow: var(--press-up);');
  });
  it('over the keyboard the pane stands 12 px clear, and the light runs on to the keys (cook r13: no ink under the pane)', () => {
    expect(src('styles/base.css')).toContain('--pane-lift: calc(var(--kb) + var(--sab) + 12px - var(--pane-foot));');
    const css = src('styles/chat.css');
    // critic r20 P04: the page's ink from the pane's lower edge to the keys was a black band that cut the light off
    expect(css).not.toContain('.chat-foot::before');
    expect(css).not.toContain('.composer[data-focus]::before');
    // the field rides up with the pane, so its foot stands at the keys
    expect(rule(css, '.chat > .field')).toContain('translate: 0 calc(-1 * var(--pane-lift));');
  });
  it('the foot band is held level under the bar: no hot core', () => {
    // r05: no lean to the focus at all; the side fade is lib/haze.ts (tests/mobile-design-r05.test.ts). What the
    // band produces, not its line (review r05; the rest of the rule in tests/mobile-band-rule.test.ts).
    for (const top of [0, 2.15, 10]) expect(bandLight(456, 369, 458, top, 1)).toBe(BAND_FULL);
  });
  it('the marks under an answer are in the second tone', () => {
    expect(rule(src('styles/chat.css'), '.turn-act')).toContain('color: var(--text-2);');
  });
});

describe('sheets on one edge', () => {
  const css = src('styles/sheets.css');
  // cook r11 (CLAUDE.md, phone 2.18, as the desktop's panel): every model leads with its agent's mark, the names on one edge
  it("the model in use is a flat pill; every model leads with its agent's mark", () => {
    // (cook r16: the flat pill and the check, no hairline: tests/mobile-r16.test.ts)
    expect(rule(css, ".mp-row[data-on]")).toContain('background-color: var(--fill-2);');
    const tsx = src('screens/Setup.tsx');
    // cook r13: the chat's own models lead with the agent's mark only where agents differ (tests/mobile-r13.test.ts)
    expect(tsx).toContain('<PanelRow key={m.id} mark={panelMarks(s.others) ? s.agent : undefined} on={m.id === s.model} onPick={() => s.onModel(m.id)}>');
    expect(tsx).toContain('<h4 className="mp-away-head">{PROVIDER_NAME[o.provider]}</h4>');
    expect(tsx).toMatch(/<ProviderMark provider=\{o\.provider\} size=\{18\} \/>\s*<span className="mp-name">\{m\.name\}<\/span>/);
  });
  it('the foot\'s hairline runs on the gutter', () => {
    // cook r13: on the row's pill edge (4 px in the body's 8: 12 from the sheet's), as the speeds (tests/mobile-edges-r10.test.ts)
    const line = rule(css, '.mp-foot::before');
    expect(line).toContain('left: 4px;');
    expect(line).toContain('right: 4px;');
  });
  it('a question: its quiet action at the head\'s end, and "Something else" has its own key once written', () => {
    const tsx = src('screens/Prompts.tsx');
    // its quiet acts at the head's end (what each does is run in tests/mobile-review-r06.test.ts: Later puts the
    // question aside, Skip answers it with none; the source's words are not the test)
    expect(tsx).toMatch(/<div className="q-head">[\s\S]*className="q-later"/);
    expect(tsx).toContain('className="q-other-go"');
    expect(tsx).not.toContain('btn ask-btn btn-ghost btn-block ask-later" disabled={busy} onClick={() => (deck ?');
  });
  it('a question\'s steps say their width as a width (a WebView before 125 sized the row by content)', () => {
    const step = rule(css, '.q-step');
    expect(step).toContain('flex: 0 0 40px;');
    expect(step).toContain('width: 40px;');
    // (cook r09: no figure beside the steps; the bars and the tabs' names say where it stands)
    expect(css).not.toContain('.q-count {');
  });
  it('a permission\'s first lines wrap inside the card, the next lines on the code\'s edge', () => {
    expect(rule(css, '.ask-patch[data-peek]')).toContain('white-space: pre-wrap;');
    // r05: a wrapped line hangs two characters in from the code's edge
    expect(rule(css, '.ask-patch[data-peek] .pl')).toContain('text-indent: calc(-32px - 2ch);');
  });
});

describe('home, settings, limits, pairing', () => {
  it('home: no tint behind the title over a list; every row says its age', () => {
    const home = src('screens/Home.tsx');
    expect(home).toContain('amount: empty ? 0.3 : 0, cells: false');
    expect(home).toContain('const ago = timeAgo(s.updatedAt, now);');
    expect(home).toContain('<span className="row-time num">{ago}</span>');
  });
  it('a card of Now holds its line\'s end by an auto margin (a WebView did not grow the title)', () => {
    const css = src('styles/home.css');
    expect(rule(css, '.wait-go')).toContain('margin-left: auto;');
    expect(rule(css, '.live-time')).toContain('margin-left: auto;');
    expect(rule(css, '.hn-top')).toContain('width: 100%;');
  });
  it('settings: no headings over some cards, Forget a plain row', () => {
    const tsx = src('screens/Settings.tsx');
    expect(tsx).not.toContain('className="set-title"');
    expect(tsx).toContain('<div className="set-danger">');
  });
  it('pairing: the wait counts its time, Cancel is a compact key on an opaque face (r08)', () => {
    const tsx = src('screens/Pair.tsx');
    expect(tsx).toContain('<WaitClock />');
    // r08: as wide as its word again, centred; its outline holds over the field because the face no longer blurs it through
    expect(rule(src('styles/screens.css'), '.pair-cancel')).toContain('align-self: center;');
    expect(rule(src('styles/screens.css'), '.pair-alt')).toContain('background: var(--glass-solid);');
    expect(rule(src('styles/screens.css'), '.pair-alt')).not.toContain('backdrop-filter');
  });
});

describe('a heading written in view', () => {
  it('keeps a name with a hyphen whole on its line, and touches no markup', async () => {
    const { vi } = await import('vitest');
    vi.doMock('@m/ui/icon-data', async () => await import('../mobile/src/ui/icon-data'));
    const MD = '../mobile/src/lib/md';
    const { keepHyphens, renderMarkdown } = (await import(/* @vite-ignore */ MD)) as { keepHyphens: (h: string) => string; renderMarkdown: (t: string) => string };
    expect(keepHyphens('How auth works in relay-api')).toBe('How auth works in <span class="md-nb">relay-api</span>');
    // A name being written ("relay-", its rest still to come) is held whole already.
    expect(keepHyphens('in relay-')).toBe('in <span class="md-nb">relay-</span>');
    expect(keepHyphens('a <code class="x-y">b</code> - c')).toBe('a <code class="x-y">b</code> - c');
    expect(renderMarkdown('## The session-store split')).toContain('<h2>The <span class="md-nb">session-store</span> split</h2>');
    expect(src('styles/chat.css')).toMatch(/\.md-nb \{\n  white-space: nowrap;/);
  });
});

describe('a file chip in an answer', () => {
  it('stands as its own token: the parentheses written round it go, others stay', async () => {
    const { vi } = await import('vitest');
    vi.doMock('@m/ui/icon-data', async () => await import('../mobile/src/ui/icon-data'));
    const MD = '../mobile/src/lib/md';
    const { renderMarkdown } = (await import(/* @vite-ignore */ MD)) as { renderMarkdown: (t: string) => string };
    const html = renderMarkdown('`SessionStore` (`session.ts`) and (`src/a.ts:12`), (a note)');
    expect(html).not.toContain('(<span class="md-file"');
    expect(html).not.toMatch(/<\/span><\/span>\)/);
    expect(html).toContain('(a note)');
    expect(html.match(/class="md-file"/g)).toHaveLength(2);
  });
});
