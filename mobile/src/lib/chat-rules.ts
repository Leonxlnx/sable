import type { HeldMove, NoticeItem, ProviderId, SessionMeta, TimelineItem } from '@shared/protocol';
import { clock } from './usage-words';
import { syntheticOf } from '@shared/synthetic';
import { hasWork } from '@shared/work-label';
import { limitReached } from '@shared/limit-title';

/**
 * How a limit card stands (desktop `LimitNotice.tsx`): amber only while it owes the person a decision; once
 * "Continue at reset" was chosen for it (on the desktop or here, `SessionMeta.spare` naming this card) it
 * waits for the reset by itself (`waitsAt`: when, for "Continues at 14:05"), and a card carried on is
 * history. Before, the card kept its amber mark whatever was decided, and a reset wait chosen on the
 * desktop showed nowhere on the phone.
 */
export function limitCardState(notice: Pick<NoticeItem, 'id' | 'limit'>, spare: SessionMeta['spare'] | undefined): { owed: boolean; waitsAt?: number; waits?: true } {
  const l = notice.limit;
  if (!l || l.continuedWith || l.moving || l.atReset) return { owed: false };
  if (spare?.reason === 'reset' && spare.refusalId === notice.id) return { owed: false, waits: true, ...(spare.at ? { waitsAt: spare.at } : {}) };
  return { owed: true };
}

/**
 * What a chat's row on the Accounts screen offers. `move`: Move, which opens the move sheet. `due`: a move
 * picked "after this turn" on the desktop (`SessionMeta.switchDue`, desktop 0.2.56) waits; the row says so
 * and opens the sheet, read-only while the chat works (`moveReadOnly`), where the waiting account says
 * "After this turn". Before, a working chat's row offered nothing, so the waiting move showed nowhere.
 */
export function moveOffer(s: Pick<SessionMeta, 'status' | 'moving' | 'switchDue'>): 'move' | 'due' | null {
  if (s.switchDue?.kind === 'account') return 'due';
  return moveReadOnly(s) ? null : 'move';
}

/** The chat works (or is moving): the move sheet only shows where it stands, nothing in it can be picked. */
export const moveReadOnly = (s: Pick<SessionMeta, 'status' | 'moving'>): boolean =>
  s.status === 'running' || s.status === 'starting' || s.status === 'awaiting' || !!s.moving;

/** When a held move goes, in a word or two, as the desktop says it (move-pick.ts `heldWhen`): "at 04:14", "at Tue 04:14", or "when it has room". */
export function heldWhen(h: HeldMove, now = Date.now()): string {
  return h.until && h.until > now ? `at ${clock(h.until, now)}` : 'when it has room';
}

/**
 * cook r12: the move that waits for a chat, in the desktop's words (src/features/accounts/move-pick.ts `dueCrumb`,
 * `rowAct`): one picked "after this turn" (desktop 0.2.56), or since 0.3.5 a move to an account whose window the chat's
 * model needs is full, which Sable holds and makes by itself once that window resets (`SwitchDue.held`). `crumb` goes
 * after the account's name under the chat's title ("then Ultra4 at 04:14"), `row` on the target's row and the chat's
 * row in Accounts ("At 04:14", "After this turn"), `says` for a toast or a label ("Moves to Ultra4 at 04:14").
 */
export function waitingMove(s: Pick<SessionMeta, 'switchDue' | 'accountId'> | undefined, accounts: readonly { id: string; label: string }[] | undefined, now = Date.now()): { to: string; name: string; held: boolean; crumb: string; row: string; says: string } | undefined {
  const due = s?.switchDue;
  if (due?.kind !== 'account') return undefined;
  // (as the desktop: nothing when it would go to the account the chat is on, or to one that is gone)
  if (due.accountId === (s?.accountId ?? 'default')) return undefined;
  const to = accounts?.find((a) => a.id === due.accountId);
  if (!to) return undefined;
  if (due.held) {
    const when = heldWhen(due.held, now);
    const why = due.held.until && due.held.until > now && due.held.window ? `, when its ${due.held.window} resets` : '';
    return { to: to.id, name: to.label, held: true, crumb: `then ${to.label} ${when}`, row: capital(when), says: `Moves to ${to.label} ${when}${why}` };
  }
  return { to: to.id, name: to.label, held: false, crumb: `then ${to.label}`, row: 'After this turn', says: `Moves to ${to.label} after this turn` };
}

