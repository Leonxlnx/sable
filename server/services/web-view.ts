import type { AgentStats, BridgeEvent, PhoneItem, PhoneTail, SessionMeta, TaskMark, UserItem } from '../../shared/protocol';

// Both session lists and incremental patches use these same scalar fields. What works besides the turn
// (commands, tracked jobs: 0.2.41's `tracked`, `trackedTitle`, `trackedSince`) and the running turn's
// reading (`live`: counts and kinds only, never a name or a word) are given as the phone is given them
// (phone.ts sends SessionMeta whole), so a chat with a tracked job reads as working in a browser too.
function sessionFields(s: Partial<SessionMeta>) {
  return { id: s.id, provider: s.provider, title: s.title, titleSource: s.titleSource, model: s.model,
    mode: s.mode, status: s.status, createdAt: s.createdAt, updatedAt: s.updatedAt, pinned: s.pinned,
    archived: s.archived, unread: s.unread, background: s.background, custom: s.custom,
    commands: s.commands, tracked: s.tracked, trackedTitle: s.trackedTitle, trackedSince: s.trackedSince, live: s.live,
    // Why the queue waits for the person ('failed', 'ended', 'restart': a word, never a message), so the held
    // queue's head and its Resume show at phone width as on the desktop.
    queuePaused: s.queuePaused,
    // A limit card that waits on the person (0.2.53): the card's item id (the browser has the item) and the
    // window's id, so the phone interface in a browser reads the chat as waiting, not as an error.
    limitWait: webLimitWait(s.limitWait) };

function webLimitWait(w: SessionMeta['limitWait'] | null | undefined) {
  if (!w) return w as undefined; // a cleared field travels as null, as queuePaused does
  return { id: String(w.id).slice(0, 200), ...(typeof w.window === 'string' ? { window: w.window.slice(0, 40) } : {}) };
}
}

// ── reviewed additions for the phone interface in a browser (brief M, 1 Dec) ──
// Each is a count, a kind, a time, a model's name or a sentence of Sable's own, bounded here: no path,
// no process id, no address, no account and nothing of the person's machine. A field not named below
// never travels (tests/web-view-fields.test.ts fails when one does).

/**
 * How Sable's own sentences are rewritten for a browser: an account's label that is an email reads
 * "another account" (web-desk.ts `deskNames`, the sidebar's rule in shared/account-word.ts). Absent: as they are.
 */
export type WebNames = (text: string) => string;

/** Sable's own sentence on a waiting message (why it waits, a refusal in the bridge's words), cut short. */
const REASON_MAX = 240;

/** A steered or queued message's wait: the step it waits on (an id the browser already has), when it sends by itself, why. */
export function webSteerWait(w: UserItem['steerWait'], names?: WebNames) {
  if (!w) return w as undefined; // a cleared field travels as null, as queuePaused does
  return { ...(typeof w.stepId === 'string' ? { stepId: w.stepId.slice(0, 200) } : {}), ...(typeof w.autoAt === 'number' ? { autoAt: w.autoAt } : {}),
    ...(typeof w.reason === 'string' ? { reason: (names ? names(w.reason) : w.reason).slice(0, REASON_MAX) } : {}) };
}

/** A message's attachments by name, kind, type and size: never a path on the computer, never their data. */
export function webAttachments(list: readonly { id: string; kind: string; name: string; mime?: string; size?: number }[] | undefined) {
  return list?.map((a) => ({ id: String(a.id).slice(0, 200), kind: a.kind, name: String(a.name ?? '').split(/[\\/]/).pop()!.slice(0, 120),
    ...(typeof a.mime === 'string' ? { mime: a.mime.slice(0, 120) } : {}), ...(typeof a.size === 'number' ? { size: a.size } : {}) }));
}

/** A sub-agent's own figures (Working now): counts, a state word and the window it stopped at; never its task id. */
export function webAgentStats(a: AgentStats | undefined) {
  if (!a) return undefined;
  return { ...(typeof a.tokens === 'number' ? { tokens: a.tokens } : {}), ...(typeof a.steps === 'number' ? { steps: a.steps } : {}),
    ...(typeof a.durationMs === 'number' ? { durationMs: a.durationMs } : {}), ...(a.background ? { background: a.background } : {}),
    ...(a.limit ? { limit: { window: String(a.limit.window).slice(0, 80), ...(typeof a.limit.resetsAt === 'number' ? { resetsAt: a.limit.resetsAt } : {}) } } : {}) };
}

