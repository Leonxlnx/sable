import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { TimelineItem, ToolItem } from '@shared/protocol';
import { noticeLevel } from '@shared/notice';
import { WIDGET_NOT_SHOWN, WIDGET_REDRAWN, widgetRedrawn } from '@shared/widget';
import { ownsTitle } from '@/features/genui/partial';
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
