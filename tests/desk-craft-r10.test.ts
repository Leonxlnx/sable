import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { TimelineItem } from '@shared/protocol';
import { stepCount, stepNoun, thoughtFor } from '@shared/step-word';

/**
 * Craft of desk round 10: the words a work line counts in, a thought's duration, and the source rules
 * of the pieces that read as one thing (the plan's row, the acts row, the fade by "Jump to latest",
 * the drawer's scrim, the sidebar's empty row, home on a wide window).
 */
const read = (p: string) => readFileSync(resolve(__dirname, '..', p), 'utf8').replace(/\r\n/g, '\n');
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const rule = (css: string, sel: string) => new RegExp(`(?:^|\\n)${esc(sel)} \\{([^}]*)\\}`).exec(css)?.[1] ?? '';

const tool = (id: string, kind: string) => ({ id, type: 'tool', kind, ts: 1, title: id, status: 'done', detail: {} }) as unknown as TimelineItem;
const think = (id: string, ts: number, endedAt?: number) => ({ id, type: 'thinking', ts, endedAt, text: '', streaming: false }) as unknown as TimelineItem;

describe('the word a work line counts in', () => {
  const items: Record<string, TimelineItem> = {
    c1: tool('c1', 'bash'),
    c2: tool('c2', 'bash'),
    e1: tool('e1', 'edit'),
    w1: tool('w1', 'write'),
    r1: tool('r1', 'read'),
    h1: think('h1', 1, 2),
    n1: { id: 'n1', type: 'notice', ts: 1, text: 'API overloaded' } as unknown as TimelineItem,
  };

  it('names the kind when every counted step is of it, whatever else the run shows', () => {
    // Two commands among a retry notice and a thought: "2 commands", what the opened run shows of steps.
    expect(stepNoun(items, ['n1', 'h1', 'c1', 'h1', 'c2'], 2)).toBe('command');
    expect(stepNoun(items, ['e1', 'w1'], 2)).toBe('edit');
  });

  it('a mix, a count it cannot account for, or nothing counted stays "steps"', () => {
    expect(stepNoun(items, ['c1', 'e1'], 2)).toBe('step');
    expect(stepNoun(items, ['c1', 'r1'], 2)).toBe('step');
    expect(stepNoun(items, ['c1'], 2)).toBe('step');
    expect(stepNoun(items, ['h1'], 0)).toBe('step');
  });

  it('says the count in its word, one and many', () => {
    expect(stepCount(2, stepNoun(items, ['n1', 'h1', 'c1', 'c2'], 2))).toBe('2 commands');
    expect(stepCount(1, stepNoun(items, ['e1'], 1))).toBe('1 edit');
    expect(stepCount(3, stepNoun(items, ['c1', 'e1', 'r1'], 3))).toBe('3 steps');
    expect(stepCount(1, 'step')).toBe('1 step');
  });
});

describe('a thought says how long', () => {
  it('under a second reads as a second, an unknown span falls back to the thoughts’ own times', () => {
    expect(thoughtFor({}, [], 400)).toBe(1000);
    expect(thoughtFor({}, [], 14_200)).toBe(14_200);
    const items = { h1: think('h1', 1_000, 1_300), h2: think('h2', 5_000, 7_500) };
    expect(thoughtFor(items, ['h1', 'h2'], null)).toBe(2_800);
    // Nothing says how long: no figure is made up.
    expect(thoughtFor({ h3: think('h3', 1_000) }, ['h3'], null)).toBe(0);
  });
});

describe('pieces that read as one thing', () => {
  const tl = read('src/features/timeline/timeline.css');

  it('a plan waiting for its approval: no "Waiting for you" line under its row', () => {
    const view = read('src/features/timeline/TurnView.tsx');
    expect(view).toContain("else if (it?.type === 'tool' && it.kind === 'plan' && it.status === 'awaiting') planAsks = true;");
    expect(view).toContain('|| (planAsks && !stepping)');
  });

  it('the acts row: the address in the chip’s own legible tone, the figures clear of the chip', () => {
    expect(rule(tl, '.preview-host')).toContain('color: var(--text-3)');
    expect(rule(tl, '.turn-line > .preview-btn ~ .turn-hover')).toContain('margin-left: 4px');
  });

  it('away from the end the column has faded out wholly up to the pill’s top, with no ring of ink round it', () => {
    const away = rule(tl, '.tl::after');
    // The pill stands 16 to 46 px over the layer's foot: solid ink to 50.
    expect(away).toContain('linear-gradient(to top, var(--sheet) calc(50px + var(--tl-foot-x, 0px)),');
    expect(away).not.toMatch(/ellipse \d+px \d+px at 50%/);
  });

  // Round 11: 55% ink, and a near cast that takes the half words at the drawer's edge (tests/tablet-fingers.test.ts).
  it('the drawer’s scrim is 55% ink', () => {
    expect(read('src/web/web.css')).toContain('0 0 0 100vmax rgb(0 0 0 / 0.55)');
  });

  it('the sidebar’s empty state is one row, no sentence', () => {
    const side = read('src/features/sidebar/Sidebar.tsx');
    expect(side).not.toContain('Open a folder to start your first session.');
    expect(side).toContain('className="side-new side-open"');
  });

  it('home on a wide window: the heading one size up, the pane the column’s width (its glide to the dock stays a pure move)', () => {
    const home = read('src/features/home/home.css');
    const wide = /@media \(min-width: 1700px\) \{([\s\S]*?)\n\}/.exec(home)?.[1] ?? '';
    expect(wide).toContain('font-size: calc(var(--t-display) * 1.19);');
    expect(wide).not.toContain('.home-center');
    expect(rule(home, '.home-center')).toContain('width: min(var(--column), 100%);');
  });

  it('"Show all" on a long plan lets it grow in the dock and in the triage deck alike, and keeps the focus', () => {
    // The cascade for a whole plan (`.pc-plan[data-whole]`), in the dock and inside the deck (`.tri`): prompts.css,
    // then triage.css (loaded later); the most specific rule that sets max-height wins, the later one on a tie.
    const sheets = [read('src/features/prompts/prompts.css'), read('src/features/triage/triage.css')];
    const winner = (inDeck: boolean) => {
      let best: { spec: number; order: number; value: string } | null = null;
      let order = 0;
      for (const css of sheets)
        for (const m of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^}]*)\}/g)) {
          order++;
          const value = /(?:^|;)\s*max-height:\s*([^;]+);/.exec(m[2])?.[1]?.trim();
          if (!value) continue;
          for (const sel of m[1].split(',').map((x) => x.trim())) {
            const parts = sel.split(/\s+/);
            if (!/^\.pc-plan(\[data-whole\])?$/.test(parts.at(-1)!)) continue;
            const anc = parts.slice(0, -1);
            if (anc.some((a) => a !== '.tri') || (anc.length > 0 && !inDeck)) continue;
            const spec = (sel.match(/\.[\w-]+|\[[^\]]+\]/g) ?? []).length;
            if (!best || spec >= best.spec) best = { spec, order, value };
          }
        }
      return best?.value;
    };
    expect(winner(false)).toBe('none');
    expect(winner(true)).toBe('none');
    // The button goes once the plan is whole: its focus moves to the plan, never to the document.
    const card = read('src/features/prompts/PermissionCard.tsx');
    expect(card).toContain('tabIndex={expand ? -1 : undefined}');
    expect(card).toMatch(/setWhole\(true\);\s*ref\.current\?\.focus\(\{ preventScroll: true \}\);/);
  });
});
