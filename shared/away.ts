import type { BridgeEvent, SessionMeta, TimelineItem } from './protocol';
import { hasWork } from './work-label';

/**
 * "While you were away" (brief N24), the pure part, one rule for the desktop's home and the phone's.
 *
 * The person is away from the moment of their last sign of presence (input in a Sable window; a
 * message of theirs from any device; a chat read on any device). When the next sign comes at least
 * `AWAY_MS` later, what happened per chat in between becomes a report: turns finished, reports
 * received, files changed, limits hit and moves between accounts, chats that now wait on them and
 * chats that failed. Computed from what the window already has: each chat's `SessionMeta` as it stood
 * when they left against how it stands when they come back (so a reload or a lost connection in
 * between loses nothing of that), plus two counts only events can give (limit cards and reports).
 * Bounded, counts and states only: never a word an agent wrote, never a name beyond the chat's own
 * title and its account's label, both of which the window shows anyway.
 */

/** Away at least this long before a return makes a report. */
export const AWAY_MS = 30 * 60_000;
/** At most this many chats are remembered and reported (the most recently active). */
export const AWAY_CHATS = 240;
/** Rows a report shows before "Show all". */
export const AWAY_ROWS = 6;

/** What is kept of a chat: enough to tell what changed, nothing of its content. */
export interface AwayMark {
  /** Turns the agent has finished (`SessionMeta.usage.turns`). */
  turns: number;
  /** Changed files not looked at yet (`SessionMeta.review`). */
  review: number;
  /** The account it runs on (`default` for the built-in one). */
  account: string;
  state: 'working' | 'waiting' | 'failed' | 'rest';
  at: number;
}

/** What only events tell, per chat, since the person left: ids kept so nothing is counted twice. */
export interface AwayCount {
  limits: string[];
  reports: string[];
}

export interface AwayReport {
  /** When they left and when they came back. */
  from: number;
  to: number;
  base: Record<string, AwayMark>;
  end: Record<string, AwayMark>;
  counts: Record<string, AwayCount>;
  /** Chats opened since the report was made: their rows are gone. */
  opened: string[];
}

/** The ledger: kept by the window (and written with its storage), fed by `touch` and `count`. */
export interface AwayLedger {
  /** The last sign of presence. */
  lastTouch: number;
  /** Every chat as it stood at that moment. */
  base: Record<string, AwayMark>;
  counts: Record<string, AwayCount>;
  report?: AwayReport;
}

type Chat = Pick<SessionMeta, 'id' | 'status' | 'usage' | 'review' | 'accountId' | 'updatedAt' | 'limitWait' | 'background' | 'commands' | 'serving' | 'until' | 'tracked' | 'trackedTitle' | 'archived'>;

const whole = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0);

/** A chat's state as every list names it (the sidebar's `statusTone`, without unread). */
export function awayState(s: Chat): AwayMark['state'] {
  if (s.status === 'awaiting') return 'waiting';
  if (s.status === 'running' || s.status === 'starting' || hasWork(s)) return 'working';
  if (s.limitWait) return 'waiting';
  return s.status === 'error' ? 'failed' : 'rest';
}

export const markOf = (s: Chat): AwayMark => ({ turns: whole(s.usage?.turns), review: whole(s.review), account: s.accountId ?? 'default', state: awayState(s), at: whole(s.updatedAt) });

/** Every chat's mark, the most recently active `AWAY_CHATS` of them. */
export function marksOf(sessions: Iterable<Chat>): Record<string, AwayMark> {
  let list = [...sessions].filter((s) => !s.archived);
  if (list.length > AWAY_CHATS) list = list.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, AWAY_CHATS);
  const out: Record<string, AwayMark> = Object.create(null) as Record<string, AwayMark>;
  for (const s of list) out[s.id] = markOf(s);
  return out;
}

export const emptyLedger = (now: number): AwayLedger => ({ lastTouch: now, base: {}, counts: {} });

/**
 * A sign of presence at `now`, with the chats as they stand. Within `AWAY_MS` of the last one the
 * person never left: the ledger starts over from here. After longer, what lies between becomes the
 * report (added to one still open, which keeps its older start), and the ledger starts over.
 */
export function touch(ledger: AwayLedger, sessions: Iterable<Chat>, now: number): AwayLedger {
  const marks = marksOf(sessions);
  const gone = now - ledger.lastTouch;
  // Also a clock set back: start over, report nothing.
  if (gone < AWAY_MS) return { lastTouch: now, base: marks, counts: {}, ...(ledger.report ? { report: ledger.report } : {}) };
  const open = ledger.report;
  const report: AwayReport = open
    ? { from: open.from, to: now, base: { ...ledger.base, ...open.base }, end: marks, counts: mergeCounts(open.counts, ledger.counts), opened: [] }
    : { from: ledger.lastTouch, to: now, base: ledger.base, end: marks, counts: ledger.counts, opened: [] };
  const next: AwayLedger = { lastTouch: now, base: marks, counts: {} };
  return awayRows(report, undefined).length ? { ...next, report } : next;
}

