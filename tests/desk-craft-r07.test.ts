import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { TimelineItem } from '@shared/protocol';
import { Markdown } from '@/components/Markdown';
import { commandOnly, handsActsOn, runsOn } from '@/features/timeline/Turn';
import type { TurnGroup } from '@/features/timeline/turns';

/**
 * Craft of desk round 7: the pieces of a conversation that read as one line, one box and one key.
 * Source rules for what is CSS, the pure rule for the acts under a run of the agent's own turns.
 */
const read = (p: string) => readFileSync(resolve(__dirname, '..', p), 'utf8').replace(/\r\n/g, '\n');
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const rule = (css: string, sel: string) => new RegExp(`(?:^|\\n)${esc(sel)} \\{([^}]*)\\}`).exec(css)?.[1] ?? '';

describe('the Worked line', () => {
  const css = read('src/features/timeline/timeline.css');
  it('the files mark follows the steps with the line’s own dot, 8 px either side, and the caret ends the line', () => {
    const line = rule(css, '.work-line');
    const changes = rule(css, '.work-changes');
    const dot = rule(css, '.work-changes::before');
    expect(dot).toContain("content: '·'");
    // After the steps (the caret is not there when files follow): the line's right padding plus the mark's own margin.
    const pad = Number(/padding: 0 (\d+)px 0 8px/.exec(line)?.[1]);
    const pull = Number(/margin-left: (-?\d+)px/.exec(changes)?.[1]);
    const gap = Number(/gap: (\d+)px/.exec(rule(css, '.work-head'))?.[1]);
    expect(pad + gap + pull).toBe(8);
    // Before the mark: the dot's margin and the flex gap.
    expect(Number(/margin-right: (\d+)px/.exec(dot)?.[1]) + Number(/gap: (\d+)px/.exec(changes)?.[1])).toBe(8);
    // The caret after the figures: the files' right padding, the head's gap and its pull make 8.
    const end = rule(css, '.work-end-caret');
    const filesPad = Number(/padding: 0 (\d+)px 0 0/.exec(changes)?.[1]);
    expect(filesPad + gap + Number(/margin-left: (-?\d+)px/.exec(end)?.[1])).toBe(8);
    const view = read('src/features/timeline/TurnView.tsx');
    expect(view).toContain('{!files && <Icon name="caret-right" size={10} className="row-caret" />}');
    expect(view.indexOf('className="work-end-caret"')).toBeGreaterThan(view.indexOf('className="work-changes num"'));
  });

  it('one bracket per checkpoint: a note ends its guide at its words, the next checkpoint starts at its line', () => {
    expect(rule(css, '.tg > .fold-text.nest::before')).toContain('bottom: 12px');
    expect(rule(css, '.tg > .fold-text.nest + .fold-run.nest::before')).toContain('top: 19px');
    const first = rule(css, '.tg > .fold-run > .collapse-inner > .seg-work > .tl-fold.nest::before');
    expect(first).toContain("content: ''");
    expect(first).toContain('left: calc(var(--gutter) + 5px)');
  });

  it('one guide per level: the head run’s line lies on the guide’s x, and inside a nested fold only the fold draws it', () => {
    const head = rule(css, '.tl-steps.nest[data-settled] > .collapse-inner > .story::before');
    const fold = rule(css, '.tg > .tl-fold.nest::before');
    const x = /left: ([^;]+);/.exec(fold)?.[1];
    expect(x).toBeTruthy();
    expect(head).toContain(`left: ${x};`);
    // Two 1 px lines on one x double the ink: the story's own line goes where the fold's runs.
    expect(rule(css, '.tl-fold.nest .tl-steps[data-settled] > .collapse-inner > .story::before')).toContain('content: none');
  });

  it('a heading that opens the answer under the work line stands near it, no hole between', () => {
    expect(css).toContain(".tg > :is(.fold-line, .fold-run) ~ .fold-text:not(.nest) > .collapse-inner > .tl-item[data-t='text'] .md > :is(h1, h2, h3):first-child {\n  margin-top: 4px;");
  });

  it('a failed command says so right after its words, and a thought is the quietest row', () => {
    const tool = read('src/features/timeline/Tool.tsx');
    expect(tool).toContain('<span className="tool-fail tool-exit num">exit {exit}</span>');
    expect(tool.indexOf('tool-exit')).toBeLessThan(tool.indexOf('<span className="tool-meta">\n          <ToolMeta'));
    expect(rule(css, '.think-row .tool-title')).toContain('color: var(--text-3)');
  });

  it('the conversation dissolves under the top bar, and its first message starts where the fade is clear', () => {
    const fade = Number(/height: (\d+)px/.exec(rule(css, '.tl::before'))?.[1]);
    const top = Number(/padding: (\d+)px 0 /.exec(rule(css, '.tl-content'))?.[1]);
    // About 40 px of dissolve under the bar...
    expect(fade).toBeGreaterThanOrEqual(40);
    // ...and nothing of a chat not scrolled yet lies under it.
    expect(top).toBeGreaterThanOrEqual(fade);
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
    const html = (text: string) => renderToStaticMarkup(createElement(Markdown, { text, streaming: false }));
    expect(html('Then run `docker compose up -d postgres` once.')).toContain('<code class="md-code" data-short="">docker compose up -d postgres</code>');
    expect(html('Then run `docker compose -f deploy/compose.yaml up -d postgres redis` once.')).not.toContain('data-short');
  });
});

