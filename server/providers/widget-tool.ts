import type { AppSettings, ToolDetail } from '../../shared/protocol';
import { EMPTY_WIDGET_TEXT, WIDGET_MAX, tooLargeText } from '../../shared/widget';

export { WIDGET_MAX };

/**
 * Generative UI: the `show_widget` tool every agent gets while the setting is on. The agent sends
 * HTML or SVG; the app renders it inline in a sandboxed frame (src/features/genui). Claude Code gets
 * it from an in-process MCP server (claude.ts), Codex as a client-defined dynamic tool (codex.ts).
 * Both name it `show_widget`; the timeline shows any call of it as the widget itself.
 */

export const WIDGET_TOOL = 'show_widget';
/** The in-process MCP server Claude Code sees. */
export const WIDGET_SERVER = 'sable';
/** The tool's full name inside Claude Code. */
export const WIDGET_TOOL_ID = `mcp__${WIDGET_SERVER}__${WIDGET_TOOL}`;

/** Absent means on. */
export const widgetsEnabled = (settings: Pick<AppSettings, 'generativeUi'> | undefined) => settings?.generativeUi !== false;

/** A tool name from either agent that is this tool. */
export function isWidgetTool(name: string | undefined): boolean {
  if (!name) return false;
  return name === WIDGET_TOOL || name === WIDGET_TOOL_ID || name.endsWith(`__${WIDGET_TOOL}`) || name.endsWith(`.${WIDGET_TOOL}`);
}

/** The agent's only guidance: when a visual is worth it, what the frame gives, what it forbids. */
export const WIDGET_DESCRIPTION = `Show a visual inline in the conversation: a chart, diagram, comparison, dashboard, report, gallery of pictures, UI mockup, or a form with choices. It appears in place of this call while you write it.

Use it whenever what you report has a shape, and keep your words to the conclusion: results of several checks or runs, a comparison of options, figures over time or across items, the state of many things (files, tests, tasks, accounts), a before and after, structure (architecture, flows, states), pictures you made, a choice for the user. End a long piece of work with two or three sentences and one widget that carries the detail. Not for a plain answer, a short list, or code to copy.

\`code\` is an HTML fragment or one <svg>, not a full page. It lands in a body with 16px padding, a transparent background over dark ink, ivory text in Inter, and styled defaults for headings, text, tables, figures, buttons (class "primary" for the one main action), inputs, selects, checkboxes, radios, ranges and code. Plain HTML already looks right: add CSS for layout only. Stay monochrome and dark: text tones var(--text), var(--text-2), var(--text-3); panels var(--surface), var(--surface-2); hairlines var(--line), var(--line-2); chart tones var(--series-1) to var(--series-4); var(--good), var(--bad), var(--warn) only for meaning; var(--font-mono), var(--r-md). Helpers: .card (inner groups only), .grid (cards in columns, each as tall as its own content), .stats of .stat (.stat-value, .stat-label), .row, .stack, .meter (style="--p:.4", one <span> inside), .num for aligned figures, .muted; .gallery of <figure><img><figcaption> (equal tiles, captions on one line), .strip for small thumbnails.

Pictures: point <img src> at the file's path in the chat's folder (relative like renders/a.png, or absolute inside it); Sable draws it at the size it is shown. Never inline pictures as data: URIs: a widget must stay under 200,000 characters.

It already sits in a framed block: no outer card, border or background around the whole thing. About 720px wide, sometimes much narrower: keep layouts fluid and use the full width (an <svg> gets a viewBox and width="100%"). The height follows the content and nothing in it scrolls. Aim for under 600px (taller is cut behind "Show all"): a table or a compact grid of short cards over tall cards, and nothing the words already say. Never size anything with vh or a fixed height.

Inline <script> runs once the code is complete: put the markup first and scripts last. No network at all: no CDN libraries, web fonts, remote images or fetch (draw with SVG or canvas). No storage, popups, alerts or navigation. sendPrompt(text) sends a message to the chat as the user, for example the option they chose; it works only from a click inside the widget.`;

export const WIDGET_TITLE_DESCRIPTION = 'A short name for the visual, 2 to 6 words.';
export const WIDGET_CODE_DESCRIPTION = 'The HTML fragment or <svg> to render.';

/** JSON Schema of the input (Codex dynamic tool; the Claude server builds the same shape in zod). */
export const WIDGET_INPUT_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string', description: WIDGET_TITLE_DESCRIPTION },
    code: { type: 'string', description: WIDGET_CODE_DESCRIPTION },
  },
  required: ['title', 'code'],
  additionalProperties: false,
} as const;

/** One line for agents that may not have the tool (a Codex thread resumed from elsewhere). */
export const WIDGET_FENCE_HINT =
  'Sable can show visuals inline. Prefer showing to telling: when what you report has a shape (results of several checks, a comparison, figures, the state of several things, a structure, a choice to make), call the show_widget tool and keep your text to the conclusion, in place of a long text. If that tool is not available, put the same HTML or SVG in a fenced code block with the info string widget (```widget) and it will be rendered.';

/** The tool's answer to a widget that was shown (both agents). Real turns restated the values without it. */
export const WIDGET_SHOWN =
  'The user now sees the widget above your reply. Do not describe it or repeat its values; at most add one short sentence on what it means or what to do next.';

/** What the tool answers the agent: short, so it does not repeat the widget in its reply. */
export function widgetResult(input: unknown): { ok: boolean; text: string } {
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const code = typeof o.code === 'string' ? o.code : '';
  if (!code.trim()) return { ok: false, text: EMPTY_WIDGET_TEXT };
  if (code.length > WIDGET_MAX) return { ok: false, text: tooLargeText(code) };
  return { ok: true, text: WIDGET_SHOWN };
}

/** Codex's `item/tool/call` answer for a client-defined tool (DynamicToolCallResponse). */
export function dynamicToolAnswer(p: { tool?: unknown; arguments?: unknown } | undefined): { contentItems: { type: 'inputText'; text: string }[]; success: boolean } {
  const name = typeof p?.tool === 'string' ? p.tool : '';
  if (!isWidgetTool(name)) return { contentItems: [{ type: 'inputText', text: `Sable has no tool named ${name || '(none)'}.` }], success: false };
  const r = widgetResult(p?.arguments);
  return { contentItems: [{ type: 'inputText', text: r.text }], success: r.ok };
}

/** The timeline view of a call: the widget's title, no detail (the code lives in the input). */
export function describeWidget(input: unknown): { kind: 'widget'; title: string; detail: ToolDetail } {
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const title = typeof o.title === 'string' && o.title.trim() ? o.title.trim().slice(0, 80) : 'Widget';
  return { kind: 'widget', title, detail: {} };
}
