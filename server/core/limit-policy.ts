import type { AccountCap, HeldMove, LimitsMeta, ProviderId, RateLimit, TimelineItem, ToolItem } from '../../shared/protocol';
import { capPercent, isAllModelsWeekly, isSessionWindow, windowForModel, windowModel } from '../../shared/limit-windows';

// The window helpers live in shared/ (the UI and the phone order accounts by them too).
export { capPercent, isAllModelsWeekly, isSessionWindow, windowForModel, windowModel };

/**
 * What a session does at a plan limit, in this order: carry on with credits (or extra usage) when
 * the account allows it in Sable and the agent has them, otherwise move to the next account when
 * that setting is on and one has room, otherwise stop with the notice.
 */
export type AtLimit = 'credits' | 'next' | 'stop';

export function decideAtLimit(o: { creditsAllowed: boolean; creditsAvailable: boolean; continueAtLimit: boolean; next?: string }): AtLimit {
  if (o.creditsAllowed && o.creditsAvailable) return 'credits';
  if (o.continueAtLimit && o.next) return 'next';
  return 'stop';
}

// ── a limit met by background work (sub-agents, workflows) after the chat's own turn ended ──
//
// The rule: the first refusal writes the chat's one limit notice. The decision (the same as for a
// turn: credits are not offered, so the next account by use first, else the notice and "Continue at
// reset") is made once the refusals stop coming: 3 s after the latest, at most 15 s after the first,
// or at once when no background work runs any more. What still runs then works on the account that
// is at its limit and will be refused with its next request: it is stopped at the limit and the
// chat moves. A turn that begins meanwhile (a notification waking the agent) takes over: its refusal
// says it in the same notice and the turn's path moves the chat.

/** How long after a refusal of background work the next one is waited for. */
export const BACKGROUND_LIMIT_SETTLE_MS = 3_000;
/** How long after the first refusal the decision waits at most. */
export const BACKGROUND_LIMIT_MAX_MS = 15_000;

/** Milliseconds until the decision on a limit met by background work (0: now). */
export function backgroundLimitDue(o: { first: number; last: number; now: number; running: number; settleMs?: number; maxMs?: number }): number {
  if (o.running <= 0) return 0;
  const at = Math.min(o.last + (o.settleMs ?? BACKGROUND_LIMIT_SETTLE_MS), o.first + (o.maxMs ?? BACKGROUND_LIMIT_MAX_MS));
  return Math.max(0, at - o.now);
}

// ── a continuation that did not happen at once ──
//
// Continue at a limit is owed until it happened. Work that ends by itself at the limit (a workflow whose
// agents were all refused) leaves the agent's process saying it runs for a while; on a busy computer that
// is far longer than a moment. The move waits for it, then stops that process: whatever it still wants
// to do is refused by the same limit. A move that is put off or fails all the same is tried again, and one
// that failed for good waits for the account's own reset, so the chat never rests on its button.

/** How long a move at a limit waits for the agent to come to rest by itself before its process is stopped. */
export const LIMIT_REST_MS = 20_000;
/** A continuation at a limit that did not happen is tried again after these, then every time after the last. */
export const LIMIT_RETRY_MS = [5_000, 15_000, 30_000, 60_000, 120_000, 300_000];
/** After this many tries that failed (not: that were put off) the chat waits for the account's reset instead. */
export const LIMIT_FAILURES_MAX = 5;
/** And after this many tries of any kind (about two hours). */
export const LIMIT_TRIES_MAX = 30;

/** Milliseconds until the `nth` retry (from 0). */
export const limitRetryMs = (nth: number, waits: readonly number[] = LIMIT_RETRY_MS) => waits[Math.min(Math.max(0, nth), waits.length - 1)];

/** At most this many background agents are named to the agent after a move, each cut to `NAME_MAX` characters. */
const NAMES_MAX = 12;
const NAME_MAX = 90;

export function backgroundAgentName(i: ToolItem): string {
  const task = (i.detail.description || i.title || i.name).replace(/\s+/g, ' ').trim();
  const cut = task.length > NAME_MAX ? `${task.slice(0, NAME_MAX - 1).trimEnd()}…` : task;
  const kind = i.detail.subagent?.replace(/\s+/g, ' ').trim().slice(0, 40);
  const sdkId = i.name === 'local_agent' && i.result?.agent?.taskId;
  const reference = sdkId ? `task ${sdkId.slice(0, NAME_MAX)}` : `${i.workflow ? 'workflow' : 'call'} ${i.id.slice(0, NAME_MAX)}`;
  return `"${cut.replace(/"/g, "'")}" (${kind ? `${kind}, ` : ''}${reference})`;
}

