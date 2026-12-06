import { createContext } from 'react';
import type { TimelineItem } from '@shared/protocol';
import { syntheticOf } from '@shared/synthetic';
import type { Group, TurnGroup } from './turns';

type Items = Record<string, TimelineItem | undefined>;

/**
 * A turn that is only a command the person ran in the agent's own terminal (a slash command, `!` output)
 * with nothing the agent wrote: its output stands, with no Copy and Fork of its own under it.
 */
export function commandOnly(items: Items, turn: TurnGroup): boolean {
  const head = items[turn.key];
  if (head?.type !== 'user' || syntheticOf(head)?.role !== 'command') return false;
  return !turn.ids.some((id) => items[id]?.type === 'text');
}

/**
 * Whether a turn opens a group of its own: its head is something the person did (their message, one
 * steered in, an `/until` round, a command typed in the agent's terminal). A turn the agent began by
 * itself (a task notification, a wake-up, output with no message before it) belongs to the group of the
 * person's turn before it: it answers the same message.
 */
function opensGroup(items: Items, turn: TurnGroup): boolean {
  const head = items[turn.key];
  if (head?.type !== 'user') return false;
  const syn = syntheticOf(head);
  return !syn || syn.role === 'command' || !!head.until;
}

/** A turn whose foot would hold Copy and Fork: settled, with an answer, not a command's output alone. */
const holdsActs = (items: Items, turn: TurnGroup) => turn.state !== 'running' && turn.state !== 'failed' && turn.segments.some((s) => s.answer) && !commandOnly(items, turn);

/** Whether a user item is drawn as a synthetic line with a time (a notification, a command, a message, a summary). */
function stamped(item: TimelineItem | undefined): item is Extract<TimelineItem, { type: 'user' }> {
  if (item?.type !== 'user' || !item.ts) return false;
  const syn = syntheticOf(item);
  return !!syn && syn.parts.some((p) => p.kind === 'task' || p.kind === 'command' || p.kind === 'bash' || p.kind === 'message' || p.kind === 'summary');
}

/** A person's own message (no synthetic line): it starts a new run of stamps. */
const ownMessage = (item: TimelineItem | undefined) => item?.type === 'user' && item.state !== 'queued' && !syntheticOf(item);

export interface GroupMarks {
  /** Turns that hand their Copy and Fork on to a later turn of their group (the acts stand once, at its end). */
  handed: Set<string>;
  /** Synthetic lines whose time is not drawn: the line before them in the same run says the same minute. */
  quiet: Set<string>;
}

/**
 * One row of acts and one time per group (the conversation's turn rules): the person's turn and the turns the
 * agent then began by itself (each task notification it took up) read as one exchange. Copy and Fork stand
 * once, under the group's newest settled answer: an earlier turn hands them on only to a later one that is
 * settled and has an answer (while it runs or after it failed the earlier keeps them). Check, Before / after,
 * Preview and Try again are never handed on: they act on their own turn. The quiet lines the harness wrote
 * (a background task finished, `/model opus`, a `!` command) show their time once per minute of a run: a
 * line in the same minute as the stamped line before it, with no message of the person's between, draws none.
 */
export function groupMarks(items: Items, groups: readonly Group[]): GroupMarks {
  const handed = new Set<string>();
  const quiet = new Set<string>();
  let run: TurnGroup[] = [];
  const close = () => {
    let last = -1;
    for (let i = run.length - 1; i >= 0; i--)
      if (holdsActs(items, run[i])) {
        last = i;
        break;
      }
    for (let i = 0; i < last; i++) if (run[i].segments.some((s) => s.answer)) handed.add(run[i].key);
    run = [];
  };
  let minute = -1;
  const stamp = (id: string) => {
    const it = items[id];
    if (ownMessage(it)) {
      minute = -1;
      return;
    }
    if (!stamped(it)) return;
    const m = Math.floor(it.ts / 60_000);
    if (m === minute) quiet.add(id);
    minute = m;
  };
  for (const g of groups) {
    if (g.kind === 'item') {
      stamp(g.id);
      continue;
    }
    if (opensGroup(items, g)) close();
    run.push(g);
    for (const id of g.ids) stamp(id);
  }
  close();
  return { handed, quiet };
}

/** The quiet lines of the conversation on screen (TurnList provides it; a line outside one draws its time). */
export const QuietStamps = createContext<ReadonlySet<string>>(new Set());
