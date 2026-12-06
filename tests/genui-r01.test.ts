/**
 * Generative UI, round 1 (cook/briefs/genui-r01.md): a failed widget call folds into its run's steps and
 * tells the agent how to fix it; the widget's head is a row of its own inside the block's edge; the
 * frame's document never scrolls and its height never swings; both agents are asked to show what has a
 * shape (and nothing else is: titles, commit drafts, checks and children never get it).
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, REPLY_FIRST_PROMPT, SHOW_FIRST_PROMPT, chatReplyInstruction, type TimelineItem, type ToolItem, type UserItem } from '@shared/protocol';
import { WIDGET_MAX, inlinedChars, tooLargeText, widgetFailed } from '@shared/widget';
import { groupTurns, shapeOf, type TurnGroup } from '@/features/timeline/turns';
import { rowText, errorText, hasDetails } from '@/features/timeline/step-row';
import { HeightGuard } from '@/features/genui/guard';
import { WIDGET_DESCRIPTION, widgetResult, dynamicToolAnswer } from '../server/providers/widget-tool';
import { ClaudeProvider, titleOptions } from '../server/providers/claude';
import { CodexProvider, titleThreadParams } from '../server/providers/codex';
import { titlePrompt } from '../server/core/titles';
import { commitPrompt } from '../server/core/commit-draft';

vi.mock('@desk/features/timeline/lead-in', async () => await import('../src/features/timeline/lead-in'));
const MOBILE = '../mobile/src/lib/turns';
const phone = (await import(/* @vite-ignore */ MOBILE)) as { groupTurns: typeof groupTurns; shapeOf: typeof shapeOf };

const read = (f: string) => readFileSync(path.join(__dirname, '..', f), 'utf8');

const widget = (id: string, status: ToolItem['status'], code: string, extra: Partial<ToolItem> = {}): ToolItem => ({
  type: 'tool',
  id,
  ts: 2000,
  name: 'mcp__sable__show_widget',
  kind: 'widget',
  title: 'Renders',
  status,
  detail: {},
  input: { title: 'Renders', code },
  ...(status === 'error' ? { result: { text: tooLargeText(code) } } : {}),
  ...extra,
});

describe('a failed widget call', () => {
  const big = `<img src="data:image/png;base64,${'A'.repeat(WIDGET_MAX)}">`;

  it('tells the agent exactly how to fix it', () => {
    const r = widgetResult({ title: 'Renders', code: big });
    expect(r.ok).toBe(false);
    expect(r.text).toContain('point each <img src> at the picture file');
    expect(r.text).toContain("instead of inlining it");
    expect(r.text).toContain('200,000');
    expect(inlinedChars(big)).toBeGreaterThan(WIDGET_MAX);
    const plain = widgetResult({ title: 'T', code: '<div style="color:red">x</div>'.repeat(8000) });
    expect(plain.ok).toBe(false);
    expect(plain.text).toContain('less markup');
    expect(plain.text).not.toContain('data: URIs');
    expect(widgetResult({ title: 'T', code: '  ' }).text).toContain('Send the HTML fragment or <svg> in `code`');
    expect(dynamicToolAnswer({ tool: 'show_widget', arguments: { title: 'T', code: big } })).toMatchObject({ success: false });
  });

  it('is a step, not a widget: refused, empty, or already past the limit while it streams', () => {
    expect(widgetFailed(widget('a', 'error', big))).toBe(true);
    expect(widgetFailed(widget('b', 'done', '   '))).toBe(true);
    expect(widgetFailed(widget('c', 'running', '', { input: undefined, inputText: `{"title":"R","code":"${'x'.repeat(WIDGET_MAX + 5000)}` }))).toBe(true);
    expect(widgetFailed(widget('d', 'running', '', { input: undefined, inputText: '{"title":"R","code":"<div>' }))).toBe(false);
    expect(widgetFailed(widget('e', 'done', '<p>hi</p>'))).toBe(false);
    // Stopped before it was finished stays a widget (it shows what it had, with its note).
    expect(widgetFailed(widget('f', 'cancelled', '<p>hi'))).toBe(false);
    for (const model of [{ shapeOf }, phone]) {
      expect(model.shapeOf(widget('a', 'error', big))).toBe('w');
      expect(model.shapeOf(widget('e', 'done', '<p>hi</p>'))).toBe('g');
    }
  });

  it('folds into the run, so a later call with the same title is the only widget in view', () => {
    const rows: TimelineItem[] = [
      { type: 'user', id: 'u', ts: 1000, text: 'show the renders' } as UserItem,
      { type: 'text', id: 't1', ts: 1500, text: 'The three renders are done:', streaming: false },
      widget('w1', 'error', big),
      widget('w2', 'done', '<div class="gallery"><figure><img src="renders/a.png"></figure></div>'),
      { type: 'text', id: 't2', ts: 3000, text: 'The Sun Warden is the strongest of the three.', streaming: false },
      { type: 'turn', id: 'end', ts: 4000, durationMs: 3000 },
    ];
    for (const model of [{ groupTurns, shapeOf }, phone]) {
      const t = model.groupTurns(rows.map((i) => i.id), rows.map(model.shapeOf).join(''), false).groups[0] as TurnGroup;
      const shown = t.segments.flatMap((s) => s.flow.filter((c) => c.kind === 'show').map((c) => (c as { id: string }).id));
      expect(shown).toEqual(['w2']);
      expect(t.segments.flatMap((s) => s.work)).toContain('w1');
    }
  });

  it('reads as a quiet step: its words, no red mark, the reason in its details and never the code', () => {
    const it = widget('a', 'error', big);
    expect(rowText(it, 'C:/p', 'C:/u')).toEqual({ verb: 'Widget not shown', sub: 'Renders' });
    expect(errorText(it)).toBeNull();
    expect(hasDetails(it)).toBe(true);
    const tool = read('src/features/timeline/Tool.tsx');
    expect(tool).toContain("item.kind !== 'widget') parts.unshift(<span className=\"tool-fail\">Failed</span>)");
    const details = read('src/features/timeline/ToolDetails.tsx');
    expect(details).toMatch(/case 'widget':\s*\n\s*return <div className="detail-stack">\{r\?\.text && <ResultText text=\{r\.text\} \/>\}<\/div>;/);
    const items = read('src/features/timeline/items.tsx');
    expect(items).toContain("item.kind === 'widget' && !widgetFailed(item) ? <WidgetBlock");
  });
});

