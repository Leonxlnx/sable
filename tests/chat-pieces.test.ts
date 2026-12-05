import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { diffRow } from '../src/components/CodeBlock';

// Pieces of the conversation that are held by source rules: one diff language, fades that are overlays
// in the surface colour (never a mask), and the dock on the conversation's own edge.
const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const rule = (css: string, sel: string) => new RegExp(`(?:^|\\n)${esc(sel)} \\{([^}]*)\\}`).exec(css)?.[1] ?? '';

describe('a diff fence', () => {
  it('knows an added and a removed line from a header', () => {
    expect(diffRow('+ const a = 1;')).toBe('+');
    expect(diffRow('- const a = 1;')).toBe('-');
    expect(diffRow('+++ b/src/a.ts')).toBeUndefined();
    expect(diffRow('--- a/src/a.ts')).toBeUndefined();
    expect(diffRow('@@ -1,3 +1,4 @@')).toBeUndefined();
    expect(diffRow('  const a = 1;')).toBeUndefined();
  });

  it('reads a removed line that begins with two dashes, or an added one with two pluses, as a line', () => {
    // A removed SQL or Lua comment and an added pre-increment: three signs, no header.
    expect(diffRow('--- drop the old index', '@@ -1,3 +1,3 @@', '+-- keep the index')).toBe('-');
    expect(diffRow('+++count;', ' int count = 0;', ' return count;')).toBe('+');
    expect(diffRow('--- a comment', '- x', '- y')).toBe('-');
    expect(diffRow('---', undefined, '+ x')).toBe('-');
    // A header pair with no a/ and b/ is still a header, and so is /dev/null.
    expect(diffRow('--- src/a.ts', undefined, '+++ src/a.ts')).toBeUndefined();
    expect(diffRow('+++ src/a.ts', '--- src/a.ts', '@@ -1 +1 @@')).toBeUndefined();
    expect(diffRow('--- /dev/null', undefined, '+++ b/new.ts')).toBeUndefined();
  });

  it('speaks the Changes tab’s language: ink text, a tinted row with a 1px rule, colour only in the sign', () => {
    const css = read('src/components/code.css');
    expect(rule(css, ".cb-dline[data-t='+']")).toContain('background: var(--add-bg)');
    expect(rule(css, ".cb-dline[data-t='+']")).toContain('inset 1px 0 0 var(--add-edge)');
    expect(rule(css, ".cb-dline[data-t='-']")).toContain('inset 1px 0 0 var(--del-edge)');
    expect(read('src/components/diff.css')).toContain('box-shadow: inset 1px 0 0 var(--row-edge);');
    const theme = read('src/lib/shiki.ts');
    expect(theme).toContain("{ scope: ['markup.inserted', 'markup.deleted'], settings: { foreground: 'var(--syn-fg)' } }");
    expect(theme).toContain("{ scope: ['punctuation.definition.inserted'], settings: { foreground: 'var(--add)' } }");
  });
});

