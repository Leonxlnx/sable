import type { TimelineItem } from './protocol';

// Pure helpers the desktop's turn view and the phone's both read, so a turn counts and times its work in
// the same words on both (CLAUDE.md: the phone's turn model mirrors the desktop's).

/**
 * The word a work line counts its steps in. A line counts tool calls only (thoughts, notices and
 * lead-ins are rows of the opened run but no steps), so "Worked 6s · 2 steps" opened to five rows read
 * as a miscount. When every counted step is of one kind people name, the line says that kind: "2
 * commands", "3 edits"; a mix stays "steps". One rule for the live line, a closed checkpoint and the
 * finished turn's line. `count` is the line's own count of steps; the word is named only when exactly
 * that many steps of the kind are among `ids`, so a guess never renames a count.
 */
export type StepNoun = 'step' | 'command' | 'edit';

export function stepNoun(items: Readonly<Record<string, TimelineItem | undefined>>, ids: readonly string[], count: number): StepNoun {
  if (count <= 0) return 'step';
  let commands = 0;
  let edits = 0;
  for (const id of ids) {
    const it = items[id];
    if (it?.type !== 'tool') continue;
    if (it.kind === 'bash') commands++;
    else if (it.kind === 'edit' || it.kind === 'write') edits++;
    // Past the count of either kind nothing can be named: stop reading a long run early.
    if (commands > count || edits > count) return 'step';
  }
  if (commands === count) return 'command';
  if (edits === count) return 'edit';
  return 'step';
}

/**
 * How long a line that was only thinking says it thought: never a bare "Thought ›". The work's own
 * span when it is known (under a second reads as a second), else what the thoughts themselves
 * recorded from their start to their end; 0 only when nothing says how long.
 */
export function thoughtFor(items: Readonly<Record<string, TimelineItem | undefined>>, ids: readonly string[], span: number | null | undefined): number {
  if (span && span > 0) return Math.max(1000, span);
  let sum = 0;
  for (const id of ids) {
    const it = items[id];
    if (it?.type === 'thinking' && it.endedAt && it.ts && it.endedAt > it.ts) sum += it.endedAt - it.ts;
  }
  return sum > 0 ? Math.max(1000, sum) : 0;
}

/** A count in its step word: "1 command", "2 edits", "3 steps". */
export function stepCount(count: number, noun: StepNoun): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}