/**
 * cook r12: whether the phone may cancel a move that waits. The desktop cancels with `session.setSwitchDue`, which is not
 * on the phone's allowlist (`PHONE_METHODS`); a move to the account the chat is on is (`session.switchAccount`), and the
 * bridge drops a pick made before whenever the person moves the chat themselves. That move is refused while the chat
 * works, so the phone offers Cancel only while it rests; a move picked "after this turn" waits only while it works.
 */
export const mayCancelMove = (s: Pick<SessionMeta, 'status' | 'moving' | 'switchDue' | 'background'>): boolean =>
  s.switchDue?.kind === 'account' && !moveReadOnly(s) && !(s.background && s.background > 0);

const capital = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/** The account IDs on a refusal belong to the agent that issued it. */
export function limitProvider(limit: NoticeItem['limit'], sessionProvider?: ProviderId) {
  return limit?.provider ?? sessionProvider;
}

/**
 * A limit card owes the person a decision and no turn runs (`SessionMeta.limitWait`, desktop 0.2.53, the
 * desktop's `sidebar/status.ts`): the chat waits on them, amber, never an error of the turn the limit cut.
 * A desktop before 0.2.53 sends no such field: the chat reads as it always did.
 */
export const limitWaits = (s: Pick<SessionMeta, 'status' | 'limitWait'> | undefined): boolean => !!s?.limitWait && s.status !== 'running' && s.status !== 'starting';

/** "Waiting: 5-hour limit reached", the desktop's words for a chat at a limit card. */
export function limitWaitWords(s: Pick<SessionMeta, 'limitWait'>): string {
  // The desktop's words (`shared/limit-title.ts`): "Waiting: Fable weekly limit reached".
  return `Waiting: ${limitReached(s.limitWait?.window, 'limit reached')}`;
}

/** The chat waits on the person: a prompt (its status) or a limit card that owes a decision. */
export const waitsOnYou = (s: Pick<SessionMeta, 'status' | 'limitWait'> | undefined): boolean => s?.status === 'awaiting' || limitWaits(s);

/**
 * How a decided card says where the chat went, in the desktop's words (`LimitNotice.tsx`): "Continued at
 * reset", "Continued with Opus 5.5" (its model), "Continued with Work" (another account, or the same one
 * after a reset was used on the computer).
 */
export function limitWent(limit: NoticeItem['limit'], account: string | undefined, model: string | undefined): string | undefined {
  if (!limit?.continuedWith) return undefined;
  if (limit.atReset) return 'Continued at reset';
  if (limit.continuedModel) return `Continued with ${model ?? 'another model'}`;
  return `Continued with ${account ?? 'another account'}`;
}

/** The action offered by this particular limit card. The desktop rechecks it when the call arrives. */
export function limitAction(sessionId: string, notice: NoticeItem, next: { id: string; label: string } | undefined, waiting: boolean, now: number) {
  const limit = notice.limit;
  // Carried on (another account, a model, at its reset, a reset used on the computer): nothing more to decide.
  if (!limit || limit.continuedWith || limit.moving || limit.atReset) return null;
  const params = { sessionId, refusalId: notice.id };
  if (next) return { label: `Continue with ${next.label}`, method: 'session.switchAccount', params: { ...params, retry: true, accountId: next.id } } as const;
  if (!waiting && limit.resetsAt) return { label: limit.resetsAt > now ? 'Continue at reset' : 'Continue now', method: 'spare.atReset', params } as const;
  return null;
}

/**
 * The parts of a turn (lib/turns.ts `TurnGroup`) these rules read, written out here so the rules load
 * without the turn model (the root type check reads this file; the turn model resolves `@desk` only
 * through the phone's own config).
 */
interface TurnLike {
  key: string;
  state: 'running' | 'done' | 'failed' | 'interrupted';
  segments: readonly {
    lead: string | null;
    steered: boolean;
    notes: readonly string[];
    flow: readonly ({ kind: 'text' | 'show'; id: string } | { kind: 'steps'; key: string; ids: readonly string[] })[];
  }[];
}

