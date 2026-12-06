import type { SelfAsk } from './protocol';

/** How Sable joins its own facts about a request on one line ("Demo · a folder of its own · Ask first"). */
export const FACT_SEP = ' · ';

/**
 * A request of Sable's own tools as a card shows it (the desktop's card, the triage deck, the phone, the card's
 * words): the facts every part shares are said once (`shared`), and each part keeps only the facts of its own,
 * so two chats started alike never repeat "Demo · a folder of its own · Ask first · on Main" word for word.
 * Every fact still shows, in its own order; a single part, or parts with nothing in common, stand as they are.
 */
export function selfAskShown(ask: SelfAsk): { shared?: string; lines: SelfAsk['lines'] } {
  const lines = ask.lines;
  if (lines.length < 2 || lines.some((l) => !l.facts)) return { lines };
  const parts = lines.map((l) => l.facts!.split(FACT_SEP));
  const common = parts[0].filter((p, i, all) => all.indexOf(p) === i && parts.every((ps) => ps.includes(p)));
  if (!common.length) return { lines };
  return {
    shared: common.join(FACT_SEP),
    lines: lines.map((l, i) => {
      const own = parts[i].filter((p) => !common.includes(p));
      const { facts: _, ...rest } = l;
      return own.length ? { ...rest, facts: own.join(FACT_SEP) } : rest;
    }),
  };
}