describe('fades', () => {
  it('a cut line fades at the well’s right edge by a static overlay, there only while lines are cut', () => {
    for (const [file, holder, name] of [
      ['src/components/code.css', '.cb', 'cb-x'],
      ['src/components/diff.css', '.dv', 'dv-x'],
    ]) {
      const css = read(file);
      const fade = rule(css, `${holder}[data-cut]::after`);
      expect(fade).toContain('linear-gradient(to right, transparent, var(--well-solid))');
      expect(fade).toContain('pointer-events: none');
      expect(fade).not.toMatch(/mask|animation|opacity/);
      // It costs nothing: no scroll timeline, no keyframes, and nothing at all on a block whose lines fit.
      expect(css).not.toContain(name);
      expect(css).not.toContain('cut-fade');
      expect(rule(css, `${holder}::after`)).toBe('');
    }
  });

  it('“Jump to latest” stands over ink: a static fade in the sheet’s colour over the column, never a mask', () => {
    const css = read('src/features/timeline/timeline.css');
    const shade = rule(css, '.tl::after');
    expect(shade).toContain('var(--sheet)');
    expect(shade).toContain('pointer-events: none');
    expect(shade).not.toMatch(/mask|animation|will-change/);
    // Never wider than the stage: a column-wide solid foot darkened a narrow stage's gutters edge to edge.
    expect(shade).toContain('width: min(calc(var(--column) + 240px), 100%)');
    // It comes and goes by a short fade of its opacity (a transition on the compositor), hidden once gone.
    expect(shade).toContain('opacity: 0');
    expect(shade).toMatch(/transition:\s*opacity 140ms var\(--ease\),\s*visibility 0s linear 140ms;/);
    // The same fade across the whole column (a radial one was weak at the column's edges, where lines begin): 28 px, solid at the pane.
    expect(shade).toContain('linear-gradient(to top, var(--sheet) 6px');
    expect(shade).toContain('transparent 28px) 50% 100% / min(var(--column), calc(100% - 240px)) 28px no-repeat');
    // Only away from the end, and no element with an animation of its own over the scroller.
    expect(rule(css, '.tl[data-away]::after')).toContain('visibility: visible');
    // No clip of its own away from the end: the resting cut (--dock-cut) already ends what scrolls.
    expect(css).not.toContain('.tl[data-away] > .tl-scroll');
    // The pill's glass takes no pointer; a plain box of its size over it is the button.
    expect(rule(css, '.tl-jump-glass')).toContain('pointer-events: none');

    const tl = read('src/features/timeline/Timeline.tsx');
    expect(tl).toContain('data-away={away || undefined}');
    // The arrow on the glass answers the button: both in one box the button names as its icon's scope.
    expect(tl).toContain('data-ai-scope=".tl-jump-pair"');
    expect(rule(css, '.tl-jump-pair')).toContain('display: contents');
    // The ring is the pill's; the button stays a plain rectangle.
    expect(rule(css, '.tl-jump-hit:focus-visible')).toContain('outline: none');
    expect(rule(css, '.tl-jump-hit:focus-visible')).not.toContain('border-radius');
    expect(rule(css, '.tl-jump-hit:focus-visible + .tl-jump-glass')).toContain('outline: 1.5px solid var(--focus)');
    expect(tl).not.toContain('tl-jump-shade');
    expect(tl).toContain('className="tl-jump tl-jump-hit"');
  });

  it('no scroller in the conversation is held by a rounded clip (the wheel would wait for the main thread)', () => {
    // A code block's well has no clip of its own; a table's well is its wrapper, the scroller a rectangle.
    expect(rule(read('src/components/code.css'), '.cb')).not.toMatch(/overflow|clip-path/);
    const md = read('src/components/markdown.css');
    expect(rule(md, '.md-table')).toBe('');
    expect(rule(md, '.md-tablewrap')).not.toMatch(/overflow|clip-path/);
    expect(rule(md, '.md-tablewrap')).toContain('border-radius: var(--r-lg)');
    // A long table's opaque header keeps clear of the well's round corners: the scroller begins under the
    // well's top by the header's own top padding, and the header is square.
    expect(rule(md, '.md-tablewrap[data-tall]')).toContain('padding-top: 10px');
    const head = rule(md, '.md-table[data-tall] thead th');
    expect(head).toContain('padding-top: 0');
    expect(head).toContain('border-radius: 0');
    expect(read('src/components/Markdown.tsx')).toContain('<div className="md-tablewrap" key={key} data-tall={tall || undefined}>');
  });
});