describe('the widget’s head', () => {
  const css = read('src/features/genui/genui.css');
  const rule = (sel: string) => {
    const at = css.indexOf(`\n${sel} {`);
    return at < 0 ? '' : css.slice(at, css.indexOf('}', at));
  };

  it('is a row of its own inside the block’s edge, above the content: never floating, never over it', () => {
    const head = rule('.gw-head');
    expect(head).toBeTruthy();
    expect(head).toContain('height: 28px');
    expect(head).not.toMatch(/position:\s*absolute/);
    expect(head).not.toMatch(/top:\s*-/);
    expect(css).not.toContain('.gw-bar');
    // The edge holds the head and the content; its hairline is drawn round both, on hover or focus only.
    expect(rule('.gw-edge::after')).toContain('opacity: 0');
    expect(css).toContain('.gw:focus-within .gw-edge::after');
    const frame = read('src/features/genui/WidgetFrame.tsx');
    expect(frame).toMatch(/<div className="gw-edge" data-head=\{hasHead \|\| undefined\}>\s*\{head\}\s*<div\s+ref=\{box\}/);
    const block = read('src/features/genui/WidgetBlock.tsx');
    expect(block).toContain('head={head}');
    expect(block).toContain('className="gw-head" role="toolbar"');
    // The frame makes room for it: the content's top padding is the head's.
    expect(read('src/features/genui/theme.ts')).toContain(':where(html[data-sable-head] body){padding-top:4px}');
    // The head goes when the pointer leaves the frame, also when the frame never heard it leave.
    expect(frame).toContain("document.addEventListener('pointermove', () => gw.removeAttribute('data-hover'), { capture: true, passive: true, once: true });");
  });

  it('at rest a tall widget is cut between two lines and fades into the block', () => {
    const frame = read('src/features/genui/WidgetFrame.tsx');
    expect(frame).toContain('const boxH = clipped ? (cut ?? cap) : content;');
    expect(read('public/widget-frame.html')).toContain('function cutAt(limit)');
    expect(rule('.gw-fade')).toContain('var(--sheet)');
  });
});