/**
 * Background agents a plan limit stopped (`AgentStats.limit` on a stopped or failed background
 * step; `only`: these steps), as the agent knows them: the task it gave, the kind, and its own call
 * id. Bounded.
 */
export function limitStoppedAgents(items: readonly TimelineItem[], only?: ReadonlySet<string>): string[] {
  const out: string[] = [];
  let more = 0;
  for (const i of items) {
    if (i.type !== 'tool' || (only && !only.has(i.id))) continue;
    const a = i.result?.agent;
    const ended = a?.background === 'stopped' || a?.background === 'failed' || i.workflow?.status === 'stopped';
    if (!a?.limit || !ended) continue;
    if (out.length >= NAMES_MAX) {
      more++;
      continue;
    }
    out.push(backgroundAgentName(i));
  }
  if (more) out.push(`${more} more`);
  return out;
}

// ── back to the account a limit moved the chat from ──
//
// A chat a limit moved off an account (`SessionMeta.movedFrom`) goes back once that account takes
// work again: only at rest (no turn, no background work, nothing queued) or right before the
// person's next message, never mid-turn, never while another transition runs, and only after a
// fresh reading of its limits shows room for the chat's model ("when max3 is back you switch to
// it"). It goes back to the account it left, whatever "use first" ranks now: the ranking decides
// only the outward move. `movedFrom` stays until the return happened, the person moved the chat by
// hand, or that account is gone. A reading that is not fresh or shows no room for the model arms
// one more try, backing off (`returnRetryMs`); nothing returns on a guess. One return per reset.

/** Where a chat moved by a limit goes now: the account it left once that one takes work for its model, else undefined (stay). */
export function returnTarget(o: { from: string; current: string; fromTakesWork: boolean }): string | undefined {
  return o.fromTakesWork && o.from !== o.current ? o.from : undefined;
}

/**
 * The reading affirmatively shows room for the chat's model: fresh, with at least one live window
 * that counts for the model, and none of those full (`full`: the caller's own cap check).
 */
export function readingShowsRoom(o: { fresh: boolean; limits: RateLimit[]; model?: string; now: number; full: boolean }): boolean {
  if (!o.fresh || o.full) return false;
  return o.limits.some((l) => !(l.resetsAt && l.resetsAt <= o.now) && (!o.model || windowForModel(l, o.model)) && l.percent < 100);
}

/** How soon a chat that may return reads the account's limits again when the last reading showed it still held. */
export const RETURN_RECHECK_MS = 5 * 60_000;

/**
 * After a start, the returns chats still owe are looked at again (their timers lived in the last
 * run): never in the first `first` ms, when every account is being read anyway, and `gap` apart, so
 * a start is not a burst of readings and moves.
 */
export const RETURN_AT_START_MS = { first: 30_000, gap: 5_000 };

/** When the `nth` chat (from 0) that owes a return is looked at after a start; never before its own `returnAt`. */
export const returnAtStartMs = (nth: number, returnAt: number | undefined, now: number, ms = RETURN_AT_START_MS) =>
  Math.max((returnAt ?? 0) - now, ms.first + Math.max(0, nth) * ms.gap);

/**
 * When the returns still owed at a start are looked at, as waits from `now`, for chats given
 * soonest due first: none in the first half minute, none before it is due, and never two within
 * `gap` of each other, also when several are due at the same reset an hour away.
 */
export function returnsAtStart(dues: readonly (number | undefined)[], now: number, ms = RETURN_AT_START_MS): number[] {
  let prev = -Infinity;
  return dues.map((due, nth) => (prev = Math.max(returnAtStartMs(nth, due, now, ms), prev + ms.gap)));
}

/** The next try after an inconclusive reading (not fresh, failed, no room shown): 1, 2, 4… minutes, at most 30. */
export const returnRetryMs = (tries: number) => Math.min(30 * 60_000, 60_000 * 2 ** Math.max(0, tries));

/** The agent says the account has credits or extra usage that can carry it past a limit. */
export function creditsAvailable(meta: LimitsMeta | undefined): boolean {
  if (!meta) return false;
  if (meta.extra?.enabled) return !meta.extra.limit || (meta.extra.used ?? 0) < meta.extra.limit;
  const c = meta.credits;
  if (!c) return false;
  if (c.unlimited) return true;
  const n = Number(c.balance);
  return c.balance !== undefined ? Number.isFinite(n) && n > 0 : !!c.has;
}