describe('code and the live line', () => {
  it('code is never bold, and inline code weighs what its line does', () => {
    expect(read('src/lib/shiki.ts')).not.toContain("fontStyle: 'bold'");
    const code = read('src/components/code.css');
    const weight = Number(/font-weight: (\d+)/.exec(rule(code, '.cb-pre'))![1]);
    expect(weight).toBeLessThan(400);
    // A diff of the same code weighs the same.
    expect(rule(read('src/components/diff.css'), '.dv-row')).toContain(`font-weight: ${weight};`);
    const md = rule(read('src/components/markdown.css'), '.md-code');
    expect(md).toContain('font-weight: var(--w-regular)');
    expect(md).toContain('background-color: var(--fill-2)');
  });

  it('the live line says what it does now in full ink, its time and steps a step back', () => {
    const css = read('src/features/timeline/timeline.css');
    expect(css).toMatch(/\.work-live \.work-live-title,\s*\.work-live \.work-title-old \{\s*color: var\(--text\);/);
    expect(rule(css, '.work-live .work-time')).toContain('color: var(--text-2)');
  });
});

describe('edges', () => {
  it('the dock keeps the conversation’s least gutter and the scroller’s bar gutter', () => {
    expect(rule(read('src/features/session/session.css'), '.dock')).toContain('padding: 0 34px 18px');
    const tl = read('src/features/timeline/timeline.css');
    expect(tl).toContain('--gutter: max(24px, calc((100% - var(--column)) / 2));');
    expect(tl).toContain('scrollbar-gutter: stable both-edges');
  });

  it('the header’s working arc keeps clear of the title', () => {
    expect(read('src/features/session/work-mark.css')).toMatch(/\.tb-agent \{\s*margin-right: 5px;/);
  });
});

describe('the tablet’s drawer', () => {
  it('rounds its corners without clipping the sidebar’s scroller', () => {
    const web = read('src/web/web.css');
    const drawer = rule(web, 'html[data-web][data-drawer] .app-side');
    expect(drawer).toContain('border-radius: var(--r-float)');
    // The column clips in the window (app.css); with rounded corners that is a rounded clip round a scroller.
    expect(rule(read('src/app/app.css'), '.app-side')).toContain('overflow: hidden');
    expect(drawer).toContain('overflow: visible');
    expect(drawer).not.toMatch(/clip-path|contain:/);
  });
});

describe('the side panel’s diff', () => {
  it('one line number in the narrow panel, a fade before the edge, quiet skipped ranges', () => {
    const rail = read('src/features/rail/rail.css');
    expect(rail).toContain(".ch-diff .dv:not([data-status='added'], [data-status='deleted']) .dv-row:not([data-t='-']) .dv-n:first-child");
    expect(rule(rail, '.ch-diff .dv[data-cut]::after')).toContain('width: 56px');
    const sep = rule(rail, '.ch-diff .dv-sep');
    expect(sep).toContain('background-color: transparent');
    expect(sep).toContain('border-block: 0');
    // A diff that opens on a skipped range keeps its pull-up (the rule above ties with diff.css's and loads later).
    expect(rule(rail, '.ch-diff .dv-sep:first-child')).toContain('margin-top: -5px');
  });
});

describe('touch', () => {
  it('the composer’s chips are 36 px and the acts under an answer 40 px for a finger, the desktop unchanged', () => {
    const web = read('src/web/web.css');
    expect(web).toMatch(/html\[data-web\]\[data-touch\] :is\(\.tb-chip, \.chip-skel\) \{\s*height: 36px;/);
    expect(web).toMatch(/html\[data-web\]\[data-touch\] \.cmp-attach \{\s*width: 36px;\s*height: 36px;/);
    expect(web).toMatch(/html\[data-web\]\[data-touch\] :is\(\.turn-copy, \.turn-fork\) \{\s*--ib: 40px;/);
    // The drawer's scrim about 45% ink, the drawer with the depth of glass.
    expect(web).toContain('var(--shadow-glass), 0 0 0 100vmax rgb(0 0 0 / 0.45)');
    expect(rule(read('src/features/composer/composer.css'), '.tb-chip')).toContain('height: 28px');
  });

  it('ultracode is a disc of 36 off and keeps its mark’s centre at 18 on; the narrow pane’s discs are 36', () => {
    const web = read('src/web/web.css');
    // The generic padding leaves ultracode alone (it outranked .ux and .ux[data-on]).
    expect(rule(web, 'html[data-web][data-touch] .tb-chip:not(.ux)')).toContain('padding: 0 13px;');
    expect(rule(web, 'html[data-web][data-touch] .ux')).toContain('width: 36px');
    // Off the mark stands at 36 / 2; on, 11 in plus half the 14 px mark: 18 in both.
    const on = rule(web, 'html[data-web][data-touch] .ux[data-on]');
    expect(on).toContain('width: auto');
    expect(on).toContain('padding: 0 13px 0 11px');
    expect(web).toMatch(/@container cmp \(max-width: 520px\) \{\s*html\[data-web\]\[data-touch\] \.ux\[data-on\] \{\s*width: 36px;\s*padding: 0;/);
    expect(web).toMatch(/@container cmp \(max-width: 330px\) \{\s*html\[data-web\]\[data-touch\] \.tb-chip\.cm-mode \{\s*width: 36px;\s*padding: 0;/);
  });

  it('the acts under an answer keep the first glyph on the column’s edge with 40 px buttons', () => {
    const web = read('src/web/web.css');
    // timeline.css's -7 and -6 were sized for 26 px buttons: 7 px more of a 40 px one lies before its glyph.
    expect(rule(read('src/features/timeline/timeline.css'), '.turn-acts')).toContain('margin-left: -7px');
    expect(rule(web, 'html[data-web][data-touch] .turn-acts')).toContain('margin-left: -14px');
    expect(rule(web, 'html[data-web][data-touch] .turn-line > * + .turn-acts')).toContain('margin-left: -13px');
  });

  it('the title’s offset is a margin on the slot’s clock, so the roll’s copy and the drawer move nothing', () => {
    const web = read('src/web/web.css');
    const line = rule(web, 'html[data-web][data-touch] .topbar-title');
    expect(line).toContain('margin-left: max(0px, calc(50% - var(--column) / 2 - 65px))');
    expect(line).toContain('transition: margin-left calc(var(--d-3) * 1.3) var(--ease-out)');
    expect(line).not.toContain('padding-left');
    expect(rule(web, "html[data-web][data-touch] .app[data-sidebar='false'] .topbar-title")).toContain('margin-left: max(0px, calc(50% - var(--column) / 2 - 97px))');
    // The slot runs on the same clock (app.css), and the copy lies over the line's own padding box.
    const app = read('src/app/app.css');
    expect(rule(app, '.topbar-home')).toContain('width calc(var(--d-3) * 1.3) var(--ease-out)');
    expect(rule(app, '.title-ghost')).toContain('inset: 0');
  });

  it('the sidebar list ends on a hairline above the footer while rows pass under its fade, never a mask', () => {
    const web = read('src/web/web.css');
    const end = rule(web, 'html[data-web][data-touch] .side-foot::before');
    expect(end).toContain('animation-timeline: --side-list-y');
    expect(end).toContain('animation-range: calc(100% - 44px) 100%');
    expect(end).toContain('opacity: 0');
    expect(rule(web, 'html[data-web][data-touch] .side-list')).toContain('scroll-timeline: --side-list-y block');
    expect(rule(web, 'html[data-web][data-touch] .side')).toContain('timeline-scope: --side-list-y');
    expect(web).not.toMatch(/\.side-list[^{]*\{[^}]*mask/);
  });
});

describe('time and light', () => {
  it('a text renders no time of its own (the turn’s foot has it)', () => {
    expect(read('src/features/timeline/items.tsx')).not.toContain('<Stamp');
    expect(read('src/features/timeline/timeline.css')).not.toContain('.tl-item > .stamp');
  });

  it('the ground has no bloom while the chat waits on the person, as the field has none', () => {
    expect(read('src/features/session/SessionView.tsx')).toContain("const bloom = status === 'awaiting' ? null : bloomOf(");
  });
});