/**
 * Small rules the phone's screens share, kept pure so they can be tested without a page: when a chat
 * counts as working, when it can be stopped, which message the conversation follows, what a turn
 * changed (sub-agents included) and whether it can be checked, and which fold hides an item.
 */

// ───────────────────────── what a piece in view is ─────────────────────────

export type ShowKind = 'user' | 'text' | 'notice' | 'check' | 'plan' | 'share' | 'block';

/**
 * How a piece kept in view is drawn, read from the item's own type (never from where it stands in a
 * turn): what a command printed is a user item Claude Code wrote (`<local-command-stdout>`), drawn as
 * its line, not a step. Null for anything else: it shows nothing rather than break the turn.
 */
export function showKind(it: TimelineItem | undefined): ShowKind | null {
  if (!it) return null;
  switch (it.type) {
    case 'user':
      return 'user';
    case 'text':
      return 'text';
    case 'notice':
      return 'notice';
    case 'tool':
      return it.check ? 'check' : it.kind === 'plan' ? 'plan' : it.kind === 'share' ? 'share' : 'block';
    default:
      return null;
  }
}

// ───────────────────────── a chat at work ─────────────────────────

/**
 * The chat works now: its own turn runs, or its turn has ended while sub-agents or background
 * commands it started still work or an /until check runs (shared/work-label.ts, as the
 * row's tone reads it). One predicate for home's row, its count of chats at work and the moment a
 * chat is done.
 */
export const worksNow = (s: Pick<SessionMeta, 'status' | 'background' | 'commands' | 'until'>): boolean =>
  s.status === 'running' || s.status === 'starting' || (s.status !== 'awaiting' && hasWork(s));

/** The chat's turn can be stopped (`session.interrupt`): it runs, starts, or waits on a prompt. */
export const canStop = (status: SessionMeta['status'] | undefined): boolean => status === 'running' || status === 'starting' || status === 'awaiting';

// ───────────────────────── the message the conversation follows ─────────────────────────

export interface Sent {
  id: string;
  ts: number;
}

/** A message the person sent (or queued, or steered): not one an agent's harness or Sable wrote in their place. */
export function isSent(it: TimelineItem | undefined): boolean {
  if (it?.type !== 'user' || it.parentId) return false;
  if (it.until) return false;
  return !syntheticOf(it);
}

/** The newest message the person sent among the roots (from the end; at most `limit` roots looked at). */
export function newestSent(roots: readonly string[], items: Record<string, TimelineItem | undefined>, limit = 4000): Sent | undefined {
  for (let i = roots.length - 1, n = 0; i >= 0 && n < limit; i--, n++) {
    const it = items[roots[i]];
    if (isSent(it)) return { id: it!.id, ts: it!.ts };
  }
  return undefined;
}

/**
 * The conversation goes to the newest line because the person sent something: a message newer than
 * the one it followed last. A turn begun by a notification or a tool changes nothing; a rewind that
 * leaves an older message last does not pull a reader down either.
 */
export const followSent = (prev: Sent | undefined, next: Sent | undefined): boolean => !!next && next.id !== prev?.id && (!prev || next.ts >= prev.ts);

/**
 * A search hit opened in its chat whose words are not in what the phone shows of the item: the item
 * came cut (a long text, a long message), so it is fetched whole and the words looked for again.
 */
export function wholeForFind(it: TimelineItem | undefined, found: boolean): boolean {
  if (found || !it) return false;
  if (it.type === 'text' && it.streaming) return false;
  return !!(it as { cut?: boolean }).cut;
}

// ───────────────────────── what a turn changed ─────────────────────────

export interface TurnChanges {
  files: number;
  add: number;
  del: number;
  /** The steps that change files, and sub-agents (whose own steps may): what the turn's changes are read from. */
  edits: string[];
  /** Sub-agents whose steps are not all on the phone: what they changed is known only to the desktop. */
  unknown: string[];
}

/**
 * What a turn's edits changed, sub-agents' edits included (as the desktop's `changesOf`): distinct
 * files, lines added and removed. Steps under a sub-agent count when the phone has them; a sub-agent
 * with steps the phone has not got is listed in `unknown`.
 */
