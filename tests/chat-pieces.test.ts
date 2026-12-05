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
    expect(shade).not.toMatch(/mask|animation|transition|will-change/);
    // The same fade across the whole column (a radial one was weak at the column's edges, where lines begin): 28 px, solid at the pane.
    expect(shade).toContain('linear-gradient(to top, var(--sheet) 6px');
    expect(shade).toContain('transparent 28px) 50% 100% / var(--column) 28px no-repeat');
    // Only away from the end, and no element with an animation of its own over the scroller.
    expect(rule(css, '.tl[data-away]::after')).toContain('visibility: visible');
    // Away, what scrolls ends at the pane's top under the fade's foot (no line half behind the frost).
    expect(rule(css, '.tl[data-away] > .tl-scroll')).toContain('clip-path: inset(0 0 calc(var(--dock-h, 150px) - 34px) 0)');
    // The pill's glass takes no pointer; a plain box of its size over it is the button.
    expect(rule(css, '.tl-jump-glass')).toContain('pointer-events: none');

    const tl = read('src/features/timeline/Timeline.tsx');
    expect(tl).toContain('data-away={away || undefined}');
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
  });
});

describe('code and the live line', () => {
  it('code is never bold, and inline code weighs what its line does', () => {
    expect(read('src/lib/shiki.ts')).not.toContain("fontStyle: 'bold'");
    const code = read('src/components/code.css');
    expect(Number(/font-weight: (\d+)/.exec(rule(code, '.cb-pre'))![1])).toBeLessThan(400);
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
});
