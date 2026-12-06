import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { TimelineItem, ToolItem } from '@shared/protocol';
import { noticeLevel } from '@shared/notice';
import { WIDGET_NOT_SHOWN, WIDGET_REDRAWN, widgetRedrawn } from '@shared/widget';
import { ownsTitle } from '@/features/genui/partial';
import { groupMarks } from '@/features/timeline/group-marks';
import { rowText } from '@/features/timeline/step-row';
import type { Group, TurnGroup } from '@/features/timeline/turns';
import { DASHBOARD_WIDGET, picturesWidget, REPORT_WIDGET, STEP_CARDS_WIDGET } from '../server/providers/demo-widgets';

/**
 * Desk round 11, item 5 (the critic of r16): what a conversation's content says is what happened. A widget
 * drawn again says so above the widget it became; a widget with a heading of its own has no second title in
 * its head; a notification run has one row of acts and one time; a retry wears the warning's mark; a Demo
 * widget's figures are ivory with only their signs coloured.
 */
const read = (p: string) => readFileSync(resolve(__dirname, '..', p), 'utf8').replace(/\r\n/g, '\n');
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const rule = (css: string, sel: string) => new RegExp(`(?:^|\\n)${esc(sel)} \\{([^}]*)\\}`).exec(css)?.[1] ?? '';

describe('a widget drawn again', () => {
  const widget = (id: string, title: string, status: ToolItem['status'], code: string) => ({ id, type: 'tool', kind: 'widget', title, status, ts: 1, detail: {}, input: { title, code } }) as unknown as ToolItem;
  const items: Record<string, TimelineItem> = {
    w1: widget('w1', 'Renders', 'error', '<img src="data:image/png;base64,AAAA">'),
    w2: widget('w2', 'Renders', 'done', '<h3>Three renders</h3>'),
    w3: widget('w3', 'Chart', 'done', '<svg></svg>'),
    u1: { id: 'u1', type: 'user', text: 'again', ts: 2 } as unknown as TimelineItem,
    t1: { id: 't1', type: 'text', text: 'Here they are:', ts: 1 } as unknown as TimelineItem,
  };

  it('a failed call followed in its turn by one of the same title that shows says it was drawn again', () => {
    expect(widgetRedrawn(['w1', 't1', 'w2'], items, 'w1')).toBe(true);
    expect(rowText(items.w1 as ToolItem, '/', '/', true).verb).toBe(WIDGET_REDRAWN);
    expect(rowText(items.w1 as ToolItem, '/', '/', true).sub).toBe('Renders');
  });

  it('another title, a message between, or nothing after: it still was not shown', () => {
    expect(widgetRedrawn(['w1', 'w3'], items, 'w1')).toBe(false);
    expect(widgetRedrawn(['w1', 'u1', 'w2'], items, 'w1')).toBe(false);
    expect(widgetRedrawn(['w1'], items, 'w1')).toBe(false);
    // A widget that showed is never "drawn again".
    expect(widgetRedrawn(['w2', 'w2'], items, 'w2')).toBe(false);
    expect(rowText(items.w1 as ToolItem, '/', '/').verb).toBe(WIDGET_NOT_SHOWN);
  });

  it('the step row asks for it only for a failed widget call', () => {
    const tool = read('src/features/timeline/Tool.tsx');
    expect(tool).toContain("const failedWidget = item.kind === 'widget' && widgetFailed(item);");
    expect(tool).toContain('if (!failedWidget) return false;');
    expect(tool).toContain('const t = rowText(item, cwd, home, redrawn);');
  });
});

describe('a widget’s own title', () => {
  it('a widget that opens with a heading (inside plain wrappers, after its styles) owns its title', () => {
    expect(ownsTitle(picturesWidget('renders'))).toBe(true);
    expect(ownsTitle(REPORT_WIDGET)).toBe(true);
    expect(ownsTitle(STEP_CARDS_WIDGET)).toBe(true);
    expect(ownsTitle(DASHBOARD_WIDGET)).toBe(true);
  });

  it('one that opens with anything else does not', () => {
    expect(ownsTitle('<p>Three renders</p><h3>Later</h3>')).toBe(false);
    expect(ownsTitle('<div class="g"><img src="a.png"><h2>Title</h2></div>')).toBe(false);
    expect(ownsTitle('Some words <h2>Title</h2>')).toBe(false);
    expect(ownsTitle('<svg viewBox="0 0 10 10"></svg>')).toBe(false);
    expect(ownsTitle('<h2></h2><p>empty heading</p>')).toBe(false);
  });

  it('its head on hover then shows no label over it; the name stays the toolbar’s', () => {
    const view = read('src/features/genui/WidgetBlock.tsx');
    expect(view).toContain('const titled = useMemo(() => final && ownsTitle(code), [final, code]);');
    expect(view).toContain('<span className="gw-title truncate">{titled ? null : name}</span>');
    expect(view).toContain("aria-label={name || 'Widget'}");
  });
});