export function turnChanges(items: Record<string, TimelineItem | undefined>, children: Record<string, string[] | undefined>, ids: readonly string[]): TurnChanges {
  const files = new Set<string>();
  let add = 0;
  let del = 0;
  const edits: string[] = [];
  const unknown: string[] = [];
  const walk = (list: readonly string[], depth: number) => {
    for (const id of list) {
      const it = items[id];
      if (it?.type !== 'tool' || it.check) continue;
      if (it.kind === 'agent') {
        if (depth === 0) edits.push(id);
        const kids = children[id] ?? [];
        const told = (it as { kids?: number }).kids ?? 0;
        if (told > kids.length && depth === 0) unknown.push(id);
        if (depth < 4) walk(kids, depth + 1);
        continue;
      }
      if (it.kind !== 'edit' && it.kind !== 'write') continue;
      if (depth === 0) edits.push(id);
      if (it.status !== 'done') continue;
      for (const d of it.result?.diff ?? []) {
        files.add(d.path);
        add += d.additions;
        del += d.deletions;
      }
    }
  };
  walk(ids, 0);
  return { files: files.size, add, del, edits, unknown };
}

/**
 * The turn can be checked by the other agent: it ended, and a message opened it (`turn.check` takes
 * that message's id; a turn the agent began by itself has none to give).
 */
export function checkOpener(turn: TurnLike, items: Record<string, TimelineItem | undefined>): string | null {
  if (turn.state !== 'done') return null;
  const lead = turn.segments[0]?.lead;
  if (!lead || lead !== turn.key) return null;
  const it = items[lead];
  return it?.type === 'user' && !it.parentId ? lead : null;
}

// ───────────────────────── where an item is folded ─────────────────────────

export interface FoldTarget {
  /** The turn holds it. */
  found: boolean;
  /** It folds into the finished turn's line: the line has to be open for it to be there. */
  fold: boolean;
  /** The checkpoint (its run's key) whose steps hold it: that run has to be open too. */
  run: string | null;
}

/** Which folds of `turn` hide item `id`: the turn's line, a checkpoint's steps, or nothing. */
export function foldTarget(turn: Pick<TurnLike, 'segments'>, id: string): FoldTarget {
  for (let si = 0; si < turn.segments.length; si++) {
    const s = turn.segments[si];
    // A notification taken up mid-turn folds with the work; the turn's own message and a steered one never do.
    if (s.lead === id) return { found: true, fold: si > 0 && !s.steered, run: null };
    for (const c of s.flow) {
      if (c.kind === 'steps') {
        if (c.ids.includes(id)) return { found: true, fold: true, run: c.key };
      } else if (c.id === id) return { found: true, fold: c.kind === 'text' && s.notes.includes(id), run: null };
    }
  }
  return { found: false, fold: false, run: null };
}

/**
 * The name the model sheet's title gives the chat's model: the bar's own words when the composer has
 * them (`chosenName`: a `[1m]` id shown on its plain row reads "Opus 5.5 (1M context)", desktop 0.2.63),
 * else the checked row's name. Before, the sheet titled such a chat plain "Opus 5.5" right under a bar
 * that said "Opus 5.5 (1M context)".
 */
export function sheetModelName(barName: string | undefined, rows: readonly { id: string; name: string }[], checked: string | undefined): string | undefined {
  return barName || rows.find((m) => m.id === checked)?.name;
}

/**
 * cook r13: the model panel (Setup.tsx `ModelSheet`) leads its rows with the agents' marks only where they differ, when
 * another agent's models are listed under the chat's own; with one agent the same mark on every row said nothing and
 * read as bullets (critic r20 P04b).
 */
export const panelMarks = (others: readonly unknown[] | undefined): boolean => !!others?.length;

/**
 * cook r13: a choice's words with typographic quotes ("npm test" reads as “npm test”): an agent's own labels come with
 * straight ones (Codex: Always allow "npm test"). Only paired quotes, around words; anything else stands as written.
 */
export function curlyQuotes(label: string): string {
  return label.replace(/"([^"\n]+)"/g, '\u201c$1\u201d').replace(/(^|[\s(])'([^'\n]+)'(?=$|[\s).,;:])/g, '$1\u2018$2\u2019');
}