/** A background command's mark: its kind, state and times, whether it serves (never the address, the process id or its log). */
export function webTask(t: TaskMark | undefined) {
  if (!t) return undefined;
  return { id: t.id, kind: t.kind, state: t.state, since: t.since, ...(typeof t.endedAt === 'number' ? { endedAt: t.endedAt } : {}),
    ...(t.serving ? { serving: true as const } : {}), ...(t.why ? { why: t.why } : {}) };
}
export function webSession(s: SessionMeta): SessionMeta {
  return { ...sessionFields(s), id: s.id, provider: s.provider, title: s.title, titleSource: s.titleSource,
    model: s.model, mode: s.mode, status: s.status, createdAt: s.createdAt, updatedAt: s.updatedAt,
    cwd: '', usage: { inputTokens: s.usage.inputTokens, outputTokens: s.usage.outputTokens, turns: s.usage.turns } };
}
// Transcript content was explicitly granted. Internal account, sender and native
// delivery metadata from timeline rows are never part of that grant.
export function webItem(i: PhoneItem, names?: WebNames) {
  const said = (t: string | undefined) => (names && typeof t === 'string' ? names(t) : t);
  const row = { id: i.id, ts: i.ts, parentId: i.parentId, type: i.type, cut: i.cut, kids: i.kids, more: i.more };
  switch (i.type) {
    case 'text': case 'thinking': return { ...row, text: i.text, streaming: i.streaming };
    case 'user': return { ...row, text: i.text, state: i.state, steered: i.steered, attachments: webAttachments(i.attachments), steerWait: webSteerWait(i.steerWait, names) };
    case 'notice': return { ...row, variant: i.variant, text: said(i.text), detail: said(i.detail) };
    case 'turn': return { ...row, durationMs: i.durationMs, stopReason: i.stopReason, error: said(i.error) };
    case 'tool': return { ...row, name: i.name, kind: i.kind, status: i.status, title: i.title, detail: i.detail,
      result: i.result && { text: i.result.text, stderr: i.result.stderr, diff: i.result.diff, isError: i.result.isError, agent: webAgentStats(i.result.agent) },
      // A tracked job's row as the phone has it (phone.ts phoneTracked: no process id, its log's line cut).
      output: i.output, pics: i.pics, tracked: i.tracked,
      // Working now: the sub-agent's model by name (bounded where the bridge sets it), when the step ended,
      // a Stop of the person's, a delegated task's state words, a background command's mark.
      model: typeof i.model === 'string' ? i.model.slice(0, 80) : undefined, endedAt: i.endedAt, stoppedBy: i.stoppedBy,
      delegateReport: i.delegateReport, delegateWait: i.delegateWait, task: webTask(i.task) };
  }
}
export function webTail(t: PhoneTail, names?: WebNames) {
  return { session: webSession(t.session), items: t.items.map((i) => webItem(i, names)), permissions: t.permissions, questions: t.questions,
    queue: webQueue(t.queue, names), todos: t.todos.map(t => ({ id: t.id, content: t.content, status: t.status, activeForm: t.activeForm })), suggestion: t.suggestion, total: t.total, seq: t.seq,
    cursor: t.cursor, next: t.next, at: t.at, queueTotal: t.queueTotal, promptsCursor: t.promptsCursor,
    permissionsTotal: t.permissionsTotal, questionsTotal: t.questionsTotal };
}
export function webQueue(rows: PhoneTail['queue'], names?: WebNames) {
  // `byHand`: kept from a Spare wait, sent only by hand (the row's Send again); `steerWait`: why it waits.
  return rows.map(q => ({ id: q.id, text: q.text, createdAt: q.createdAt, attachments: webAttachments(q.attachments),
    ...(q.byHand ? { byHand: true } : {}), ...(q.steerWait ? { steerWait: webSteerWait(q.steerWait, names) } : {}) }));
}
// Complex live changes invalidate the bounded page. Their raw payload never goes on the web wire.
export function webEvent(e: BridgeEvent, watched: readonly string[]) {
  switch (e.type) {
    case 'session.added': return { type: e.type, session: webSession(e.session) };
    case 'session.updated': {
      // A field the patch clears (there, undefined) travels as null: JSON drops undefined, and a browser
      // kept the old value (a chat read unread, or working, after it no longer was).
      const patch: Record<string, unknown> = sessionFields(e.patch);
      for (const [k, v] of Object.entries(e.patch)) if (v === undefined && k in patch) patch[k] = null;
      return { type: e.type, id: e.id, patch };
    }
    case 'session.removed': return { type: e.type, id: e.id };
    case 'item.delta': return watched.includes(e.sessionId) && e.field === 'text'
      ? { type: e.type, sessionId: e.sessionId, id: e.id, seq: e.seq, field: e.field, delta: e.delta } : null;
    case 'permission.added': case 'question.added':
      return watched.includes(e.request.sessionId) ? { type: 'phone.stale', sessionId: e.request.sessionId, of: e.type } : null;
    case 'permission.removed': case 'question.removed': case 'queue.updated': case 'todos.updated':
    case 'suggestion': case 'item.added': case 'item.removed': case 'item.patch': case 'timeline.reset':
      return watched.includes(e.sessionId) ? { type: 'phone.stale', sessionId: e.sessionId, of: e.type } : null;
    default: return null;
  }
}