describe('cards that ask', () => {
  const css = read('src/features/prompts/prompts.css');
  it('Next is the quiet filled key until a choice is made (the primitive’s own state); the pager’s dead end is the dimmest ink', () => {
    // No override in the card: the primitive's not-ready key (one fill step, its hairline, dim words).
    expect(css).not.toContain('.qc-foot .btn-primary:disabled');
    const ui = read('src/styles/ui.css');
    const ready = rule(ui, ".btn-primary:disabled:not([data-busy]),\n.btn-primary[aria-disabled='true']:not([data-busy])");
    expect(ready).toContain('--btn-bg: var(--fill-2)');
    expect(ready).toContain('box-shadow: inset 0 0 0 1px var(--line)');
    expect(read('src/features/prompts/QuestionCard.tsx')).toMatch(/className="btn btn-primary" disabled=\{!x\.ready\}/);
    expect(rule(css, '.qc-step:disabled')).toContain('color: var(--text-4)');
  });

  it('a plan’s second approval is the plain filled key, the card’s inset is even, and the folded plan keeps its title while it waits', () => {
    expect(css).not.toContain(".pc[data-kind='plan'] .pc-foot-yes .btn:not(.btn-primary)");
    expect(rule(css, '.pc')).toContain('padding: 14px;');
    const tool = read('src/features/timeline/Tool.tsx');
    expect(tool).toContain("(open ? '' : planTitle(plan))");
    const tl = read('src/features/timeline/timeline.css');
    expect(rule(tl, '.plan[data-quiet]')).toContain('background-color: transparent');
    expect(rule(tl, '.plan-about')).toContain('color: var(--text-2)');
    expect(rule(tl, '.plan-about::before')).toContain("content: '·'");
    // A plan cut by its fade offers to show the rest.
    expect(read('src/features/prompts/PermissionCard.tsx')).toContain('<FadeScroll className="pc-plan scroll" expand>');
    expect(rule(css, '.pc-plan[data-whole]')).toContain('max-height: none');
  });

  it('the task strip is the pane’s glass, cut round the pane’s corners with its layers overlapping', () => {
    expect(rule(css, '.ts')).not.toContain('background');
    const glass = rule(css, '.ts::after');
    expect(glass).toContain('background-color: var(--glass-pane)');
    expect(glass).toContain('backdrop-filter: var(--blur-pane)');
    const cut = /--ts-cut:([^;]*);/.exec(glass)?.[1] ?? '';
    // The pane's corners, never a raw radius.
    expect(cut).not.toMatch(/\b20(\.5)?px/);
    expect(cut.match(/var\(--r-pane\) var\(--r-pane\) no-repeat/g)).toHaveLength(2);
    // The rectangle reaches into the corners' band (layers that only touch show a seam at 125% and 150%).
    const reach = Number(/100% calc\(100% - var\(--r-pane\) \+ ([\d.]+)px\)/.exec(cut)?.[1]);
    expect(reach).toBeGreaterThanOrEqual(1);
    expect(rule(css, ':root[data-quality] .ts::after')).toContain('background-color: var(--glass-pane-solid)');
  });
});