/** The session's account is past a limit and the agent carries it on credits or extra usage. */
export const runningOnCredits = (meta: LimitsMeta | undefined) => !!(meta?.extra?.inUse || meta?.credits?.inUse);

/** The key a per-account credits choice is stored under (`AppSettings.creditsAtLimit`). */
export const creditsKey = (provider: ProviderId, accountId: string) => `${provider}:${accountId}`;

export interface ResetAlert {
  at: number;
  provider: ProviderId;
  accountId: string;
  window: string;
}

/**
 * The next moment a full window resets, among the accounts given: windows at 100% whose reset is
 * after `now`. Undefined when no capped window has a reset ahead. Ties keep the order given.
 */
export function nextResetAlert(accounts: { provider: ProviderId; accountId: string; limits: RateLimit[] }[], now: number): ResetAlert | undefined {
  let best: ResetAlert | undefined;
  for (const a of accounts)
    for (const l of a.limits) {
      if (l.percent < 100 || !l.resetsAt || l.resetsAt <= now) continue;
      if (!best || l.resetsAt < best.at) best = { at: l.resetsAt, provider: a.provider, accountId: a.accountId, window: l.label };
    }
  return best;
}

/** Full windows whose reset fell in (since, now]: what to announce when the timer fires. */
export function dueResets(accounts: { provider: ProviderId; accountId: string; limits: RateLimit[] }[], since: number, now: number): ResetAlert[] {
  const out: ResetAlert[] = [];
  for (const a of accounts)
    for (const l of a.limits) if (l.percent >= 100 && l.resetsAt && l.resetsAt > since && l.resetsAt <= now) out.push({ at: l.resetsAt, provider: a.provider, accountId: a.accountId, window: l.label });
  return out.sort((x, y) => x.at - y.at);
}

// ── caps: "use up to" per account ──

/** The account has a cap below 100% on some window. */
export const hasCap = (cap: AccountCap | undefined) => !!cap && (capPercent(cap.weekly) < 100 || capPercent(cap.session) < 100);

export interface CapReached {
  /** Which cap: the weekly or 5-hour one the person set, or a full window of the model in use. */
  kind: 'weekly' | 'session' | 'model';
  /** The cap in percent (100 for a full model window). */
  cap: number;
  percent: number;
  /** The window as the limit rows name it. */
  label: string;
  resetsAt?: number;
}

/**
 * Whether an account is past the cap set for it, with the limits known: the all-models weekly
 * window against the weekly cap, the 5-hour window against the 5-hour cap, and a full per-model
 * window when the session uses that model. Windows whose reset has passed are not counted.
 * Undefined when it is under its cap (or has none).
 */
export function capReached(limits: RateLimit[] | undefined, cap: AccountCap | undefined, model: string | undefined, now = Date.now()): CapReached | undefined {
  if (!hasCap(cap)) return undefined;
  const live = (limits ?? []).filter((l) => !(l.resetsAt && l.resetsAt <= now));
  const weekly = capPercent(cap!.weekly);
  const w = weekly < 100 ? live.find(isAllModelsWeekly) : undefined;
  if (w && w.percent >= weekly) return { kind: 'weekly', cap: weekly, percent: w.percent, label: w.label, resetsAt: w.resetsAt };
  const session = capPercent(cap!.session);
  const s = session < 100 ? live.find(isSessionWindow) : undefined;
  if (s && s.percent >= session) return { kind: 'session', cap: session, percent: s.percent, label: s.label, resetsAt: s.resetsAt };
  const full = model ? live.find((l) => l.percent >= 100 && windowModel(l) && windowForModel(l, model)) : undefined;
  if (full) return { kind: 'model', cap: 100, percent: full.percent, label: full.label, resetsAt: full.resetsAt };
  return undefined;
}

/**
 * How long background work that uses no quota (a young command, a wake-up due) may hold a move off an
 * account past its cap; after it what still runs stops there as at a plan limit and the chat moves.
 * Without it a chat whose sub-agents kept reporting never rested, and on 7 Dec 2026 one ran an account
 * set to 90% up to 99%. Sub-agents and workflows, which work on the account's quota, get none since
 * 10 Dec (`App.moveOffCap`): the owner asked for a cap that is never passed, and at the pace of eight
 * sub-agents (about 2.4 points of a 5-hour window a minute) every minute of grace was points past it.
 */
export const CAP_GRACE_MS = 60_000;

