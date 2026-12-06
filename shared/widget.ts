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

interface WidgetLike {
  type?: string;
  kind?: string;
  status?: string;
  input?: unknown;
  inputText?: string;
}

/**
 * A `show_widget` call that showed nothing: the tool refused it (an error: too large, empty), a
 * finished call with no code, or one still streaming that is already past the limit (it will be
 * refused: it is a step from the moment that is certain, never a widget that vanishes at its end).
 */
export function widgetFailed(item: WidgetLike | undefined): boolean {
  if (!item || item.kind !== 'widget' || (item.type !== undefined && item.type !== 'tool')) return false;
  if (item.status === 'error') return true;
  if (item.status === 'done') {
    const code = item.input && typeof item.input === 'object' ? (item.input as { code?: unknown }).code : undefined;
    return typeof code === 'string' && !code.trim();
  }
  if (item.status === 'pending' || item.status === 'running') return (item.inputText?.length ?? 0) > WIDGET_MAX + 4096;
  return false;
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
