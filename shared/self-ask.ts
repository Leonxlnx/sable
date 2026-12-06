import type { SelfAsk } from './protocol';

/** How Sable joins its own facts about a request on one line ("Demo · a folder of its own · Ask first"). */
export const FACT_SEP = ' · ';

/**
 * A request of Sable's own tools as a card shows it (the desktop's card, the triage deck, the phone, the card's
 * words): the facts every part shares are said once (`shared`), and each part keeps only the facts of its own,
 * so two chats started alike never repeat "Demo · a folder of its own · Ask first · on Main" word for word.
 * Facts are matched by their field, never by their words: with `keys` (the field of each part) a fact is shared
 * when every part has that field with the same words, so a model named like a mode ("Plan") stays on its chat's
 * line even where another chat leaves its model out. A field a part leaves out is simply not there: nothing
 * moves into its place. A bridge that sends no `keys` is matched by place (the same place counted from the
 * start, or from the end, in every part). Facts come one by one (`parts`), never split out of a joined line, so
 * a name that holds " · " stays whole. Every fact still shows, in its own order; a single part, parts with
 * nothing in common, or a bridge that sends no `parts` stand as they are.
 */
export function selfAskShown(ask: SelfAsk): { shared?: string; lines: SelfAsk['lines'] } {
  const lines = ask.lines;
  if (lines.length < 2 || lines.some((l) => !l.parts?.length)) return { lines };
  if (lines.every((l) => l.keys?.length === l.parts!.length)) return byField(lines);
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
      const { facts: _, parts: __, keys: ___, ...rest } = l;
      return own.length ? { ...rest, facts: own.join(FACT_SEP), parts: own } : rest;
    }),
  };
}

/** The field rule: a field is shared when every line has it with the same words (in the first line's order). */
function byField(lines: SelfAsk['lines']): { shared?: string; lines: SelfAsk['lines'] } {
  const fields = lines.map((l) => new Map(l.keys!.map((k, i) => [k, l.parts![i]] as const)));
  const shared = lines[0].keys!.filter((k) => fields.every((f) => f.get(k) === fields[0].get(k)));
  if (!shared.length) return { lines };
  const common = new Set(shared);
  return {
    shared: shared.map((k) => fields[0].get(k)!).join(FACT_SEP),
    lines: lines.map((l) => {
      const keys = l.keys!.filter((k) => !common.has(k));
      const own = keys.map((k) => l.parts![l.keys!.indexOf(k)]);
      const { facts: _, parts: __, keys: ___, ...rest } = l;
      return own.length ? { ...rest, facts: own.join(FACT_SEP), parts: own, keys } : rest;
    }),
  };
}
