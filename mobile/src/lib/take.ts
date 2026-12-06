import { isTransport } from './errors';
import { epoch, still } from './epoch';

/**
 * What became of a queued row the phone took back, by the row's id and revision (the desktop's
 * `phone.takeDone`): `taken` (out of the queue for this take: the words are the phone's, into the
 * field), `queued` (still in the desktop's queue: the phone lets its copy go), `dispatched` (it left
 * the queue another way: sent, or removed on the desktop; never offered to send again), `unknown`
 * (nobody can say: the words are kept apart from the field as "May have been sent").
 */
export type TakeOutcome = 'taken' | 'queued' | 'dispatched' | 'unknown';

/** The bridge keeps the reserved revision until the phone commits its text and token.
 * Attachment-bearing revisions stay on the desktop. A lost acknowledgement is retried
 * with that token, including after restart. */
export interface TakeDeps {
  /** `queue.take` with `ack`. */
  take(sid: string, id: string): Promise<{ message?: { text?: string; attachments?: readonly unknown[] }; take?: string }>;
  /** `phone.takeDone` (`outcome` from desktops of 0.3.1 on). */
  done(take: string, kept: boolean): Promise<{ taken: boolean; outcome?: TakeOutcome }>;
  /** Commit the reservation separately from the editable draft. */
  stage(sid: string, text: string, take: string, row: string): Promise<number | void>;
  /** Finish the draft handoff by the outcome (an `unknown` one reconciled with the queue first); answers the outcome it settled. */
  settle(take: string, outcome: TakeOutcome): void | TakeOutcome | Promise<void | TakeOutcome>;
  sleep?: (ms: number) => Promise<void>;
}

export const KEEP_FAILED_TAKE = 'This phone could not keep the words, so the message stays queued.';
export const STILL_QUEUED = 'The message stays queued on the desktop.';
export const LEFT_QUEUE = 'The desktop already sent or removed this message.';
/** The words of a take whose fate nobody can tell: kept apart from the field, never sent by themselves. */
export const MAY_HAVE_BEEN_SENT = 'May have been sent';

/** What a take's outcome says to the person (nothing when the words simply arrived in the field or wait as "May have been sent"). */
export const takeWord = (o: TakeOutcome | undefined) => (o === 'queued' ? STILL_QUEUED : o === 'dispatched' ? LEFT_QUEUE : undefined);

/** A confirmation nobody could answer (a desktop restarted, an older desktop's "no"): is row `row` still
 * in the desktop's queue? By its id only: a phone's queue page cuts long words, so they are never compared. */
export async function stillQueued(row: string, page: (from: number) => Promise<{
  queue: { id: string }[]; total: number;
}>) {
  const e = epoch();
  for (let from = 0; still(e);) {
    const { queue, total } = await page(from);
    if (queue.some(q => q.id === row)) return true;
    from += queue.length;
    if (!queue.length || from >= total) return false;
  }
  throw new Error('Forgotten');
}

/** An `unknown` outcome checked against the desktop's queue by the row's id: a row still there is `queued`. */
export async function reconcile(outcome: TakeOutcome, row: string | undefined, page: Parameters<typeof stillQueued>[1]): Promise<TakeOutcome> {
  if (outcome !== 'unknown' || !row) return outcome;
  return (await stillQueued(row, page)) ? 'queued' : 'unknown';
}

/** How the confirmation is tried again while the connection is cut (then again once connected). */
export const TAKE_RETRY = [800, 2500];

/**
 * Confirms a take the phone kept: its outcome as settled (`TakeOutcome`), or undefined (not answered:
 * tried again later, `pendingTakes`). A desktop from before outcomes says only taken or not: not is
 * `unknown` there, reconciled with its queue by the row's id.
 */
export async function confirmTake(deps: TakeDeps, take: string): Promise<TakeOutcome | undefined> {
  const e = epoch();
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  for (let i = 0; ; i++) {
    if (!still(e)) return;
    let outcome: TakeOutcome;
    try {
      const r = await deps.done(take, true);
      outcome = r?.taken === true ? 'taken' : r?.outcome === 'queued' || r?.outcome === 'dispatched' ? r.outcome : 'unknown';
    } catch (err) {
      // The desktop said no (an older one without receipts, a receipt it does not know): nothing to wait for.
      if (!isTransport(err)) throw err;
      if (i >= TAKE_RETRY.length) return undefined;
      await sleep(TAKE_RETRY[i]);
      continue;
    }
    if (!still(e)) return;
    return (await deps.settle(take, outcome)) ?? outcome;
  }
}

/**
 * Takes message `id` of chat `sid` back. Resolves with its words once they are kept on the phone and
 * what became of the row (`outcome`; none while the confirmation waits for the connection), or with
 * nothing when it was gone already. Throws when the words could not be kept (the message stays queued).
 */
export async function takeBack(deps: TakeDeps, sid: string, id: string): Promise<{ text?: string; outcome?: TakeOutcome }> {
  const e = epoch();
  const r = await deps.take(sid, id);
  if (!still(e)) return {};
  const text = r?.message?.text;
  const take = typeof r?.take === 'string' ? r.take : undefined;
  if (!take) {
    if (!r?.message) return {};
    throw new Error('The desktop did not reserve this message. Update Sable on the desktop.');
  }
  if (r?.message?.attachments?.length) {
    await deps.done(take, false).catch(() => {});
    throw new Error('This message has attachments. Take it back on the desktop.');
  }
  if (!text) {
    await deps.done(take, false).catch(() => {});
    return {};
  }
  try {
    await deps.stage(sid, text, take, id);
  } catch {
    if (still(e)) await deps.done(take, false).catch(() => {});
    throw new Error(KEEP_FAILED_TAKE);
  }
  if (!still(e)) return {};
  const outcome = await confirmTake(deps, take);
  return { text, ...(outcome ? { outcome } : {}) };
}