describe('widgets, the side panel and the sidebar’s foot', () => {
  it('"Show all" stands under the frame; the cut is a short dissolve', () => {
    const css = read('src/features/genui/genui.css');
    // Since genui-r01 the cut lies between two lines (the frame says where): the dissolve takes the last one whole.
    expect(rule(css, '.gw-fade')).toContain('height: 44px');
    expect(rule(css, '.gw-more')).toContain('bottom: -36px');
    expect(rule(css, '.gw-frame:has(> .gw-more)')).toContain('margin-bottom: 40px');
  });

  it('the Demo dashboard’s request rate is one smooth curve with headroom over its peak', async () => {
    const { DASHBOARD_WIDGET: w } = await import('../server/providers/demo-widgets');
    const line = /<path d="(M[^"]+)" fill="none"/.exec(w)?.[1] ?? '';
    // Cubic segments through the points, no straight polyline.
    expect(line).toContain(' C');
    expect(line).not.toMatch(/ L\d/);
    // Every y on the line (points and control points of a monotone curve stay within the points' range):
    // the highest stands 10% of the plot under its top edge (120 high: y >= 12).
    const ys = [...line.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map((m) => Number(m[2]));
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(11.9);
    expect(Math.min(...ys)).toBeLessThan(13);
  });

  it('the Demo dashboard’s peak band stands at rest; its label comes on hover or focus, outside the heading', async () => {
    const { DASHBOARD_WIDGET: w } = await import('../server/providers/demo-widgets');
    // The band is drawn at rest: nothing hides it.
    expect(w).toContain('<rect class="dw-band"');
    expect(w).not.toMatch(/\.dw-band[^{]*\{[^}]*opacity:0/);
    // The label is no part of the heading's name, and keyboard and touch reach it through the chart.
    expect(w).toMatch(/<h3>Request rate<\/h3>/);
    expect(w).toMatch(/<svg[^>]*tabindex="0"/);
    expect(w).toContain('.dw-chart:is(:hover,:focus-within) .dw-peak{opacity:1}');
  });

  it('the side panel’s file is one well: its row the well’s first line, the diff the rest in the same ink, lines wrapped', () => {
    const rail = read('src/features/rail/rail.css');
    expect(rule(rail, '.ch-item[data-open]')).toContain('background-color: var(--well-solid)');
    const dv = rule(rail, '.ch-diff .dv');
    expect(dv).toContain('background-color: var(--well-solid)');
    expect(dv).toContain('border: 0');
    // Square on top, where the row is: no gap and no second shape between the row and the diff.
    expect(dv).toContain('border-radius: 0 0 ');
    expect(rule(rail, '.ch-diff')).toContain('padding: 0 0 2px');
    expect(rule(rail, '.ch-diff .dv-code')).toContain('white-space: pre-wrap');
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
  const turn = (key: string, state: TurnGroup['state'], answer: boolean) => ({ kind: 'turn', key, state, segments: [{ answer: answer ? 't1' : undefined }], ids: [key], end: null }) as unknown as TurnGroup;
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

  it('Copy and Fork are handed on only to a later turn of the run that is settled and has its answer', () => {
    const t1 = turn('n1', 'done', true);
    const on = (...next: unknown[]) => handsActsOn(items, [t1, ...(next as TurnGroup[])], 0);
    expect(on(turn('n2', 'done', true))).toBe(true);
    // The next turn still runs, or failed: this turn keeps them.
    expect(on(turn('n2', 'running', false))).toBe(false);
    expect(on(turn('n2', 'running', true))).toBe(false);
    expect(on(turn('n2', 'failed', true))).toBe(false);
    // An own turn with nothing to answer is passed over, to the one that answers; alone at the end it takes nothing.
    expect(on(turn('n2', 'done', false))).toBe(false);
    expect(on(turn('n2', 'done', false), turn('n1', 'done', true))).toBe(true);
    // The last turn, a person's next turn, or a row that is no turn.
    expect(on()).toBe(false);
    expect(on(turn('u1', 'done', true))).toBe(false);
    expect(on({ kind: 'item', key: 't1', id: 't1' })).toBe(false);
  });

  // Round 9 (X-notifications): a copy-and-fork pair stood under every short message of a run.
  it('the person’s own turn joins the run with a short answer, and keeps its acts with a long one', () => {
    const mine = turn('u1', 'done', true);
    expect(handsActsOn(items, [mine, turn('n1', 'done', true)], 0)).toBe(true);
    const long: Record<string, TimelineItem> = { ...items, t1: { id: 't1', type: 'text', text: 'x'.repeat(400), ts: 2 } as unknown as TimelineItem };
    expect(handsActsOn(long, [mine, turn('n1', 'done', true)], 0)).toBe(false);
  });

  it('a command the person ran in the agent’s terminal, with nothing the agent wrote, has no Copy and Fork', () => {
    const NL = String.fromCharCode(10);
    const cmd: Record<string, TimelineItem> = {
      c1: user('c1', '<command-name>/model</command-name>' + NL + '<command-message>model</command-message>' + NL + '<command-args>opus</command-args>'),
      o1: user('o1', '<local-command-stdout>Set model to Opus 5.5</local-command-stdout>'),
      t9: { id: 't9', type: 'text', text: 'Switched.', ts: 3 } as unknown as TimelineItem,
    };
    const only = { kind: 'turn', key: 'c1', state: 'done', segments: [{ answer: 'o1' }], ids: ['c1', 'o1'], end: null } as unknown as TurnGroup;
    expect(commandOnly(cmd, only)).toBe(true);
    expect(commandOnly(cmd, { ...only, ids: ['c1', 'o1', 't9'] })).toBe(false);
    expect(commandOnly(items, turn('u1', 'done', true))).toBe(false);
  });
});

describe('Settings shows where home draws its light', () => {
  it('at the untouched default the handle and Reach stand at home’s light, and writing them draws the same light', async () => {
    const { DEFAULT_BACKDROP } = await import('../shared/backdrop');
    const { homeSpot, settingsSpot } = await import('@/art/backdrop-look');
    const shown = settingsSpot(DEFAULT_BACKDROP);
    const drawn = homeSpot(DEFAULT_BACKDROP);
    expect([shown.focus.x, shown.focus.y, shown.reach / 100]).toEqual(drawn);
    // The first change writes all three from there: a nudge of 0 draws exactly what was drawn, and one
    // step of Reach down draws a smaller light, never a larger one.
    expect(homeSpot({ ...DEFAULT_BACKDROP, ...shown })).toEqual(drawn);
    expect(homeSpot({ ...DEFAULT_BACKDROP, focus: shown.focus, reach: shown.reach - 1 })[2]).toBeLessThan(drawn[2]);
    // A focus or reach the person set is theirs, and a picture reads the config as it is.
    const own = { ...DEFAULT_BACKDROP, focus: { x: 0.3, y: 0.5 } };
    expect(settingsSpot(own)).toEqual({ focus: own.focus, reach: own.reach });
    const picture = { ...DEFAULT_BACKDROP, source: 'image' as const };
    expect(settingsSpot(picture)).toEqual({ focus: picture.focus, reach: picture.reach });
  });
});