/**
 * How long a running turn goes on past its account's cap once a reading shows it, before it is ended
 * there as at a plan limit (`App.capInTurn`): none. On 10 Dec 2026 two chats with six and eight
 * sub-agents took Max3, set to 50%, from 0 to 100% of its 5-hour window in half an hour: the cap was
 * looked at only before a message and at a turn's end, and neither turn ended.
 */
export const CAP_TURN_GRACE_MS = 0;

/**
 * A turn that begins on an account already past its cap (a message, the queue, a wake of the agent's
 * own, a report) is ended this long after its start: by then the agent has read what began it, so the
 * message is the turn's refused one and goes on with the next account (cut before it was read, it went
 * back to the queue instead). A few seconds of a turn, against a whole turn past the cap.
 */
export const CAP_START_MS = 3_000;

/** The window a step stopped at a cap names ("90% weekly limit", "Weekly · Fable"), as `limitTitle` words it. */
export function capStopWindow(r: CapReached): string {
  if (r.kind === 'model') return r.label;
  return `${r.cap}% ${r.kind === 'session' ? '5-hour' : 'weekly'} limit`;
}

/** The line in the chat when a session moves (or cannot): "Ultra1 reached its 95% cap". */
export function capReason(name: string, r: CapReached): string {
  if (r.kind === 'model') return `${name} used up ${r.label}`;
  return `${name} reached its ${r.cap}% ${r.kind === 'session' ? '5-hour ' : ''}cap`;
}

// ── a move the person asked for to a full account (`SwitchDue.held`) ──
//
// Moving a chat to an account whose window the chat's model needs is full only meets the limit with
// the next message. Such a move is held: Sable makes it by itself once a fresh reading of that account
// shows room for the model (at the window's reset, or earlier when a reading finds it cleared), at
// rest, one transition at a time, never on credits (there is room by then), never to an account that
// is gone, signed out or an API key. One held move per chat (it is the chat's `switchDue`): the
// person's own later move or a cancel replaces it. It lives with the chat, so a restart keeps it.

/** A window in a few words for "when its … resets": "5-hour window", "weekly window", "Fable week". */
export function heldWindowWord(l: RateLimit): string {
  if (isSessionWindow(l)) return '5-hour window';
  const model = windowModel(l);
  return model ? `${model} week` : 'weekly window';
}

/**
 * Whether a move to an account with these `limits` is held for the chat's `model`, and until when:
 * a window that counts for the model used up and not reset yet (the 5-hour one, the week, the model's
 * own week), or the account past its cap in Sable. `until`: when the last of them resets (absent when
 * one does not say). Undefined: the account takes the chat now.
 */
export function heldMove(o: { limits: readonly RateLimit[] | undefined; cap?: AccountCap; model?: string; now: number }): HeldMove | undefined {
  const live = (o.limits ?? []).filter((l) => !(l.resetsAt && l.resetsAt <= o.now));
  const full = live.filter((l) => l.percent >= 100 && (o.model === undefined || windowForModel(l, o.model)));
  const cap = capReached([...live], o.cap, o.model, o.now);
  if (!full.length && !cap) return undefined;
  const holds: { resetsAt?: number; word: string }[] = full.map((l) => ({ resetsAt: l.resetsAt, word: heldWindowWord(l) }));
  if (cap && cap.kind !== 'model') holds.push({ resetsAt: cap.resetsAt, word: cap.kind === 'session' ? '5-hour cap' : 'weekly cap' });
  // Every hold must end before the account takes the chat: the latest reset decides, and one that
  // does not say when leaves the time unknown.
  if (holds.some((h) => !h.resetsAt)) return { window: holds.find((h) => !h.resetsAt)!.word };
  const last = holds.reduce((a, b) => (b.resetsAt! > a.resetsAt! ? b : a));
  return { until: last.resetsAt, window: last.word };
}

/** "02:30" today, "Tue 02:30" within the week, "2 Dec, 02:30" later: local time, as the agent and the person read it. */
export function heldClock(at: number, now: number): string {
  const time = new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  if (new Date(at).toDateString() === new Date(now).toDateString()) return time;
  if (Math.abs(at - now) < 6 * 86_400_000) return `${new Date(at).toLocaleDateString('en-GB', { weekday: 'short' })} ${time}`;
  return `${new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, ${time}`;
}

/** "when its 5-hour window resets at 02:30", or "once it has room again" when the reset is not known. */
export function heldWhen(h: HeldMove, now: number): string {
  return h.until ? `when its ${h.window ?? 'window'} resets at ${heldClock(h.until, now)}` : 'once it has room again';
}
