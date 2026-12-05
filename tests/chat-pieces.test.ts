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

  it('speaks the Changes tab’s language: ink text, a tinted row with a 3px bar, colour only in the sign', () => {
    const css = read('src/components/code.css');
    expect(rule(css, ".cb-dline[data-t='+']")).toContain('background: var(--add-bg)');
    expect(rule(css, ".cb-dline[data-t='+']")).toContain('inset 3px 0 0 var(--add)');
    expect(rule(css, ".cb-dline[data-t='-']")).toContain('inset 3px 0 0 var(--del)');
    const theme = read('src/lib/shiki.ts');
    expect(theme).toContain("{ scope: ['markup.inserted', 'markup.deleted'], settings: { foreground: 'var(--syn-fg)' } }");
    expect(theme).toContain("{ scope: ['punctuation.definition.inserted'], settings: { foreground: 'var(--add)' } }");
  });
});

describe('fades', () => {
  it('a cut line fades at the well’s right edge by an overlay on the scroller’s own timeline', () => {
    for (const [file, holder, name] of [
      ['src/components/code.css', '.cb', 'cb-x'],
      ['src/components/diff.css', '.dv', 'dv-x'],
    ]) {
      const css = read(file);
      const fade = rule(css, `${holder}::after`);
      expect(fade).toContain('linear-gradient(to right, transparent, var(--well-solid))');
      expect(fade).toContain(`animation-timeline: --${name}`);
      expect(fade).toContain('opacity: 0');
      expect(fade).toContain('pointer-events: none');
      expect(fade).not.toContain('mask');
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
