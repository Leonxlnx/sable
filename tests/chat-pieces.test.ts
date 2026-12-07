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
    expect(rule(css, ".cb-dline[data-t='+']")).toContain('var(--add-bg)');
    // The edge mark 2 px inside the well's rim, which stays unbroken beside it.
    expect(rule(css, ".cb-dline[data-t='+']")).toContain('linear-gradient(var(--add-edge) 0 0) 2px 0 / 1px 100% no-repeat');
    expect(rule(css, ".cb-dline[data-t='-']")).toContain('linear-gradient(var(--del-edge) 0 0) 2px 0 / 1px 100% no-repeat');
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
    // The same fade across the whole column (a radial one was weak at the column's edges, where lines begin):
    // solid from the pane to 4 px over the pill's top (the pill stands 16 to 46 px up), gone 90 px up, so no
    // line stands half lit at the pill's height and no ring of ink lies round the pill.
    // Round 11: at rest the solid ink is laid to a whole line (whole-edges.ts `--tl-foot-x`, 0 while it moves).
    const solid = Number(/linear-gradient\(to top, var\(--sheet\) calc\((\d+)px \+ var\(--tl-foot-x, 0px\)\)/.exec(shade)?.[1]);
    expect(solid).toBeGreaterThanOrEqual(46 + 4);
    expect(shade).toContain('height: calc(50px + var(--tl-foot-x, 0px) + var(--tl-foot-fade, 42px));');
    expect(shade).toContain('transparent calc(50px + var(--tl-foot-x, 0px) + var(--tl-foot-fade, 42px) * 0.95)) 50% 100% / min(var(--column), calc(100% - 240px)) 100% no-repeat');
    expect(shade).not.toMatch(/ellipse \d+px \d+px at 50%/);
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
  const px = (r: string, prop: string) => Number(new RegExp(String.raw`(?:^|[;{\s])${prop}: (-?[\d.]+)px`).exec(r)?.[1]);

  it('the composer’s last line keeps the desktop’s 6 px inset all round with its 44 px controls', () => {
    const web = read('src/web/web.css');
    const composer = read('src/features/composer/composer.css');
    const bar = rule(web, 'html[data-web][data-touch] .cmp-bar');
    // The line lies in the pane's own padding (10 6 6): no negative margin pulls it toward the rim.
    expect(bar).not.toMatch(/margin:[^;]*-/);
    expect(rule(composer, '.cmp-card')).toContain('padding: 10px 6px 6px');
    expect(rule(web, 'html[data-web][data-touch] .cmp-card')).toContain('padding: 14px 6px 6px;');
    const h = px(bar, 'height');
    expect(h).toBe(44);
    expect(web).toMatch(/html\[data-web\]\[data-touch\] :is\(\.tb-chip, \.chip-skel\) \{\s*height: 44px;/);
    expect(web).toMatch(/html\[data-web\]\[data-touch\] \.cmp-attach \{\s*width: 44px;\s*height: 44px;/);
    // Round 11: the key grows with them (56 in the card's corner: 28 up) and the disc's centre is the key's.
    const key = /html\[data-web\]\[data-touch\] :is\(\.cmp-keys, \.cmp-send, \.cmp-stop\) \{\s*width: (\d+)px;\s*height: (\d+)px;/.exec(web);
    expect(6 + h / 2).toBe(Number(key?.[2]) / 2);
    expect(6 + h).toBeLessThanOrEqual(Number(key?.[2]));
    // Every control answers a finger over 44 px round it, whatever its paint.
    expect(web).toContain('width: max(100%, 44px);');
    expect(rule(composer, '.tb-chip')).toContain('height: 28px');
    // The drawer's scrim leaves the stage under half its light (55% ink, round 11); the drawer has the depth of glass
    // and a near cast on the stage's side dark enough that a line cut at its edge cannot be read.
    expect(web).toContain('var(--shadow-glass), 120px 0 80px 0 rgb(0 0 0 / 0.95), 40px 0 96px -12px rgb(0 0 0 / 0.86), 0 0 0 100vmax rgb(0 0 0 / 0.55)');
  });

  it('ultracode is a disc of 44 off and keeps its mark’s centre at 22 on; the narrow pane’s discs are 44', () => {
    const web = read('src/web/web.css');
    // The generic padding leaves ultracode alone (it outranked .ux and .ux[data-on]).
    expect(rule(web, 'html[data-web][data-touch] .tb-chip:not(.ux)')).toContain('padding: 0 16px;');
    expect(rule(web, 'html[data-web][data-touch] .ux')).toContain('width: 44px');
    // Off the mark stands at 44 / 2; on, 12 in plus half the 20 px mark: 22 in both.
    const on = rule(web, 'html[data-web][data-touch] .ux[data-on]');
    expect(on).toContain('width: auto');
    expect(on).toContain('padding: 0 16px 0 12px');
    // The narrow pane sheds in the desktop's order at the widths the larger controls need (560, 470, 400).
    expect(web).toMatch(/@container cmp \(max-width: 560px\) \{\s*html\[data-web\]\[data-touch\] \.ux\[data-on\] \{\s*width: 44px;\s*padding: 0;/);
    expect(web).toMatch(/@container cmp \(max-width: 470px\) \{\s*html\[data-web\]\[data-touch\] \.ph\[data-word\] > :is\(\.ph-model, \.ph-dot\) \{\s*display: none;/);
    expect(web).toMatch(/@container cmp \(max-width: 400px\) \{\s*html\[data-web\]\[data-touch\] \.tb-chip\.cm-mode \{\s*width: 44px;\s*padding: 0;/);
  });

  it('ultracode off is a control of its own: the bar’s gap before the phrase, no edge until held', () => {
    const composer = read('src/features/composer/composer.css');
    const web = read('src/web/web.css');
    // No pull toward the phrase on either: 8 px from the model's name it read as the model's icon.
    expect(rule(composer, '.ux:not([data-on])')).not.toContain('margin');
    expect(rule(web, 'html[data-web][data-touch] .ux:not([data-on])')).not.toContain('margin');
    expect(rule(composer, '.ux[data-on]')).not.toContain('margin');
    // A bare chip has no edge until it is held, open or on: no hover edge (on touch it stuck after a tap).
    expect(composer).not.toMatch(/\.ux:not\(\[data-on\]\):hover[^{]*\{[^}]*--chip-ring/);
    // Touch: the disc is drawn at 44 (round 11), so its reach is its own box (the generic `max(100%, 44px)`,
    // centred) and ends at least 4 px before the phrase's words begin.
    const gap = px(rule(composer, '.cmp-agent'), 'gap');
    const tdisc = px(rule(web, 'html[data-web][data-touch] .ux'), 'width');
    const tph = Number(/padding: 0 (\d+)px;/.exec(rule(web, 'html[data-web][data-touch] .tb-chip:not(.ux)'))?.[1]);
    expect(tdisc).toBe(44);
    expect(web).not.toContain('html[data-web][data-touch] .ux:not([data-on])::after');
    // The reach (`max(100%, 44px)`, centred) overhangs a disc narrower than 44 by half the difference on each side;
    // what stands between its end and the phrase's first word is the bar's gap and the chip's padding less that.
    const overhang = (Math.max(tdisc, 44) - tdisc) / 2;
    expect(gap).toBeGreaterThan(0);
    expect(gap + tph - overhang).toBeGreaterThanOrEqual(4);
  });

  it('ultracode on is quieter than the mode chip: no fill at rest, the lit hairline', () => {
    const composer = read('src/features/composer/composer.css');
    const on = rule(composer, '.ux[data-on]');
    expect(on).not.toContain('--chip-bg');
    expect(on).not.toContain('font-weight');
    expect(on).toContain('--chip-ring: var(--press-down)');
    // The mode chip stays the bar's one fill at rest.
    expect(rule(composer, '.cm-mode')).toContain('--chip-bg: var(--fill-2)');
  });

  // Round 10 (the brief: touch-sized glyphs): the desktop keeps 26 px boxes 2 apart; touch has 36 px
  // boxes with 18 px glyphs, the first glyph still on the column's edge, each reached over 44 px.
  it('the acts under an answer: the desktop’s 26 px boxes, touch-sized glyphs on touch, each reached over 44 px', () => {
    const web = read('src/web/web.css');
    const tl = read('src/features/timeline/timeline.css');
    expect(rule(tl, '.turn-fork')).toContain('--ib: 26px');
    expect(rule(tl, '.turn-acts')).toContain('gap: 2px');
    expect(rule(web, 'html[data-web][data-touch] :is(.turn-copy, .turn-fork)')).toContain('--ib: 36px');
    // Half of the box's air beyond the glyph hangs into the margin: (36 - 18) / 2.
    expect(rule(web, 'html[data-web][data-touch] .turn-acts')).toContain('margin-left: -9px');
    const reach = rule(web, 'html[data-web][data-touch] :is(.turn-copy, .turn-fork)::after');
    expect(reach).toContain('width: 44px');
    expect(reach).toContain('height: 44px');
  });

  it('the title stands 12 px after the toggle, on the column’s edge only when that is within about 24 px', () => {
    const web = read('src/web/web.css');
    const line = rule(web, 'html[data-web][data-touch] .topbar-title');
    expect(line).toContain('transition: margin-left calc(var(--d-3) * 1.3) var(--ease-out)');
    expect(line).not.toContain('padding-left');
    // Evaluate the margin as the browser does: --tt-col for a stage, then the rule's own expression.
    const expr = /margin-left: max\((\d+)px, calc\(var\(--tt-col\) - (\d+) \* max\(0px, var\(--tt-col\) - (\d+)px\)\)\)/.exec(line);
    expect(expr).not.toBeNull();
    const [floor, steep, edge] = expr!.slice(1).map(Number);
    const margin = (col: number) => Math.max(floor, col - steep * Math.max(0, col - edge));
    const open = Number(/--tt-col: calc\(50% - var\(--column\) \/ 2 - (\d+)px\)/.exec(line)?.[1]);
    const away = Number(/--tt-col: calc\(50% - var\(--column\) \/ 2 - (\d+)px\)/.exec(rule(web, "html[data-web][data-touch] .app[data-sidebar='false'] .topbar-title"))?.[1]);
    expect([open, away]).toEqual([65, 97]);
    // The line's own padding (6) and the bar's gap (4) after the toggle: 2 more make the 12.
    expect(rule(read('src/app/app.css'), '.topbar-title')).toContain('padding-left: 6px');
    expect(4 + 6 + floor).toBe(12);
    // The column's edge 15 px further: taken. 30 px further: the title stays 12 after the toggle. Left of it: too.
    expect(margin(15)).toBe(15);
    expect(margin(26)).toBe(26);
    expect(margin(30)).toBe(floor);
    expect(margin(195)).toBe(floor);
    expect(margin(-75)).toBe(floor);
    // The slot runs on the same clock (app.css), and the copy lies over the line's own padding box.
    const app = read('src/app/app.css');
    expect(rule(app, '.topbar-home')).toContain('width calc(var(--d-3) * 1.3) var(--ease-out)');
    expect(rule(app, '.title-ghost')).toContain('inset: 0');
  });

  it('a tapped button keeps no hover fill: hover fills only for a pointer that hovers', () => {
    const ui = read('src/styles/ui.css');
    expect(ui).toMatch(/@media \(hover: hover\) \{\s*\.icon-btn:hover \{/);
    expect(ui).not.toMatch(/^\.icon-btn:hover/m);
    expect(read('src/app/app.css')).toMatch(/@media \(hover: hover\) \{\s*\.topbar-home:hover \{/);
    expect(read('src/features/sidebar/sidebar.css')).toMatch(/@media \(hover: hover\) \{\s*\.sgroup-tool:hover,\s*\.srow-act:hover \{/);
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