function mergeCounts(a: Record<string, AwayCount>, b: Record<string, AwayCount>): Record<string, AwayCount> {
  const out: Record<string, AwayCount> = { ...a };
  for (const [id, c] of Object.entries(b)) {
    const had = out[id];
    out[id] = had ? { limits: uniq([...had.limits, ...c.limits]), reports: uniq([...had.reports, ...c.reports]) } : c;
  }
  return out;
}
const uniq = (list: string[]) => [...new Set(list)].slice(-COUNT_IDS);
/** Ids kept per chat and kind: more than this many limit cards or reports in one absence read as this many. */
const COUNT_IDS = 99;

/** What an event says that the marks cannot: a limit card written, a helper's report come in. */
export type AwayFact = { chat: string; kind: 'limit' | 'report'; id: string } | { kind: 'present' };

/**
 * Reads one bridge event. `before`: the chat's meta before a `session.updated`. A message the person
 * wrote (on any device) and a chat read (its `unread` cleared) are signs of presence: that is how a
 * phone in the person's hand counts as present for the desktop, and the desktop for the phone.
 */
export function awayFact(e: BridgeEvent, before?: Pick<SessionMeta, 'unread'>): AwayFact | undefined {
  if (e.type === 'session.updated') {
    const p = e.patch as Partial<SessionMeta> & { unread?: boolean | null };
    return 'unread' in p && !p.unread && before?.unread ? { kind: 'present' } : undefined;
  }
  if (e.type === 'item.added') {
    const it = e.item;
    if (it.type === 'user') return !it.parentId && !it.until && (it.authored || it.submitPrint || it.phoneSender || it.remote || it.steered) ? { kind: 'present' } : undefined;
    if (it.type === 'notice') return !it.parentId && it.limit ? { chat: e.sessionId, kind: 'limit', id: it.id } : undefined;
    return reported(it) ? { chat: e.sessionId, kind: 'report', id: it.id } : undefined;
  }
  if (e.type === 'item.patch') return reported(e.patch as Partial<TimelineItem>) ? { chat: e.sessionId, kind: 'report', id: e.id } : undefined;
  return undefined;
}

/** A helper's work has come back: a delegated task's report is ready or delivered, a background sub-agent is done. */
function reported(p: Partial<TimelineItem>): boolean {
  const t = p as { delegateReport?: string; result?: { agent?: { background?: string } } };
  return t.delegateReport === 'pending' || t.delegateReport === 'delivered' || t.result?.agent?.background === 'done';
}

/** The ledger with a fact counted (once per id). The same object when it was counted before. */
export function count(ledger: AwayLedger, fact: Exclude<AwayFact, { kind: 'present' }>): AwayLedger {
  const had = ledger.counts[fact.chat] ?? { limits: [], reports: [] };
  const key = fact.kind === 'limit' ? 'limits' : 'reports';
  if (had[key].includes(fact.id)) return ledger;
  if (!ledger.counts[fact.chat] && Object.keys(ledger.counts).length >= AWAY_CHATS) return ledger;
  return { ...ledger, counts: { ...ledger.counts, [fact.chat]: { ...had, [key]: [...had[key], fact.id].slice(-COUNT_IDS) } } };
}

/** One chat's line of a report. */
export interface AwayRow {
  chat: string;
  /** Amber: it waits on the person. Red: it failed. Otherwise calm. */
  tone: 'waiting' | 'failed' | 'calm';
  turns: number;
  reports: number;
  files: number;
  limits: number;
  /** It runs on another account than when the person left: that account's id. */
  movedTo?: string;
  /** It still works. */
  working: boolean;
  at: number;
}

/**
 * A report's rows: chats that wait on the person first, then those that failed, then the rest, the
 * most recently active first within each. `live`: the chats as they stand now, so a chat that is
 * gone, was opened, or no longer waits (answered from a notification) is not listed as it was; left
 * out, the report is read as it was made.
 */
export function awayRows(report: AwayReport, live: Record<string, Chat | undefined> | undefined): AwayRow[] {
  const rows: AwayRow[] = [];
  for (const [chat, end] of Object.entries(report.end)) {
    if (report.opened.includes(chat)) continue;
    const now = live ? live[chat] : undefined;
    if (live && (!now || now.archived)) continue;
    const base = report.base[chat];
    const c = report.counts[chat];
    const turns = Math.max(0, end.turns - (base?.turns ?? 0));
    const files = end.review > (base?.review ?? 0) ? end.review : 0;
    const limits = c?.limits.length ?? 0;
    const reports = c?.reports.length ?? 0;
    const movedTo = base && base.account !== end.account ? end.account : undefined;
    // Its state when they came back, unless it has moved on since: a prompt answered is no longer owed.
    const state = now ? awayState(now) : end.state;
    const waited = end.state === 'waiting' && base?.state !== 'waiting';
    const failed = end.state === 'failed' && (base?.state !== 'failed' || turns > 0);
    const tone: AwayRow['tone'] = waited && state === 'waiting' ? 'waiting' : failed && state === 'failed' ? 'failed' : 'calm';
    if (!turns && !files && !limits && !reports && !movedTo && tone === 'calm') continue;
    rows.push({ chat, tone, turns, reports, files, limits, ...(movedTo ? { movedTo } : {}), working: state === 'working', at: end.at });
  }
  const rank = { waiting: 0, failed: 1, calm: 2 } as const;
  return rows.sort((a, b) => rank[a.tone] - rank[b.tone] || b.at - a.at || a.chat.localeCompare(b.chat)).slice(0, AWAY_CHATS);
}

