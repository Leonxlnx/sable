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

  it('“Jump to latest” stands over ink: a shade in the sheet’s colour over the column, never a mask', () => {
    const shade = rule(read('src/features/timeline/timeline.css'), '.tl-jump-shade');
    expect(shade).toContain('var(--sheet)');
    expect(shade).toContain('pointer-events: none');
    expect(shade).not.toContain('mask');
    expect(read('src/features/timeline/Timeline.tsx')).toContain('className="tl-jump-shade"');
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