describe('the wheel and the height', () => {
  it('the frame’s document never scrolls and nothing in it cuts the wheel’s way out', () => {
    const html = read('public/widget-frame.html');
    expect(html).toContain("els[i].style.setProperty('overflow', 'hidden', 'important');");
    expect(html).toContain("els[i].style.setProperty('overscroll-behavior', 'auto', 'important');");
    expect(read('src/features/genui/theme.ts')).toContain('*,*::before,*::after{overscroll-behavior:auto!important}');
  });

  it('a height that swings between two values is held at the taller', () => {
    const g = new HeightGuard();
    let t = 0;
    const seen = [600, 640, 600, 640, 600, 640, 600].map((h) => g.push(h, (t += 50), true));
    expect(seen.slice(0, 3)).toEqual([600, 640, 600]);
    expect(seen[3]).toBe(640);
    expect(seen.slice(4)).toEqual([null, null, null]);
    expect(g.swing).toEqual([640, 600]);
    // A real change afterwards is followed again.
    expect(g.push(820, (t += 50), true)).toBe(820);
    expect(g.swing).toBeNull();
  });
});

describe('the standing instruction: show what has a shape', () => {
  it('is appended with the reply-first instruction for both agents, and only in the main chat', async () => {
    expect(chatReplyInstruction(DEFAULT_SETTINGS, { id: 'chat' })).toBe(`${REPLY_FIRST_PROMPT} ${SHOW_FIRST_PROMPT}`);
    expect(chatReplyInstruction({ ...DEFAULT_SETTINGS, generativeUi: false }, { id: 'chat' })).toBe(REPLY_FIRST_PROMPT);
    expect(chatReplyInstruction({ ...DEFAULT_SETTINGS, replyFirst: false }, { id: 'chat' })).toBe('');
    let settings = { ...DEFAULT_SETTINGS };
    const ctx = { emit() {}, log() {}, settings: () => settings };
    const cc = new ClaudeProvider(ctx);
    const codex = new CodexProvider(ctx);
    (codex as unknown as { client: () => Promise<unknown> }).client = async () => ({ request: async () => ({ config: { developer_instructions: null } }) });
    const both = async (meta: { id: string; options?: { readOnly?: boolean } }) => [
      (cc.agentOptions({ cwd: process.cwd(), model: '', mode: 'default', ...meta }, {}).systemPrompt as { append?: string }).append ?? '',
      (await codex.developerInstructions(process.cwd(), meta)) ?? '',
    ];
    for (const value of await both({ id: 'chat' })) expect(value).toContain(SHOW_FIRST_PROMPT);
    // A delegated child and a turn check (read-only) never get it.
    for (const meta of [{ id: 'sub-delegated' }, { id: 'check', options: { readOnly: true } }]) for (const value of await both(meta)) expect(value).not.toContain(SHOW_FIRST_PROMPT);
    // Titles and commit drafts run on their own system prompt.
    for (const prompt of [titlePrompt({ message: 'hello', answer: 'hi' }, process.cwd()), commitPrompt({ files: [], subjects: [], patch: '' }, process.cwd())]) {
      expect(prompt.system).not.toContain(SHOW_FIRST_PROMPT);
      expect(titleOptions(prompt, {}, new AbortController()).systemPrompt).toBe(prompt.system);
      expect(titleThreadParams(prompt, 'm').baseInstructions).toBe(prompt.system);
    }
    // Generative UI off: not asked for.
    settings = { ...DEFAULT_SETTINGS, generativeUi: false };
    for (const value of await both({ id: 'chat' })) expect(value).not.toContain(SHOW_FIRST_PROMPT);
  });

  it('the widget’s description says how to point at pictures, the helpers, and the 600 px aim, plainly', () => {
    expect(WIDGET_DESCRIPTION).toContain('Use it whenever what you report has a shape');
    expect(WIDGET_DESCRIPTION).toContain("point <img src> at the file's path in the chat's folder");
    expect(WIDGET_DESCRIPTION).toContain('Never inline pictures as data: URIs');
    expect(WIDGET_DESCRIPTION).toContain('.gallery of <figure><img><figcaption>');
    expect(WIDGET_DESCRIPTION).toContain('.strip');
    expect(WIDGET_DESCRIPTION).toContain('Aim for under 600px');
    expect(WIDGET_DESCRIPTION).toContain('nothing in it scrolls');
    // Every word costs the agent's context: it stays short.
    expect(WIDGET_DESCRIPTION.length).toBeLessThan(3200);
  });
});