/** The report with a chat opened; undefined once nothing is left to show (`live` as in `awayRows`). */
export function openedChat(report: AwayReport, chat: string, live: Record<string, Chat | undefined> | undefined): AwayReport | undefined {
  if (!(chat in report.end) || report.opened.includes(chat)) return awayRows(report, live).length ? report : undefined;
  const next = { ...report, opened: [...report.opened, chat] };
  return awayRows(next, live).length ? next : undefined;
}

const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/**
 * A row in words, in one order everywhere. `lead` is its state when that is the news ("Waiting for
 * you" in amber, "Failed" in red); `parts` what happened: "3 turns finished", "2 reports", "5 files
 * changed", "1 limit reached", "moved to Ultra4", and "still working" last. `account`: the label of
 * the account it moved to, when the window may name it.
 */
export function awayWords(row: AwayRow, account?: string | null): { lead?: 'Waiting for you' | 'Failed'; parts: string[] } {
  const parts: string[] = [];
  if (row.turns) parts.push(n(row.turns, 'turn finished', 'turns finished'));
  if (row.reports) parts.push(n(row.reports, 'report', 'reports'));
  if (row.files) parts.push(n(row.files, 'file changed', 'files changed'));
  if (row.limits) parts.push(n(row.limits, 'limit reached', 'limits reached'));
  if (row.movedTo) parts.push(account ? `moved to ${account}` : 'moved to another account');
  if (row.working) parts.push('still working');
  const lead = row.tone === 'waiting' ? 'Waiting for you' : row.tone === 'failed' ? 'Failed' : undefined;
  return { ...(lead ? { lead } : {}), parts };
}

/** The same as one line, for a row's accessible name: "Waiting for you, 3 turns finished, 2 reports". */
export function awayLine(row: AwayRow, account?: string | null): string {
  const w = awayWords(row, account);
  return [w.lead, ...w.parts].filter(Boolean).join(', ');
}

/** "7h 20m", "45m", "2d 3h": how long they were away, to the minute within a day. */
export function awayFor(ms: number): string {
  const m = Math.max(1, Math.round(ms / 60_000));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return m % 60 ? `${h}h ${m % 60}m` : `${h}h`;
  const d = Math.floor(h / 24);
  return h % 24 ? `${d}d ${h % 24}h` : `${d}d`;
}

/** A ledger read back from storage, made safe: anything malformed starts over at `now`. */
export function readLedger(raw: string | null, now: number): AwayLedger {
  try {
    const v = JSON.parse(raw ?? 'null') as AwayLedger | null;
    if (!v || typeof v !== 'object' || typeof v.lastTouch !== 'number' || !Number.isFinite(v.lastTouch) || v.lastTouch > now + 60_000) return emptyLedger(now);
    const marks = (m: unknown): Record<string, AwayMark> => {
      const out: Record<string, AwayMark> = Object.create(null) as Record<string, AwayMark>;
      if (!m || typeof m !== 'object') return out;
      for (const [id, x] of Object.entries(m as Record<string, AwayMark>).slice(0, AWAY_CHATS)) {
        if (x && typeof x === 'object' && ['working', 'waiting', 'failed', 'rest'].includes(x.state)) out[id] = { turns: whole(x.turns), review: whole(x.review), account: typeof x.account === 'string' ? x.account.slice(0, 200) : 'default', state: x.state, at: whole(x.at) };
      }
      return out;
    };
    const counts = (m: unknown): Record<string, AwayCount> => {
      const out: Record<string, AwayCount> = Object.create(null) as Record<string, AwayCount>;
      if (!m || typeof m !== 'object') return out;
      const ids = (l: unknown) => (Array.isArray(l) ? l.filter((s): s is string => typeof s === 'string').slice(-COUNT_IDS) : []);
      for (const [id, x] of Object.entries(m as Record<string, AwayCount>).slice(0, AWAY_CHATS)) if (x && typeof x === 'object') out[id] = { limits: ids(x.limits), reports: ids(x.reports) };
      return out;
    };
    const r = v.report;
    const report: AwayReport | undefined =
      r && typeof r === 'object' && typeof r.from === 'number' && typeof r.to === 'number'
        ? { from: r.from, to: r.to, base: marks(r.base), end: marks(r.end), counts: counts(r.counts), opened: Array.isArray(r.opened) ? r.opened.filter((s): s is string => typeof s === 'string').slice(0, AWAY_CHATS) : [] }
        : undefined;
    return { lastTouch: v.lastTouch, base: marks(v.base), counts: counts(v.counts), ...(report ? { report } : {}) };
  } catch {
    return emptyLedger(now);
  }
}
