import { emptyIndex } from '@/state/revision';
import { mayCall } from '@/lib/remote';
import { tabOffered } from '@/features/rail/tabs';
import { memo, useEffect, useMemo, useState } from 'react';
import type { TimelineItem, TurnItem, UserItem } from '@shared/protocol';
import { syntheticLine, syntheticOf } from '@shared/synthetic';
import { CopyButton } from '@/components/CopyButton';
import { BeforeAfter, compareOffered } from '@/features/compare/BeforeAfter';
import { useTurnCapture } from '@/features/compare/captures';
import { LazyTip } from '@/components/LazyTip';
import { Icon } from '@/icons';
import { PROVIDER_NAME, ProviderMark } from '@/art/Logo';
import { formatCost, formatTokens, isMac } from '@/lib/format';
import { openPreview, previewTargets } from '@/lib/links';
import { checkTurn, forkAt } from '@/state/actions';
import { useStore } from '@/state/store';
import { IconButton } from '@/ui';
import { repeatMessage } from './repeat-message';
import { changesOf } from './changes';
import { canCheckWith, checkedAlready, checkerOf } from './check-turn';
import { useItem, useTimeline } from './ctx';
import { responseText, turnShows, type Group, type TurnGroup } from './turns';
import { endedParts } from './util';
import { useDay } from '@/lib/day';
import { goneAddresses, previewGone, servingSteps } from './preview-live';

const textOf = (it: TimelineItem | undefined) => (it?.type === 'text' ? it.text.trim() : '');

/**
 * Whether a plan limit refused this turn and its window has not reset yet. Its notice then offers
 * what can work (another account, a reset, waiting for it); trying again on the same account would
 * only be refused again. Once the window resets, "Try again" comes back (one timer, set to the reset).
 */
function useLimitHolds(sessionId: string, ids: string[], failed: boolean): boolean {
  const until = useStore((s) => {
    if (!failed) return 0;
    const items = s.data[sessionId]?.items;
    for (const id of ids) {
      const it = items?.[id];
      if (it?.type === 'notice' && it.limit) return it.limit.resetsAt ?? 0;
    }
    return 0;
  });
  const [, tick] = useState(0);
  useEffect(() => {
    const left = until - Date.now();
    if (left <= 0) return;
    const t = window.setTimeout(() => tick((n) => n + 1), Math.min(left + 250, 2 ** 31 - 1));
    return () => window.clearTimeout(t);
  }, [until]);
  return until > Date.now();
}

/** Local pages the turn mentions: in its answers first, then in what its commands printed. */
function previewsOf(items: Record<string, TimelineItem>, turn: TurnGroup) {
  const texts: (string | undefined)[] = turn.segments.map((s) => textOf(s.answer ? items[s.answer] : undefined));
  for (let i = turn.ids.length - 1; i >= 0; i--) {
    const it = items[turn.ids[i]];
    if (it?.type === 'tool' && it.kind === 'bash') texts.push(it.output, it.result?.text);
  }
  return previewTargets(texts);
}

/** A root the agent's harness wrote or the agent began: no message of the person's (a typed slash command is theirs). */
function agentsOwn(items: Record<string, TimelineItem | undefined>, id: string | undefined): boolean {
  const it = id ? items[id] : undefined;
  if (!it) return false;
  if (it.type !== 'user') return true;
  const syn = syntheticOf(it);
  return !!syn && syn.role !== 'command';
}

/**
 * A turn and the turn right after it (each by its first root) were both begun by the agent itself:
 * the acts stand once, under the later one.
 */
export function runsOn(items: Record<string, TimelineItem | undefined>, first: string | undefined, nextFirst: string | undefined): boolean {
  return agentsOwn(items, first) && agentsOwn(items, nextFirst);
}

/** An answer a run may carry on past (a sentence or two): a longer one keeps its own Copy and Fork. */
export const SHORT_ANSWER = 280;

function shortTurn(items: Record<string, TimelineItem | undefined>, turn: TurnGroup): boolean {
  let n = 0;
  for (const s of turn.segments) {
    const it = s.answer ? items[s.answer] : undefined;
    if (it?.type === 'text') n += it.text.length;
  }
  return n <= SHORT_ANSWER;
}

/**
 * Copy and Fork stand once under a run of short messages (task notifications one after another, and the
 * short answer the agent's own run follows): a turn hands them on only to a later turn of the agent's own
 * that is settled and has an answer, so they show under it (or under the one it hands them to). An own
 * turn with nothing to answer (a notification the next one takes up) is passed over; the person's own turn
 * joins only with a short answer. While the next turn runs, or when it fails or is the person's, this turn
 * keeps them. Check, Before / after and Preview are never handed on: they act on this turn alone.
 */
export function handsActsOn(items: Record<string, TimelineItem | undefined>, groups: readonly (Group | undefined)[], i: number): boolean {
  const turn = groups[i];
  if (turn?.kind !== 'turn') return false;
  if (!agentsOwn(items, turn.key) && !shortTurn(items, turn)) return false;
  for (let j = i + 1; j < groups.length; j++) {
    const next = groups[j];
    if (next?.kind !== 'turn' || !agentsOwn(items, next.key) || next.state === 'running' || next.state === 'failed') return false;
    if (next.segments.some((s) => s.answer)) return true;
  }
  return false;
}

