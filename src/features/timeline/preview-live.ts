/**
 * Whether a Preview under an answer still has a page behind it. Pure: read from the chat's own steps.
 *
 * A page the turn's own background command served is offered while that command runs (or while
 * another command of the chat serves the same address, `SessionMeta.servingAddress`). Once every
 * command that served it has ended, stopped or was lost (Sable restarted), the page is gone and
 * Preview is not offered: a click would open a dead page. A page no command of the chat is known to
 * serve (the person's own server, a page only mentioned) keeps its Preview: nothing says it is gone.
 */
import type { TimelineItem } from '@shared/protocol';
import { devUrlLabel, lastDevUrl } from '@shared/dev-url';

/** The ids among `ids` that are background commands: the only steps that say whether a page is served. */
export function servingSteps(items: Record<string, TimelineItem | undefined>, ids: readonly string[]): string[] {
  const out: string[] = [];
  for (const id of ids) {
    const it = items[id];
    if (it?.type === 'tool' && it.task?.kind === 'command') out.push(id);
  }
  return out;
}

/** The address a background command serves ("localhost:3311"), when it is known. */
function servedBy(it: TimelineItem | undefined): string | undefined {
  if (it?.type !== 'tool' || it.task?.kind !== 'command') return undefined;
  const serving = it.task.serving;
  if (typeof serving === 'string') return serving;
  if (!serving) return undefined;
  return lastDevUrl(it.output, it.detail.command)?.label ?? lastDevUrl(it.result?.text, it.detail.command)?.label;
}

/**
 * The addresses whose server is known to be gone, as one sorted string (a stable answer for a store
 * selector): served by a command of `steps` that no longer runs, and by none that still does.
 */
export function goneAddresses(items: Record<string, TimelineItem | undefined>, steps: readonly string[], servingAddress?: string): string {
  const live = new Set<string>();
  const ended = new Set<string>();
  for (const id of steps) {
    const it = items[id];
    const host = servedBy(it);
    if (!host || it?.type !== 'tool') continue;
    (it.task?.state === 'running' ? live : ended).add(host);
  }
  if (servingAddress) live.add(servingAddress);
  return [...ended].filter((h) => !live.has(h)).sort().join(' ');
}

/** Whether a Preview's address is among the gone ones. */
export const previewGone = (url: string, gone: string) => !!gone && gone.split(' ').includes(devUrlLabel(url));
