/**
 * Generative UI rules both the bridge and every window read: how large a widget may be, and which
 * `show_widget` calls showed nothing. A call that failed (too large, empty) is no widget: it folds into
 * its run's steps as a quiet step (desktop `timeline/turns.ts`, phone `mobile/src/lib/turns.ts`), so a
 * later call that succeeds is the only thing of it in view.
 */

/** The largest widget the tool accepts (characters of `code`). */
export const WIDGET_MAX = 200_000;

/** What a failed call's step says (desktop and phone). */
export const WIDGET_NOT_SHOWN = 'Widget not shown';

/**
 * What a failed call's step says once a later call of the same title in the same turn shows the widget
 * (`widgetRedrawn`): the agent drew it again (smaller, by its files) and the widget under the step is that
 * call's. "Widget not shown" right above a widget that is shown read as a contradiction.
 */
export const WIDGET_REDRAWN = 'Widget drawn again';

interface WidgetLike {
  type?: string;
  kind?: string;
  status?: string;
  input?: unknown;
  inputText?: string;
}

/**
 * How many characters of code a call's streamed input holds so far: `inputText` is the partial JSON of
 * `{title, code}`, where every quote, newline and backslash of the HTML costs two characters (and a
 * `\uXXXX` six), so its own length says too much (a 196,000-character table is 212,000 of JSON). The
 * code's string is walked escape by escape: exact, and a string no longer than the limit is not walked.
 */
export function streamedCodeLength(inputText: string | undefined): number {
  if (!inputText) return 0;
  const key = /"(?:code|html|svg)"\s*:\s*"/.exec(inputText);
  if (!key) return 0;
  const from = key.index + key[0].length;
  let n = 0;
  let at = from;
  for (;;) {
    const esc = inputText.indexOf('\\', at);
    const end = inputText.indexOf('"', at);
    // The string closes before the next escape (or there is none): the code is whole.
    if (end >= 0 && (esc < 0 || end < esc)) return n + (end - at);
    if (esc < 0) return n + (inputText.length - at);
    n += esc - at + 1;
    at = esc + (inputText[esc + 1] === 'u' ? 6 : 2);
    if (at >= inputText.length) return n;
  }
}

/** The code's length as far as it is known: the parsed input's, else what has streamed. */
function codeLength(item: WidgetLike): number {
  const input = item.input && typeof item.input === 'object' ? (item.input as { code?: unknown }) : undefined;
  if (input) return typeof input.code === 'string' ? input.code.length : 0;
  const text = item.inputText ?? '';
  // JSON never has fewer characters than the code in it.
  return text.length > WIDGET_MAX ? streamedCodeLength(text) : 0;
}

/**
 * A `show_widget` call that showed nothing: the tool refused it (an error: too large, empty), a
 * finished call with no code, or one whose code is past the limit, whatever became of it: still
 * streaming (it will be refused: it is a step from the moment that is certain, never a widget that
 * vanishes at its end), or stopped, denied or cut by a restart on the way (never a partial widget
 * made of hundreds of thousands of characters of half a picture).
 */
export function widgetFailed(item: WidgetLike | undefined): boolean {
  if (!item || item.kind !== 'widget' || (item.type !== undefined && item.type !== 'tool')) return false;
  if (item.status === 'error') return true;
  if (item.status === 'done') {
    const code = item.input && typeof item.input === 'object' ? (item.input as { code?: unknown }).code : undefined;
    return typeof code === 'string' && !code.trim();
  }
  return codeLength(item) > WIDGET_MAX;
}

/** How many characters of `code` are inlined data: URIs (pictures or fonts pasted into the markup). */
export function inlinedChars(code: string): number {
  let n = 0;
  for (const m of code.matchAll(/data:[a-z]+\/[a-z0-9.+-]+(?:;[a-z0-9=.+-]+)*,[^"')\s<>]*/gi)) n += m[0].length;
  return n;
}

const fmt = (n: number) => n.toLocaleString('en-US');

/** What the agent is told about a call that was too large: exactly how to fix it. */
export function tooLargeText(code: string): string {
  const head = `The widget is too large (${fmt(code.length)} characters, at most ${fmt(WIDGET_MAX)}) and was not shown.`;
  const inlined = inlinedChars(code);
  if (inlined > code.length * 0.25)
    return `${head} Its data: URIs take ${fmt(inlined)} of them: point each <img src> at the picture file's path in the chat's folder instead of inlining it (for example <img src="renders/a.png">), then call show_widget again with the same title.`;
  return `${head} Draw it with less markup (a table or a compact grid, shared CSS classes instead of repeated inline styles, no embedded data), then call show_widget again with the same title.`;
}

/** What the agent is told about a call with no code. */
export const EMPTY_WIDGET_TEXT = 'Nothing to show: `code` was empty. Send the HTML fragment or <svg> in `code`.';

/** How far after a failed call a call that shows it again is looked for (siblings, not characters). */
const REDRAW_REACH = 2000;

/**
 * Whether the failed `show_widget` call `id` (one of `siblings`, in order) was drawn again: a later call of
 * the same title among its siblings, before the next message (the person's or one written in their place),
 * that shows or is still being drawn. Bounded: a turn's roots after the call, never the whole chat.
 */
export function widgetRedrawn(siblings: readonly string[], items: { [id: string]: (WidgetLike & { title?: string }) | undefined }, id: string): boolean {
  const self = items[id];
  if (!widgetFailed(self)) return false;
  const at = siblings.indexOf(id);
  if (at < 0) return false;
  for (let i = at + 1; i < siblings.length && i <= at + REDRAW_REACH; i++) {
    const it = items[siblings[i]];
    if (!it) continue;
    if (it.type === 'user') return false;
    if (it.kind !== 'widget' || it.title !== self?.title || widgetFailed(it)) continue;
    if (it.status !== 'cancelled' && it.status !== 'denied') return true;
  }
  return false;
}
