import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { TimelineItem } from '@shared/protocol';
import { SHORT_CODE } from '@/components/Markdown';
import { runsOn } from '@/features/timeline/Turn';

/**
 * Craft of desk round 7: the pieces of a conversation that read as one line, one box and one key.
 * Source rules for what is CSS, the pure rule for the acts under a run of the agent's own turns.
 */
const read = (p: string) => readFileSync(resolve(__dirname, '..', p), 'utf8').replace(/\r\n/g, '\n');
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const rule = (css: string, sel: string) => new RegExp(`(?:^|\\n)${esc(sel)} \\{([^}]*)\\}`).exec(css)?.[1] ?? '';

describe('the Worked line', () => {
  const css = read('src/features/timeline/timeline.css');
  it('the files mark follows the steps with the line’s own dot, 8 px either side', () => {
    const line = rule(css, '.work-line');
    const changes = rule(css, '.work-changes');
    const dot = rule(css, '.work-changes::before');
    expect(dot).toContain("content: '·'");
    // After the caret: the line's right padding plus the mark's own margin.
    const pad = Number(/padding: 0 (\d+)px 0 8px/.exec(line)?.[1]);
    const pull = Number(/margin-left: (-?\d+)px/.exec(changes)?.[1]);
    const gap = Number(/gap: (\d+)px/.exec(rule(css, '.work-head'))?.[1]);
    expect(pad + gap + pull).toBe(8);
    // Before the mark: the dot's margin and the flex gap.
    expect(Number(/margin-right: (\d+)px/.exec(dot)?.[1]) + Number(/gap: (\d+)px/.exec(changes)?.[1])).toBe(8);
  });

  it('a nested run’s guide lies on its level’s guide and runs its whole length', () => {
    expect(css).toMatch(/\.tl-steps\.nest\[data-settled\] > \.collapse-inner > \.story::before \{\s*left: calc\(var\(--gutter\) \+ 5px\);\s*top: 0;\s*bottom: 0;/);
    expect(rule(css, '.tg > .tl-fold.nest::before')).toContain('left: calc(var(--gutter) + 5px)');
  });

  it('a heading that opens the answer under the work line has its air', () => {
    expect(css).toContain(".tg > :is(.fold-line, .fold-run) ~ .fold-text:not(.nest) > .collapse-inner > .tl-item[data-t='text'] .md > :is(h1, h2, h3):first-child {\n  margin-top: 10px;");
  });

  it('a failed command says so right after its words, and a thought is the quietest row', () => {
    const tool = read('src/features/timeline/Tool.tsx');
    expect(tool).toContain('<span className="tool-fail tool-exit num">exit {exit}</span>');
    expect(tool.indexOf('tool-exit')).toBeLessThan(tool.indexOf('<span className="tool-meta">\n          <ToolMeta'));
    expect(rule(css, '.think-row .tool-title')).toContain('color: var(--text-3)');
  });

  it('the conversation dissolves under the top bar over about 40 px', () => {
    const fade = rule(css, '.tl::before');
    expect(fade).toContain('height: 48px');
    expect(fade).toContain('linear-gradient(to bottom, var(--sheet) 8px, transparent)');
  });
});

describe('markdown', () => {
  const css = read('src/components/markdown.css');
  it('no rule right after a code block: it keeps its room and loses its line', () => {
    const r = rule(css, '.md > .cb + hr');
    expect(r).toContain('height: 0');
    expect(r).toContain('background: none');
  });

  it('code in a table’s cell is plain mono a step back, no chip', () => {
    const r = rule(css, '.md-table td .md-code');
    expect(r).toContain('background-color: transparent');
    expect(r).toContain('color: var(--text-2)');
    expect(r).toContain('padding: 0');
  });

  it('a short command stays whole on its line', () => {
    expect('docker compose up -d postgres'.length).toBeLessThanOrEqual(SHORT_CODE);
  });
});

describe('cards that ask', () => {
  const css = read('src/features/prompts/prompts.css');
  it('Next is a ghost until a choice is made; the pager’s dead end is the dimmest ink', () => {
    const next = rule(css, '.qc-foot .btn-primary:disabled:not([data-busy])');
    expect(next).toContain('--btn-bg: transparent');
    expect(next).toContain('box-shadow: none');
    expect(rule(css, '.qc-step:disabled')).toContain('color: var(--text-4)');
  });

  it('a plan’s second approval is a ghost, the card’s inset is even, and its title stands once while it waits', () => {
    expect(rule(css, ".pc[data-kind='plan'] .pc-foot-yes .btn:not(.btn-primary)")).toContain('--btn-bg: transparent');
    expect(rule(css, '.pc')).toContain('padding: 14px;');
    const tool = read('src/features/timeline/Tool.tsx');
    expect(tool).toContain("(open || waiting ? '' : planTitle(plan))");
    expect(rule(read('src/features/timeline/timeline.css'), '.plan[data-quiet]')).toContain('background-color: transparent');
  });

  it('the task strip is the pane’s glass, cut flush round the pane’s corners', () => {
    expect(rule(css, '.ts')).not.toContain('background');
    const glass = rule(css, '.ts::after');
    expect(glass).toContain('background-color: var(--glass-pane)');
    expect(glass).toContain('backdrop-filter: var(--blur-pane)');
    // Only the wedges outside the pane's corners are painted in the 20 px behind the pane.
    expect(glass).toContain('linear-gradient(#000 0 0) 0 0 / 100% calc(100% - 20px) no-repeat');
    expect(glass).toContain('radial-gradient(circle at 100% 100%, transparent 20px, #000 20.5px) 0 100% / 20px 20px no-repeat');
    expect(rule(css, ':root[data-quality] .ts::after')).toContain('background-color: var(--glass-pane-solid)');
  });
});

describe('widgets, the side panel and the sidebar’s foot', () => {
  it('"Show all" stands under the frame; the cut is a short dissolve', () => {
    const css = read('src/features/genui/genui.css');
    expect(rule(css, '.gw-fade')).toContain('height: 28px');
    expect(rule(css, '.gw-more')).toContain('bottom: -36px');
    expect(rule(css, '.gw-frame:has(> .gw-more)')).toContain('margin-bottom: 40px');
  });

  it('the Demo dashboard’s peak band shows with its label, on hover', () => {
    const w = read('server/providers/demo-widgets.ts');
    expect(w).toContain('<span class="dw-peak">Peak 1,612 rps');
    expect(w).toContain('.dw-peak,.dw-band{opacity:0');
    expect(w).toContain('<rect class="dw-band"');
  });

  it('the side panel’s diff is one well: no card round it, the gutter’s own ink', () => {
    const rail = read('src/features/rail/rail.css');
    expect(rule(rail, '.ch-item[data-open]')).not.toContain('background');
    expect(rule(rail, '.ch-diff .dv')).toContain('background-color: var(--well-solid)');
    expect(read('src/components/diff.css')).toContain('var(--well-solid);\n  box-shadow: inset 1px 0 0 var(--row-edge);');
  });

  it('the footer’s meter ends in dither and its mark has no disc', () => {
    const css = read('src/features/accounts/accounts.css');
    expect(rule(css, '.acs-foot-used .acs-meter:not([data-level]) .meter-fill::after')).toContain('display: block');
    expect(rule(css, '.acs-trigger-mark')).not.toContain('background');
  });

  it('a notification’s time stands right after its detail', () => {
    const css = read('src/features/timeline/synthetic.css');
    const meta = rule(css, '.tl .syn .row-btn > .tool-meta');
    expect(meta).toContain('margin-left: 0');
    expect(meta).toContain('order: 0');
  });
});

describe('acts under a run of the agent’s own turns', () => {
  const user = (id: string, text: string, extra: object = {}) => ({ id, type: 'user', text, ts: 1, ...extra }) as unknown as TimelineItem;
  const note = '<task-notification>\n<task-id>a1</task-id>\n<status>completed</status>\n<summary>Background command "Run tests" completed</summary>\n</task-notification>';
  const items: Record<string, TimelineItem> = {
    u1: user('u1', 'refactor the session module', { authored: true }),
    n1: user('n1', note),
    n2: user('n2', note),
    t1: { id: 't1', type: 'text', text: 'Done.', ts: 2 } as unknown as TimelineItem,
  };

  it('once, under the newest: a turn a notification began hides them while another follows', () => {
    expect(runsOn(items, 'n1', 'n2')).toBe(true);
    expect(runsOn(items, 'n2', undefined)).toBe(false);
  });

  it('the person’s own turn keeps its acts, and so does the last of the agent’s before the person writes', () => {
    expect(runsOn(items, 'u1', 'n1')).toBe(false);
    expect(runsOn(items, 'n1', 'u1')).toBe(false);
  });
});
