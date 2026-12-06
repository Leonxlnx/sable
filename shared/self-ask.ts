import type { SelfAsk } from './protocol';

/** How Sable joins its own facts about a request on one line ("Demo · a folder of its own · Ask first"). */
export const FACT_SEP = ' · ';

/**
 * A request of Sable's own tools as a card shows it (the desktop's card, the triage deck, the phone, the card's
 * words): the facts every part shares are said once (`shared`), and each part keeps only the facts of its own,
 * so two chats started alike never repeat "Demo · a folder of its own · Ask first · on Main" word for word.
 * Facts are matched by their place, never by their words: a fact is shared when it stands at the same place
 * counted from the start, or from the end, in every part, so a model named like its agent stays on its chat's
 * line. They come one by one from the bridge (`parts`), never split out of a joined line, so a name that holds
 * " · " stays whole. Every fact still shows, in its own order; a single part, parts with nothing in common, or
 * a bridge that sends no `parts` stand as they are.
 */
export function selfAskShown(ask: SelfAsk): { shared?: string; lines: SelfAsk['lines'] } {
  const lines = ask.lines;
  if (lines.length < 2 || lines.some((l) => !l.parts?.length)) return { lines };
  const parts = lines.map((l) => l.parts!);
  const least = Math.min(...parts.map((p) => p.length));
  let head = 0;
  while (head < least && parts.every((p) => p[head] === parts[0][head])) head++;
  let tail = 0;
  while (head + tail < least && parts.every((p) => p[p.length - 1 - tail] === parts[0][parts[0].length - 1 - tail])) tail++;
  if (!head && !tail) return { lines };
  const shared = [...parts[0].slice(0, head), ...parts[0].slice(parts[0].length - tail)];
  return {
    shared: shared.join(FACT_SEP),
    lines: lines.map((l, i) => {
      const own = parts[i].slice(head, parts[i].length - tail);
      const { facts: _, parts: __, ...rest } = l;
      return own.length ? { ...rest, facts: own.join(FACT_SEP), parts: own } : rest;
    }),
  };
}