/**
 * A turn that is only a command the person ran in the agent's own terminal (a slash command, `!` output)
 * with nothing the agent wrote: its output stands, with no Copy and Fork of its own under it.
 */
export function commandOnly(items: Record<string, TimelineItem | undefined>, turn: TurnGroup): boolean {
  const head = items[turn.key];
  if (head?.type !== 'user' || syntheticOf(head)?.role !== 'command') return false;
  return !turn.ids.some((id) => items[id]?.type === 'text');
}

/**
 * Under a turn's answer: Preview controls for local pages it started or mentioned, "Try again"
 * after a failure, and on hover what the turn cost and a copy of the response.
 */
export const TurnFoot = memo(function TurnFoot({ turn, runs = false }: { turn: TurnGroup; runs?: boolean }) {
  const { sessionId } = useTimeline();
  const end = useItem<TurnItem>(turn.end ?? '');
  const settled = turn.state !== 'running';
  // Preview opens the Browser tab, forking and checking start work on the desktop: each offered only where it can run (src/lib/remote.ts).
  const found = useMemo(() => (settled && tabOffered('browser') ? previewsOf(useStore.getState().data[sessionId]?.items ?? emptyIndex, turn) : []), [settled, sessionId, turn]);
  // A page whose server (a background command of this turn) no longer runs is not offered: it would open a dead page.
  const steps = useMemo(() => (found.length ? servingSteps(useStore.getState().data[sessionId]?.items ?? emptyIndex, turn.ids) : []), [found, sessionId, turn]);
  const gone = useStore((s) => (steps.length ? goneAddresses(s.data[sessionId]?.items ?? emptyIndex, steps, s.sessions[sessionId]?.servingAddress) : ''));
  const previews = useMemo(() => (gone ? found.filter((p) => !previewGone(p.url, gone)) : found), [found, gone]);
  const [forking, setForking] = useState(false);
  // "Check with Codex": a settled turn that changed files, while the other agent can check.
  const checker = useStore((s) => checkerOf(s.sessions[sessionId]?.provider));
  const checkerReady = useStore((s) => (checker ? canCheckWith(s.providers[checker]) : false));
  const checked = useStore((s) => checkedAlready(s.data[sessionId]?.items, turn.checks));
  const changed = useMemo(() => {
    if (!settled) return false;
    const d = useStore.getState().data[sessionId];
    return changesOf(d?.items ?? emptyIndex, d?.children ?? emptyIndex, turn.ids).files > 0;
  }, [settled, sessionId, turn]);
  const [checking, setChecking] = useState(false);
  const limitHolds = useLimitHolds(sessionId, turn.ids, turn.state === 'failed');
  const compareShown = compareOffered(useTurnCapture(sessionId, turn.key));
  // Today's time is written without its day: written again at midnight, so yesterday's never reads as today's.
  useDay();
  if (!settled) return null;
  // A check is asked for by the message that opened the turn: a turn the agent began by itself has none.
  const answered = turn.segments.some((s) => s.answer);
  const canCheck = answered && !!checker && checkerReady && changed && !checked && !!turn.segments[0]?.lead && mayCall('turn.check');

  const check = async () => {
    if (checking) return;
    setChecking(true);
    await checkTurn(sessionId, turn.key);
    setChecking(false);
  };

  const fork = async () => {
    const last = turn.ids[turn.ids.length - 1];
    if (!last || forking) return;
    setForking(true);
    await forkAt(sessionId, last);
    setForking(false);
  };

  const items = () => useStore.getState().data[sessionId]?.items ?? emptyIndex;
  const failed = turn.state === 'failed';
  const errorShown = turn.segments.some((s) => s.errors.length > 0);
  // A run of turns the agent began by itself (task notifications one after another) has Copy and Fork
  // once, under the newest (`handsActsOn`): a pair under each cut every notification from its answer.
  const ranOnly = commandOnly(items(), turn);
  const hasAnswer = answered && !runs && !ranOnly;

  // What "Try again" sends: the turn's message, or a slash command as it was typed. A turn a
  // notification opened (a background task finished) has nothing of the person's to send again.
  const again = (): UserItem | undefined => {
    const all = items();
    const user = turn.ids.map((id) => all[id]).find((it): it is UserItem => it?.type === 'user' && syntheticOf(it)?.role !== 'hidden');
    const syn = syntheticOf(user);
    if (!user || !syn) return user;
    return syn.role === 'command' ? { ...user, text: syntheticLine(syn) } : undefined;
  };
  const retry = async () => {
    const user = again();
    if (!user) return;
    const original = useStore.getState().data[sessionId]?.items[user.id];
    if (original?.type === 'user') await repeatMessage(sessionId, original, user.text, 'footer', turn.key);
  };

  const parts: string[] = [];
  const tokens = end?.type === 'turn' ? end.outputTokens || end.inputTokens : 0;
  if (tokens) parts.push(`${formatTokens(tokens)} tokens`);
  // A cost under a cent is no figure worth a place ("<$0.01" read as markup).
  if (end?.type === 'turn' && end.costUsd && end.costUsd >= 0.01) parts.push(formatCost(end.costUsd));
  const breakdown = end?.type === 'turn' && (end.inputTokens || end.outputTokens) ? `${formatTokens(end.inputTokens)} tokens read, ${formatTokens(end.outputTokens)} written` : undefined;

  const retryShown = failed && !limitHolds && !!again() && mayCall('session.rewind');
  const errorShownHere = failed && end?.type === 'turn' && !!end.error && !errorShown;
  // A turn with nothing in view (work the agent began by itself that came to nothing, a result that
  // booked only a cost) shows no figures either: "$0.10" alone under a message reads as a fault.
  const shown = answered || turnShows(turn);
  if (!previews.length && !retryShown && !errorShownHere && (!shown || !parts.length) && !answered && !compareShown && turn.state !== 'interrupted') return null;
  // Inside a run of the agent's own turns, with nothing but Copy and Fork to show (handed on), no foot:
  // no bare line of figures between a notification's answer and the next notification.
  // A command's output alone (no Copy and Fork): no empty line of hover figures under it either.
  if ((runs || ranOnly) && !previews.length && !retryShown && !errorShownHere && !canCheck && !compareShown && turn.state !== 'interrupted') return null;
  // When the turn ended: with its facts in its foot, inside the column, at every width. A text carries
  // no time of its own (out in the margin it hung outside the column's edge); a running turn has none yet.
  const when = end?.type === 'turn' && end.ts ? endedParts(end.ts) : null;

  return (
    <div className="tl-item turn" data-state={turn.state}>
      {errorShownHere && end?.type === 'turn' && (
        <div className="notice-error" role="alert">
          <Icon name="error" size={16} />
          <div className="notice-error-body">
            <div className="notice-error-text">The turn ended with an error</div>
            <div className="notice-error-detail">{end.error}</div>
          </div>
        </div>
      )}
      <div className="turn-line" data-bare={(!answered && !previews.length && !retryShown && turn.state !== 'interrupted') || undefined}>
        {retryShown && (
          <button type="button" className="preview-btn turn-retry" onClick={retry}>
            <Icon name="refresh" size={14} className="preview-icon" />
            <span className="preview-name">Try again</span>
          </button>
        )}
        {turn.state === 'interrupted' && (
          <span className="turn-note">
            <Icon name="hand" size={12} />
            Interrupted
          </span>
        )}
        {/* One row of one kind, always there under an answer: the glyphs first, then the chips,
            then the figures (on hover), all in the row's one quiet tone; the one pointed at lights. */}
        {hasAnswer && (
          <span className="turn-acts">
            <CopyButton text={() => responseText(items(), turn)} label="Copy response" size={13} className="turn-copy" />
            {mayCall('session.fork') && <IconButton icon="fork" label="Fork from here" size={13} tipSide="top" className="turn-fork" disabled={forking} onClick={fork} />}
          </span>
        )}
        {/* One page: "Preview" and its address. Several: each named by its address alone. */}
        {previews.map((p) => (
          <LazyTip key={p.url} label={`Opens in the Browser tab. ${isMac ? 'Cmd' : 'Ctrl'}+click opens your browser`} side="top">
            <button type="button" className="preview-btn" onClick={(e) => openPreview(p.url, e.ctrlKey || e.metaKey)} aria-label={`Preview ${p.label}`}>
              <Icon name="browser" size={14} className="preview-icon" />
              {previews.length === 1 && <span className="preview-name">Preview</span>}
              <span className={previews.length === 1 ? 'preview-host truncate' : 'preview-name truncate'}>{p.label}</span>
            </button>
          </LazyTip>
        ))}
        {/* A turn that edited a local page: its before and after, beside Preview. */}
        <BeforeAfter sessionId={sessionId} turnId={turn.key} />
        {canCheck && checker && (
          <button type="button" className="preview-btn turn-check" disabled={checking} onClick={check}>
            {/* At the row's glyph size (Preview's 14): at 12 the mark's cells stood under the words' x-height. */}
            <ProviderMark provider={checker} size={14} />
            <span className="preview-name">Check with {PROVIDER_NAME[checker]}</span>
          </button>
        )}
        <span className="turn-hover">
          {parts.length > 0 && (
            <LazyTip label={breakdown ?? parts.join(' · ')} side="top">
              <span className="turn-meta num">{parts.join(' · ')}</span>
            </LazyTip>
          )}
          {when && end && (
            <time className="turn-meta turn-when num" data-after={parts.length > 0 || undefined} dateTime={new Date(end.ts).toISOString()}>
              {when.day && <span className="stamp-day">{when.day}</span>}
              {when.time}
            </time>
          )}
        </span>
      </div>
    </div>
  );
});