describe('one row of acts and one time per group', () => {
  const NL = String.fromCharCode(10);
  const note = (summary: string) => `<task-notification>${NL}<task-id>a1</task-id>${NL}<status>completed</status>${NL}<summary>${summary}</summary>${NL}</task-notification>`;
  const at = (min: number, s = 0) => Date.UTC(2026, 11, 6, 21, min, s);
  const user = (id: string, text: string, ts: number, extra: object = {}) => ({ id, type: 'user', text, ts, state: 'sent', ...extra }) as unknown as TimelineItem;
  const text = (id: string, ts: number) => ({ id, type: 'text', text: 'Done.', ts }) as unknown as TimelineItem;
  const turn = (key: string, ids: string[], state: TurnGroup['state'] = 'done', answer: string | null = ids[ids.length - 1]) => ({ kind: 'turn', key, state, segments: [{ answer }], ids, end: null }) as unknown as TurnGroup;
  const items: Record<string, TimelineItem> = {
    u1: user('u1', 'notifications', at(53, 1), { authored: true }),
    a1: text('a1', at(53, 5)),
    n1: user('n1', note('Background command "Build the installer" completed'), at(53, 8)),
    a2: text('a2', at(53, 9)),
    n2: user('n2', note('Agent "Review the auth flow" completed'), at(53, 12)),
    n3: user('n3', note('Background command "Run the test suite" failed'), at(53, 13)),
    a3: text('a3', at(53, 14)),
    c1: user('c1', `<command-name>/model</command-name>${NL}<command-message>model</command-message>${NL}<command-args>opus</command-args>`, at(53, 20)),
    o1: user('o1', '<local-command-stdout>Set model to Opus 5.5</local-command-stdout>', at(53, 20)),
    b1: user('b1', '<bash-input>git status --short</bash-input>', at(54, 2)),
    u2: user('u2', 'fix it', at(54, 30), { authored: true }),
    a4: text('a4', at(54, 40)),
    n4: user('n4', note('Background command "Run the test suite" completed'), at(54, 50)),
  };
  const groups: Group[] = [
    turn('u1', ['u1', 'a1']),
    turn('n1', ['n1', 'a2']),
    turn('n2', ['n2', 'n3', 'a3']),
    turn('c1', ['c1', 'o1'], 'done', 'o1'),
    turn('b1', ['b1'], 'done', null),
    turn('u2', ['u2', 'a4']),
    turn('n4', ['n4'], 'running', null),
  ];

  it('Copy and Fork stand once, under the group’s newest settled answer', () => {
    const { handed } = groupMarks(items, groups);
    // The person's turn and the first notification's hand them on to the second notification's answer.
    expect([...handed].sort()).toEqual(['n1', 'u1']);
    // While the newest notification's turn still runs, the answer before it keeps them.
    expect(handed.has('u2')).toBe(false);
  });

  it('a later turn that failed or runs takes nothing: the one before keeps its row', () => {
    const run = [turn('u1', ['u1', 'a1']), turn('n1', ['n1', 'a2'], 'failed')];
    expect(groupMarks(items, run).handed.size).toBe(0);
    const live = [turn('u1', ['u1', 'a1']), turn('n1', ['n1', 'a2'], 'running')];
    expect(groupMarks(items, live).handed.size).toBe(0);
  });

  it('a quiet line shows its time once per minute of a run; a message of the person’s starts a new run', () => {
    const { quiet } = groupMarks(items, groups);
    // 21:53: the first notification shows it; the next two and /model are the same minute.
    expect(quiet.has('n1')).toBe(false);
    expect(quiet.has('n2')).toBe(true);
    expect(quiet.has('n3')).toBe(true);
    expect(quiet.has('c1')).toBe(true);
    // A command's printout has no time of its own; the `!` command at 21:54 is a new minute.
    expect(quiet.has('o1')).toBe(false);
    expect(quiet.has('b1')).toBe(false);
    // After the person's message the first line shows its time again, though the minute is the same.
    expect(quiet.has('n4')).toBe(false);
  });

  it('the conversation hands both to the views', () => {
    const view = read('src/features/timeline/TurnView.tsx');
    expect(view).toContain('<QuietStamps.Provider value={marks.quiet}>{rows}</QuietStamps.Provider>');
    const syn = read('src/features/timeline/Synthetic.tsx');
    expect(syn).toContain('const quiet = useContext(QuietStamps).has(item.id);');
  });
});

describe('a retry is a warning', () => {
  it('its line wears the warning’s amber mark, never the grey glyph of a step that passed', () => {
    expect(noticeLevel({ variant: 'retry', text: 'API overloaded · retrying in 2s (attempt 1 of 10)' })).toBe('warn');
    const notice = read('src/features/timeline/Notice.tsx');
    expect(notice).toContain("const warns = noticeLevel(item) === 'warn';");
    expect(notice).toContain("<Icon name={warns ? MARK.warn : (ICON[item.variant] ?? 'info')} size={13} />");
    expect(rule(read('src/features/timeline/timeline.css'), ".notice[data-level='warn'] .notice-label svg")).toContain('color: var(--amber)');
  });
});

describe('a Demo widget’s figures', () => {
  it('ivory digits, only the sign coloured', () => {
    expect(REPORT_WIDGET).toContain('<span class="stat-value"><span class="rw-add">+</span>212 <span class="rw-del">−</span>340</span>');
    // No figure wears the colour whole.
    expect(REPORT_WIDGET).not.toMatch(/<span class="rw-(add|del)">[+−]\d/);
    // The table's figures line up on their digits (one width each, right-aligned), the sign right before them.
    expect(REPORT_WIDGET).toContain('.rw-l{display:inline-block;min-width:3.6ch;text-align:right}');
  });

  it('a regression reads as one: worse red, better green, in the quieter diff hues', () => {
    expect(DASHBOARD_WIDGET).toContain('<span class="dw-worse">+</span><b>31 ms</b>');
    expect(DASHBOARD_WIDGET).toContain('<span class="dw-better">−</span><b>0.04 pts</b>');
    expect(DASHBOARD_WIDGET).toContain('.dw-better{color:var(--add-text)}');
    expect(DASHBOARD_WIDGET).toContain('.dw-worse{color:var(--del-text)}');
  });
});
